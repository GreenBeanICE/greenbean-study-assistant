from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from app.agents.chat_agent import ChatAgent
from app.entities import ChatMessage, ChatSession, DocumentRecord, DocumentUnit
from app.enums import MessageRole
from app.rag.retriever import ChunkSearchResult
from app.schemas.chat_schema import ChatResponse
from app.services.source_locator_service import resolve_citation_against_unit


HISTORY_MESSAGE_LIMIT = 20
DEFAULT_TOP_K = 5
EVIDENCE_INSUFFICIENT_ANSWER = "当前课程资料证据不足，无法可靠回答这个问题。"
SECTION_OUTSIDE_SCOPE_MESSAGE = "section is outside chat scope"
INVALID_PROVIDER_RESPONSE = "invalid chat provider response"


class ChatSessionNotFoundError(LookupError):
    """请求的聊天会话不存在。"""


class ChatScopeError(ValueError):
    """请求的文档或章节不属于当前聊天范围。"""


class ChatGenerationError(ValueError):
    """模型输出无法通过结构或引用校验。"""


@dataclass(frozen=True)
class _GroundedSearchResult:
    search_result: ChunkSearchResult
    document_unit: DocumentUnit
    document: DocumentRecord


class ChatService:
    def __init__(
        self,
        *,
        chat_session_repository,
        chat_message_repository,
        document_repository,
        section_repository,
        document_unit_repository,
        embedding_service,
        retriever,
        answer_agent=None,
    ) -> None:
        self.chat_session_repository = chat_session_repository
        self.chat_message_repository = chat_message_repository
        self.document_repository = document_repository
        self.section_repository = section_repository
        self.document_unit_repository = document_unit_repository
        self.embedding_service = embedding_service
        self.retriever = retriever
        self.answer_agent = answer_agent or ChatAgent()

    def create_session(
        self,
        *,
        workspace_id: str,
        title: str,
        document_id: str | None = None,
    ) -> ChatSession:
        normalized_workspace_id = workspace_id.strip()
        normalized_title = title.strip()
        if not normalized_workspace_id:
            raise ValueError("workspace_id must not be blank")
        if not normalized_title:
            raise ValueError("title must not be blank")

        if document_id is not None:
            document = self.document_repository.get_by_id(document_id)
            if document is None or document.workspace_id != normalized_workspace_id:
                raise ChatScopeError("document is outside workspace scope")

        chat_session = ChatSession(
            workspace_id=normalized_workspace_id,
            document_id=document_id,
            title=normalized_title,
        )
        try:
            self.chat_session_repository.save(chat_session)
            self._commit()
        except Exception:
            self._rollback()
            raise
        return chat_session

    def list_sessions(self, *, workspace_id: str) -> list[ChatSession]:
        return self.chat_session_repository.list_by_workspace(workspace_id)

    def list_messages(self, *, session_id: str) -> list[ChatMessage]:
        self._require_session(session_id)
        return self.chat_message_repository.list_by_session(session_id)

    async def answer(
        self,
        *,
        session_id: str,
        query: str,
        section_id: str | None = None,
        top_k: int = DEFAULT_TOP_K,
    ) -> ChatResponse:
        normalized_query = query.strip()
        if not normalized_query:
            raise ValueError("query must not be blank")
        if top_k <= 0:
            raise ValueError("top_k must be greater than 0")

        chat_session = self._require_session(session_id)
        self._validate_section_scope(chat_session, section_id)

        query_vector = await self.embedding_service.embed_query(normalized_query)
        retrieved_context = self.retriever.retrieve(
            query_vector=query_vector,
            top_k=top_k,
            workspace_id=chat_session.workspace_id,
            document_id=chat_session.document_id,
            section_id=section_id,
        )
        grounded_context = self._ground_retrieved_context(
            chat_session,
            retrieved_context,
        )
        if not grounded_context:
            response = ChatResponse(
                session_id=session_id,
                answer=EVIDENCE_INSUFFICIENT_ANSWER,
                source_context=[],
            )
            self._persist_exchange(chat_session, normalized_query, response)
            return response

        history = self.chat_message_repository.list_by_session(
            session_id,
            limit=HISTORY_MESSAGE_LIMIT,
        )
        try:
            generated = await self.answer_agent.generate_answer(
                question=normalized_query,
                history=history,
                retrieved_context=[item.search_result for item in grounded_context],
            )
        except ValueError as exc:
            raise ChatGenerationError(f"{INVALID_PROVIDER_RESPONSE}: {exc}") from exc

        answer_text, citations = self._validate_generated_answer(
            generated,
            grounded_context,
        )
        response = ChatResponse(
            session_id=session_id,
            answer=answer_text,
            source_context=citations,
        )
        self._persist_exchange(chat_session, normalized_query, response)
        return response

    def _require_session(self, session_id: str) -> ChatSession:
        chat_session = self.chat_session_repository.get_by_id(session_id)
        if chat_session is None:
            raise ChatSessionNotFoundError(f"Chat session not found: {session_id}")
        return chat_session

    def _validate_section_scope(
        self,
        chat_session: ChatSession,
        section_id: str | None,
    ) -> None:
        if section_id is None:
            return
        section = self.section_repository.get_by_id(section_id)
        if section is None:
            raise ChatScopeError(SECTION_OUTSIDE_SCOPE_MESSAGE)
        if (
            chat_session.document_id is not None
            and section.document_id != chat_session.document_id
        ):
            raise ChatScopeError(SECTION_OUTSIDE_SCOPE_MESSAGE)
        document = self.document_repository.get_by_id(section.document_id)
        if document is None or document.workspace_id != chat_session.workspace_id:
            raise ChatScopeError(SECTION_OUTSIDE_SCOPE_MESSAGE)

    def _ground_retrieved_context(
        self,
        chat_session: ChatSession,
        retrieved_context: list[ChunkSearchResult],
    ) -> list[_GroundedSearchResult]:
        grounded: list[_GroundedSearchResult] = []
        for result in retrieved_context:
            unit = self.document_unit_repository.get_by_id(result.document_unit_id)
            if unit is None:
                continue
            document = self.document_repository.get_by_id(unit.document_id)
            if document is None or document.workspace_id != chat_session.workspace_id:
                continue
            if (
                chat_session.document_id is not None
                and document.id != chat_session.document_id
            ):
                continue
            grounded.append(
                _GroundedSearchResult(
                    search_result=result,
                    document_unit=unit,
                    document=document,
                )
            )
        return grounded

    def _validate_generated_answer(
        self,
        generated: Any,
        grounded_context: list[_GroundedSearchResult],
    ) -> tuple[str, list[dict[str, Any]]]:
        if not isinstance(generated, dict):
            raise ChatGenerationError(INVALID_PROVIDER_RESPONSE)
        answer = generated.get("answer")
        raw_citations = generated.get("citations")
        if not isinstance(answer, str) or not answer.strip():
            raise ChatGenerationError(f"{INVALID_PROVIDER_RESPONSE}: answer is required")
        if not isinstance(raw_citations, list) or not raw_citations:
            raise ChatGenerationError("citation is required for a grounded answer")

        sources_by_chunk = {
            source.search_result.chunk_id: source for source in grounded_context
        }
        citations = [
            self._verify_citation(citation, sources_by_chunk)
            for citation in raw_citations
        ]
        return answer.strip(), citations

    @staticmethod
    def _verify_citation(
        citation: Any,
        sources_by_chunk: dict[str, _GroundedSearchResult],
    ) -> dict[str, Any]:
        if not isinstance(citation, dict):
            raise ChatGenerationError("citation must be an object")
        chunk_id = citation.get("chunk_id")
        source = sources_by_chunk.get(chunk_id)
        if source is None:
            raise ChatGenerationError("citation references a chunk outside retrieved context")
        if citation.get("document_unit_id") != source.search_result.document_unit_id:
            raise ChatGenerationError("citation references an invalid document unit")

        source_text = citation.get("source_text")
        if not isinstance(source_text, str) or not source_text.strip():
            raise ChatGenerationError("citation source_text is required")
        normalized_source = _normalize_text(source_text)
        if (
            normalized_source not in _normalize_text(source.search_result.text_content)
            or normalized_source not in _normalize_text(source.document_unit.text_content)
        ):
            raise ChatGenerationError("citation source_text is not grounded in retrieved content")

        start_char = citation.get("start_char")
        end_char = citation.get("end_char")
        if (
            not isinstance(start_char, int)
            or not isinstance(end_char, int)
            or start_char < 0
            or end_char <= start_char
        ):
            raise ChatGenerationError("citation character range is invalid")

        resolved = resolve_citation_against_unit(source.document_unit, citation)
        resolved["document_id"] = source.document.id
        resolved["document_title"] = source.document.title
        return resolved

    def _persist_exchange(
        self,
        chat_session: ChatSession,
        query: str,
        response: ChatResponse,
    ) -> None:
        user_created_at = datetime.now(timezone.utc)
        agent_created_at = user_created_at + timedelta(microseconds=1)
        user_message = ChatMessage(
            session_id=chat_session.id,
            role=MessageRole.USER,
            content=query,
            created_at=user_created_at,
        )
        agent_message = ChatMessage(
            session_id=chat_session.id,
            role=MessageRole.AGENT,
            content=response.answer,
            source_context_json={"citations": response.source_context},
            created_at=agent_created_at,
        )
        chat_session.updated_at = agent_created_at
        try:
            self.chat_message_repository.save(user_message)
            self.chat_message_repository.save(agent_message)
            self.chat_session_repository.save(chat_session)
            self._commit()
        except Exception:
            self._rollback()
            raise

    def _commit(self) -> None:
        repository_session = getattr(self.chat_session_repository, "session", None)
        if repository_session is not None:
            repository_session.commit()

    def _rollback(self) -> None:
        repository_session = getattr(self.chat_session_repository, "session", None)
        if repository_session is not None:
            repository_session.rollback()


def _normalize_text(value: str) -> str:
    return " ".join(value.lower().split())
