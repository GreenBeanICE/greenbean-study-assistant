"""问答服务的服务端历史、检索范围与引用校验测试。"""

from datetime import datetime, timedelta, timezone

import pytest

from app.entities import ChatMessage, ChatSession, DocumentRecord, DocumentUnit, Section
from app.enums import DocumentFileType, MessageRole
from app.rag.retriever import ChunkSearchResult
import app.services.chat_service as chat_service_module


class FakeChatSessionRepository:
    def __init__(self, sessions: list[ChatSession] | None = None):
        self.sessions = {session.id: session for session in sessions or []}

    def save(self, chat_session: ChatSession) -> ChatSession:
        self.sessions[chat_session.id] = chat_session
        return chat_session

    def get_by_id(self, session_id: str) -> ChatSession | None:
        return self.sessions.get(session_id)

    def list_by_workspace(self, workspace_id: str) -> list[ChatSession]:
        return [
            session
            for session in self.sessions.values()
            if session.workspace_id == workspace_id
        ]


class FakeChatMessageRepository:
    def __init__(self, messages: list[ChatMessage] | None = None):
        self.messages = list(messages or [])

    def save(self, message: ChatMessage) -> ChatMessage:
        self.messages.append(message)
        return message

    def list_by_session(
        self,
        session_id: str,
        *,
        limit: int | None = None,
    ) -> list[ChatMessage]:
        messages = sorted(
            (message for message in self.messages if message.session_id == session_id),
            key=lambda message: message.created_at,
        )
        return messages[-limit:] if limit is not None else messages


class FakeEntityRepository:
    def __init__(self, entities):
        self.entities = {entity.id: entity for entity in entities}

    def get_by_id(self, entity_id: str):
        return self.entities.get(entity_id)


class FakeEmbeddingService:
    def __init__(self, vector: list[float] | None = None):
        self.vector = vector or [0.9, 0.1]
        self.queries: list[str] = []

    async def embed_query(self, query: str) -> list[float]:
        self.queries.append(query)
        return self.vector


class FakeRetriever:
    def __init__(self, results: list[ChunkSearchResult] | None = None):
        self.results = list(results or [])
        self.calls: list[dict] = []

    def retrieve(self, **kwargs) -> list[ChunkSearchResult]:
        self.calls.append(kwargs)
        return self.results


class FakeAnswerAgent:
    def __init__(self, result: dict | None = None, error: Exception | None = None):
        self.result = result or {"answer": "", "citations": []}
        self.error = error
        self.calls: list[dict] = []

    async def generate_answer(self, **kwargs) -> dict:
        self.calls.append(kwargs)
        if self.error is not None:
            raise self.error
        return self.result


def _document(
    *,
    document_id: str = "document-1",
    workspace_id: str = "workspace-1",
    title: str = "Programmation orientée objet",
) -> DocumentRecord:
    return DocumentRecord(
        id=document_id,
        workspace_id=workspace_id,
        title=title,
        original_filename=f"{document_id}.pdf",
        file_type=DocumentFileType.PDF,
        file_path=f"data/uploads/{document_id}.pdf",
        page_count=8,
    )


def _unit(document_id: str = "document-1") -> DocumentUnit:
    return DocumentUnit(
        id="unit-1",
        document_id=document_id,
        sequence_index=0,
        page_number=4,
        text_content="Le polymorphisme permet de traiter plusieurs types.",
        raw_content_json={
            "layout": {
                "schema_version": 1,
                "surface": {"number": 4, "width": 600, "height": 800},
                "text_spans": [
                    {
                        "start": 0,
                        "end": 16,
                        "regions": [
                            {"x": 0.1, "y": 0.2, "width": 0.4, "height": 0.04}
                        ],
                    }
                ],
            }
        },
    )


def _session(
    *,
    document_id: str | None = "document-1",
    workspace_id: str = "workspace-1",
) -> ChatSession:
    return ChatSession(
        id="session-1",
        workspace_id=workspace_id,
        document_id=document_id,
        title="课程问答",
    )


def _search_result() -> ChunkSearchResult:
    return ChunkSearchResult(
        chunk_id="chunk-1",
        document_unit_id="unit-1",
        text_content="Le polymorphisme permet de traiter plusieurs types.",
        page_number=4,
        distance=0.04,
        metadata_json={"document_id": "document-1"},
    )


def _grounded_answer() -> dict:
    return {
        "answer": "多态允许统一处理多个具体类型。",
        "citations": [
            {
                "id": "citation-1",
                "chunk_id": "chunk-1",
                "document_unit_id": "unit-1",
                "source_text": "Le polymorphisme",
                "start_char": 0,
                "end_char": 16,
            }
        ],
    }


def _build_service(
    *,
    sessions: list[ChatSession] | None = None,
    messages: list[ChatMessage] | None = None,
    documents: list[DocumentRecord] | None = None,
    sections: list[Section] | None = None,
    units: list[DocumentUnit] | None = None,
    search_results: list[ChunkSearchResult] | None = None,
    agent_result: dict | None = None,
    agent_error: Exception | None = None,
):
    service_class = getattr(chat_service_module, "ChatService", None)
    assert service_class is not None, "ChatService 尚未实现"

    session_repository = FakeChatSessionRepository(sessions)
    message_repository = FakeChatMessageRepository(messages)
    embedding_service = FakeEmbeddingService()
    retriever = FakeRetriever(search_results)
    answer_agent = FakeAnswerAgent(agent_result, agent_error)
    service = service_class(
        chat_session_repository=session_repository,
        chat_message_repository=message_repository,
        document_repository=FakeEntityRepository(documents or []),
        section_repository=FakeEntityRepository(sections or []),
        document_unit_repository=FakeEntityRepository(units or []),
        embedding_service=embedding_service,
        retriever=retriever,
        answer_agent=answer_agent,
    )
    return service, session_repository, message_repository, embedding_service, retriever, answer_agent


def test_create_document_session_rejects_document_from_another_workspace():
    service, *_ = _build_service(
        documents=[_document(workspace_id="workspace-other")],
    )

    with pytest.raises(ValueError, match="workspace"):
        service.create_session(
            workspace_id="workspace-1",
            document_id="document-1",
            title="越界会话",
        )


@pytest.mark.asyncio
async def test_answer_limits_retrieval_to_document_session_scope():
    service, _, _, _, retriever, _ = _build_service(
        sessions=[_session()],
        documents=[_document()],
        units=[_unit()],
        search_results=[_search_result()],
        agent_result=_grounded_answer(),
    )

    await service.answer(
        session_id="session-1",
        query="什么是 polymorphisme？",
        top_k=3,
    )

    assert retriever.calls == [
        {
            "query_vector": [0.9, 0.1],
            "top_k": 3,
            "workspace_id": "workspace-1",
            "document_id": "document-1",
            "section_id": None,
        }
    ]


@pytest.mark.asyncio
async def test_answer_limits_retrieval_to_workspace_session_scope():
    service, _, _, _, retriever, _ = _build_service(
        sessions=[_session(document_id=None)],
        documents=[_document()],
        units=[_unit()],
        search_results=[_search_result()],
        agent_result=_grounded_answer(),
    )

    await service.answer(
        session_id="session-1",
        query="课程怎样解释多态？",
    )

    assert retriever.calls[0]["workspace_id"] == "workspace-1"
    assert retriever.calls[0]["document_id"] is None
    assert retriever.calls[0]["section_id"] is None


@pytest.mark.asyncio
async def test_answer_rejects_section_outside_document_session_before_retrieval():
    outside_section = Section(
        id="section-outside",
        document_id="document-other",
        title="其他课程章节",
        level=1,
        order_index=0,
    )
    service, _, message_repository, embedding_service, retriever, answer_agent = _build_service(
        sessions=[_session()],
        documents=[_document(), _document(document_id="document-other")],
        sections=[outside_section],
    )

    with pytest.raises(ValueError, match="section.*scope"):
        await service.answer(
            session_id="session-1",
            query="解释这一节",
            section_id="section-outside",
        )

    assert embedding_service.queries == []
    assert retriever.calls == []
    assert answer_agent.calls == []
    assert message_repository.messages == []


@pytest.mark.asyncio
async def test_answer_uses_only_latest_twenty_server_side_history_messages():
    started_at = datetime(2026, 1, 1, tzinfo=timezone.utc)
    messages = [
        ChatMessage(
            id=f"message-{index}",
            session_id="session-1",
            role=MessageRole.USER if index % 2 == 0 else MessageRole.AGENT,
            content=f"历史消息 {index}",
            created_at=started_at + timedelta(minutes=index),
        )
        for index in range(25)
    ]
    service, _, _, _, _, answer_agent = _build_service(
        sessions=[_session()],
        messages=messages,
        documents=[_document()],
        units=[_unit()],
        search_results=[_search_result()],
        agent_result=_grounded_answer(),
    )

    await service.answer(session_id="session-1", query="继续解释")

    history = answer_agent.calls[0]["history"]
    assert len(history) == 20
    assert history[0].content == "历史消息 5"
    assert history[-1].content == "历史消息 24"


@pytest.mark.asyncio
async def test_answer_returns_evidence_insufficient_without_calling_model_when_search_is_empty():
    service, _, message_repository, _, _, answer_agent = _build_service(
        sessions=[_session()],
        documents=[_document()],
        search_results=[],
    )

    response = await service.answer(
        session_id="session-1",
        query="资料没有覆盖的问题",
    )

    assert "证据不足" in response.answer
    assert response.source_context == []
    assert answer_agent.calls == []
    assert [message.role for message in message_repository.messages] == [
        MessageRole.USER,
        MessageRole.AGENT,
    ]


@pytest.mark.asyncio
async def test_answer_persists_verified_sources_with_agent_message():
    service, _, message_repository, _, _, _ = _build_service(
        sessions=[_session()],
        documents=[_document()],
        units=[_unit()],
        search_results=[_search_result()],
        agent_result=_grounded_answer(),
    )

    response = await service.answer(
        session_id="session-1",
        query="什么是 polymorphisme？",
    )

    assert len(response.source_context) == 1
    source = response.source_context[0]
    assert source["chunk_id"] == "chunk-1"
    assert source["document_unit_id"] == "unit-1"
    assert source["document_id"] == "document-1"
    assert source["document_title"] == "Programmation orientée objet"
    assert source["page"] == 4
    assert source["locator"] == {
        "surface_number": 4,
        "kind": "regions",
        "regions": [{"x": 0.1, "y": 0.2, "width": 0.4, "height": 0.04}],
    }
    assert message_repository.messages[-1].source_context_json == {
        "citations": response.source_context
    }


@pytest.mark.parametrize(
    "invalid_citation",
    [
        {
            "id": "citation-foreign-chunk",
            "chunk_id": "chunk-foreign",
            "document_unit_id": "unit-1",
            "source_text": "Le polymorphisme",
            "start_char": 0,
            "end_char": 16,
        },
        {
            "id": "citation-invented-text",
            "chunk_id": "chunk-1",
            "document_unit_id": "unit-1",
            "source_text": "Texte inventé",
            "start_char": 0,
            "end_char": 13,
        },
    ],
)
@pytest.mark.asyncio
async def test_answer_rejects_citation_not_grounded_in_retrieved_content(invalid_citation):
    service, _, message_repository, _, _, _ = _build_service(
        sessions=[_session()],
        documents=[_document()],
        units=[_unit()],
        search_results=[_search_result()],
        agent_result={"answer": "未经验证的回答", "citations": [invalid_citation]},
    )

    with pytest.raises(ValueError, match="citation"):
        await service.answer(
            session_id="session-1",
            query="诱导模型引用不存在的资料",
        )

    assert message_repository.messages == []


@pytest.mark.asyncio
async def test_answer_does_not_persist_messages_when_generation_fails():
    service, _, message_repository, _, _, _ = _build_service(
        sessions=[_session()],
        documents=[_document()],
        units=[_unit()],
        search_results=[_search_result()],
        agent_error=RuntimeError("provider unavailable"),
    )

    with pytest.raises(RuntimeError, match="provider unavailable"):
        await service.answer(
            session_id="session-1",
            query="什么是 polymorphisme？",
        )

    assert message_repository.messages == []
