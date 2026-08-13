import json
from typing import Any

from app.entities import ChatMessage
from app.enums import MessageRole
from app.prompts.chat_prompts import CHAT_SYSTEM_PROMPT, CHAT_USER_PROMPT_TPL
from app.providers.llm_provider_secrets import LLMProviderRole
from app.providers.registry import ProviderRegistry
from app.rag.retriever import ChunkSearchResult


INVALID_PROVIDER_RESPONSE = "invalid chat provider response"


class ChatAgent:
    async def generate_answer(
        self,
        *,
        question: str,
        history: list[ChatMessage],
        retrieved_context: list[ChunkSearchResult],
    ) -> dict[str, Any]:
        provider = ProviderRegistry.get_active(LLMProviderRole.CHAT)
        response = await provider.chat_completion(
            messages=[
                {"role": "system", "content": CHAT_SYSTEM_PROMPT},
                *[
                    {
                        "role": self._provider_role(message.role),
                        "content": message.content,
                    }
                    for message in history
                ],
                {
                    "role": "user",
                    "content": CHAT_USER_PROMPT_TPL.substitute(
                        context=self._format_context(retrieved_context),
                        question=question,
                    ),
                },
            ],
            temperature=0.3,
            response_format={"type": "json_object"},
        )
        return self._parse_provider_output(response.content)

    @staticmethod
    def _provider_role(role: MessageRole) -> str:
        return "assistant" if role == MessageRole.AGENT else "user"

    @staticmethod
    def _format_context(retrieved_context: list[ChunkSearchResult]) -> str:
        sources = []
        for index, source in enumerate(retrieved_context, start=1):
            sources.append(
                "\n".join(
                    (
                        f"[Source {index}]",
                        f"chunk_id={source.chunk_id}",
                        f"document_unit_id={source.document_unit_id}",
                        f"page={source.page_number}",
                        f"content={source.text_content}",
                    )
                )
            )
        return "\n\n".join(sources)

    @staticmethod
    def _parse_provider_output(content: str) -> dict[str, Any]:
        try:
            payload = json.loads(content)
        except (TypeError, json.JSONDecodeError) as exc:
            raise _provider_response_error("expected JSON object") from exc

        if not isinstance(payload, dict):
            raise _provider_response_error("expected JSON object")
        answer = payload.get("answer")
        citations = payload.get("citations")
        if not isinstance(answer, str) or not answer.strip():
            raise _provider_response_error("answer is required")
        if not isinstance(citations, list):
            raise _provider_response_error("citations must be a list")

        required_text_fields = (
            "id",
            "chunk_id",
            "document_unit_id",
            "source_text",
        )
        for citation in citations:
            if not isinstance(citation, dict):
                raise _provider_response_error("citation must be an object")
            if any(
                not isinstance(citation.get(field), str) or not citation[field]
                for field in required_text_fields
            ):
                raise _provider_response_error("citation fields are required")
            start_char = citation.get("start_char")
            end_char = citation.get("end_char")
            if (
                not isinstance(start_char, int)
                or not isinstance(end_char, int)
                or start_char < 0
                or end_char <= start_char
            ):
                raise _provider_response_error("citation range is invalid")

        return {"answer": answer.strip(), "citations": citations}


def _provider_response_error(reason: str) -> ValueError:
    return ValueError(f"{INVALID_PROVIDER_RESPONSE}: {reason}")
