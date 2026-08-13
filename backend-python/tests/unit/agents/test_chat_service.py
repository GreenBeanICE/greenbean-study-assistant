from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.entities import ChatMessage
from app.enums import MessageRole
from app.providers.base import ChatResult
from app.rag.retriever import ChunkSearchResult


def _retrieved_context() -> list[ChunkSearchResult]:
    return [
        ChunkSearchResult(
            chunk_id="chunk-1",
            document_unit_id="unit-1",
            text_content="Le polymorphisme permet de traiter plusieurs types.",
            page_number=4,
            distance=0.04,
            metadata_json={"document_id": "document-1"},
        )
    ]


@patch("app.agents.chat_agent.ProviderRegistry")
@pytest.mark.asyncio
async def test_chat_agent_generates_structured_answer_from_history_and_retrieved_sources(
    mock_registry,
):
    provider = MagicMock()
    provider.chat_completion = AsyncMock(
        return_value=ChatResult(
            content=(
                '{"answer":"多态允许统一处理不同具体类型。",'
                '"citations":[{"id":"citation-1","chunk_id":"chunk-1",'
                '"document_unit_id":"unit-1","source_text":"Le polymorphisme",'
                '"start_char":0,"end_char":16}]}'
            )
        )
    )
    mock_registry.get_active.return_value = provider

    from app.agents.chat_agent import ChatAgent

    agent = ChatAgent()
    answer = await agent.generate_answer(
        question="这个概念有什么作用？",
        history=[
            ChatMessage(
                session_id="session-1",
                role=MessageRole.USER,
                content="什么是 polymorphisme？",
            ),
            ChatMessage(
                session_id="session-1",
                role=MessageRole.AGENT,
                content="它是面向对象编程中的多态。",
            ),
        ],
        retrieved_context=_retrieved_context(),
    )

    assert answer["answer"] == "多态允许统一处理不同具体类型。"
    assert answer["citations"][0]["chunk_id"] == "chunk-1"
    call = provider.chat_completion.await_args.kwargs
    assert [message["role"] for message in call["messages"]] == [
        "system",
        "user",
        "assistant",
        "user",
    ]
    assert "chunk_id=chunk-1" in call["messages"][-1]["content"]
    assert "document_unit_id=unit-1" in call["messages"][-1]["content"]
    assert call["response_format"] == {"type": "json_object"}


@patch("app.agents.chat_agent.ProviderRegistry")
@pytest.mark.asyncio
async def test_chat_agent_rejects_malformed_provider_response(mock_registry):
    provider = MagicMock()
    provider.chat_completion = AsyncMock(return_value=ChatResult(content="not-json"))
    mock_registry.get_active.return_value = provider

    from app.agents.chat_agent import ChatAgent

    with pytest.raises(ValueError, match="chat provider response"):
        await ChatAgent().generate_answer(
            question="什么是 polymorphisme？",
            history=[],
            retrieved_context=_retrieved_context(),
        )
