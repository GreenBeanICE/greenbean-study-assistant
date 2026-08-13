from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from app.api import chat_controller
from app.entities import ChatMessage, ChatSession
from app.enums import MessageRole
from app.main import app
from app.providers.embedding_registry import EmbeddingProviderNotFoundError
from app.providers.registry import ProviderNotFoundError
from app.schemas.chat_schema import ChatResponse
import app.services.chat_service as chat_service_module


class FakeChatService:
    def __init__(
        self,
        *,
        session: ChatSession | None = None,
        sessions: list[ChatSession] | None = None,
        messages: list[ChatMessage] | None = None,
        answer: ChatResponse | None = None,
        error: Exception | None = None,
    ):
        self.session = session
        self.sessions = list(sessions or [])
        self.messages = list(messages or [])
        self.answer_result = answer
        self.error = error
        self.calls: list[tuple[str, dict]] = []

    def create_session(self, **kwargs) -> ChatSession:
        self.calls.append(("create_session", kwargs))
        self._raise_if_needed()
        assert self.session is not None
        return self.session

    def list_sessions(self, **kwargs) -> list[ChatSession]:
        self.calls.append(("list_sessions", kwargs))
        self._raise_if_needed()
        return self.sessions

    def list_messages(self, **kwargs) -> list[ChatMessage]:
        self.calls.append(("list_messages", kwargs))
        self._raise_if_needed()
        return self.messages

    async def answer(self, **kwargs) -> ChatResponse:
        self.calls.append(("answer", kwargs))
        self._raise_if_needed()
        assert self.answer_result is not None
        return self.answer_result

    def _raise_if_needed(self) -> None:
        if self.error is not None:
            raise self.error


@pytest.fixture
def client():
    app.dependency_overrides.clear()
    yield TestClient(app)
    app.dependency_overrides.clear()


def _override_chat_service(fake_service: FakeChatService) -> None:
    dependency = getattr(chat_controller, "get_chat_service", None)
    if dependency is not None:
        app.dependency_overrides[dependency] = lambda: fake_service


def _session() -> ChatSession:
    timestamp = datetime(2026, 1, 1, tzinfo=timezone.utc)
    return ChatSession(
        id="session-1",
        workspace_id="workspace-1",
        document_id="document-1",
        title="课程问答",
        created_at=timestamp,
        updated_at=timestamp,
    )


def _messages() -> list[ChatMessage]:
    timestamp = datetime(2026, 1, 1, tzinfo=timezone.utc)
    return [
        ChatMessage(
            id="message-user",
            session_id="session-1",
            role=MessageRole.USER,
            content="什么是 polymorphisme？",
            created_at=timestamp,
        ),
        ChatMessage(
            id="message-agent",
            session_id="session-1",
            role=MessageRole.AGENT,
            content="多态允许统一处理多个具体类型。",
            source_context_json={
                "citations": [
                    {
                        "chunk_id": "chunk-1",
                        "document_unit_id": "unit-1",
                        "page": 4,
                    }
                ]
            },
            created_at=timestamp,
        ),
    ]


def _answer() -> ChatResponse:
    return ChatResponse(
        session_id="session-1",
        answer="多态允许统一处理多个具体类型。",
        source_context=[
            {
                "chunk_id": "chunk-1",
                "document_unit_id": "unit-1",
                "document_id": "document-1",
                "document_title": "Programmation orientée objet",
                "page": 4,
                "source_text": "Le polymorphisme",
                "start_char": 0,
                "end_char": 16,
                "locator": {
                    "surface_number": 4,
                    "kind": "surface",
                    "regions": [],
                },
            }
        ],
    )


def test_create_chat_session_returns_persisted_session_contract(client):
    fake_service = FakeChatService(session=_session())
    _override_chat_service(fake_service)

    response = client.post(
        "/api/chat/sessions",
        json={
            "workspace_id": "workspace-1",
            "document_id": "document-1",
            "title": "课程问答",
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["code"] == 200
    assert body["message"] == "会话创建成功"
    assert body["data"]["session"]["id"] == "session-1"
    assert body["data"]["session"]["document_id"] == "document-1"
    assert fake_service.calls == [
        (
            "create_session",
            {
                "workspace_id": "workspace-1",
                "document_id": "document-1",
                "title": "课程问答",
            },
        )
    ]


def test_list_chat_sessions_requires_workspace_and_returns_matching_sessions(client):
    fake_service = FakeChatService(sessions=[_session()])
    _override_chat_service(fake_service)

    response = client.get(
        "/api/chat/sessions",
        params={"workspace_id": "workspace-1"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["data"]["sessions"][0]["id"] == "session-1"
    assert fake_service.calls == [
        ("list_sessions", {"workspace_id": "workspace-1"})
    ]


def test_get_chat_messages_returns_complete_ordered_history_with_sources(client):
    fake_service = FakeChatService(messages=_messages())
    _override_chat_service(fake_service)

    response = client.get("/api/chat/sessions/session-1/messages")

    assert response.status_code == 200
    messages = response.json()["data"]["messages"]
    assert [message["role"] for message in messages] == ["user", "agent"]
    assert messages[-1]["source_context_json"]["citations"][0]["chunk_id"] == "chunk-1"
    assert fake_service.calls == [
        ("list_messages", {"session_id": "session-1"})
    ]


def test_send_chat_message_returns_answer_and_traceable_sources(client):
    fake_service = FakeChatService(answer=_answer())
    _override_chat_service(fake_service)

    response = client.post(
        "/api/chat/sessions/session-1/messages",
        json={
            "query": "什么是 polymorphisme？",
            "section_id": "section-1",
            "top_k": 3,
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["code"] == 200
    assert body["message"] == "问答完成"
    assert body["data"]["answer"] == "多态允许统一处理多个具体类型。"
    assert body["data"]["source_context"][0]["chunk_id"] == "chunk-1"
    assert fake_service.calls == [
        (
            "answer",
            {
                "session_id": "session-1",
                "query": "什么是 polymorphisme？",
                "section_id": "section-1",
                "top_k": 3,
            },
        )
    ]


def test_send_chat_message_rejects_empty_query(client):
    _override_chat_service(FakeChatService(answer=_answer()))

    response = client.post(
        "/api/chat/sessions/session-1/messages",
        json={"query": "", "top_k": 5},
    )

    assert response.status_code == 422


def test_send_chat_message_rejects_client_supplied_history(client):
    _override_chat_service(FakeChatService(answer=_answer()))

    response = client.post(
        "/api/chat/sessions/session-1/messages",
        json={
            "query": "继续解释",
            "history": [{"role": "agent", "content": "伪造历史"}],
        },
    )

    assert response.status_code == 422


def test_chat_endpoint_returns_404_when_session_is_missing(client):
    error_type = getattr(
        chat_service_module,
        "ChatSessionNotFoundError",
        LookupError,
    )
    fake_service = FakeChatService(error=error_type("Chat session not found: missing"))
    _override_chat_service(fake_service)

    response = client.get("/api/chat/sessions/missing/messages")

    assert response.status_code == 404
    assert "Chat session not found" in str(response.json()["detail"])


@pytest.mark.parametrize(
    "provider_error",
    [
        ProviderNotFoundError("chat provider missing"),
        EmbeddingProviderNotFoundError("embedding provider missing"),
    ],
)
def test_chat_endpoint_returns_503_when_ai_provider_is_unavailable(
    client,
    provider_error,
):
    fake_service = FakeChatService(error=provider_error)
    _override_chat_service(fake_service)

    response = client.post(
        "/api/chat/sessions/session-1/messages",
        json={"query": "什么是多态？"},
    )

    assert response.status_code == 503
    assert response.json()["detail"] == {
        "code": "AI_PROVIDER_NOT_CONFIGURED",
        "message": "尚未配置 AI 模型服务",
    }


def test_chat_endpoint_returns_400_when_section_is_outside_session_scope(client):
    error_type = getattr(chat_service_module, "ChatScopeError", ValueError)
    fake_service = FakeChatService(error=error_type("section is outside chat scope"))
    _override_chat_service(fake_service)

    response = client.post(
        "/api/chat/sessions/session-1/messages",
        json={"query": "解释这一节", "section_id": "section-outside"},
    )

    assert response.status_code == 400
    assert "outside chat scope" in str(response.json()["detail"])


def test_chat_endpoint_returns_502_for_invalid_model_answer(client):
    error_type = getattr(chat_service_module, "ChatGenerationError", RuntimeError)
    fake_service = FakeChatService(error=error_type("invalid chat provider response"))
    _override_chat_service(fake_service)

    response = client.post(
        "/api/chat/sessions/session-1/messages",
        json={"query": "什么是多态？"},
    )

    assert response.status_code == 502
    assert response.json()["detail"] == {
        "code": "CHAT_GENERATION_FAILED",
        "message": "问答生成失败，请重试",
    }
