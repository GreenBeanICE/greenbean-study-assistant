from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.agents.chat_agent import ChatAgent
from app.db.connection import DEFAULT_EMBEDDING_DIMENSION, get_db_session
from app.providers.base import ProviderConfigurationError
from app.providers.embedding_base import EmbeddingProviderError
from app.providers.embedding_registry import (
    EmbeddingProviderNotFoundError,
    EmbeddingProviderRegistry,
)
from app.providers.registry import ProviderNotFoundError
from app.rag.retriever import Retriever, SQLiteVecRetriever
from app.repositories.chat_message_repository import ChatMessageRepository
from app.repositories.chat_session_repository import ChatSessionRepository
from app.repositories.document_repository import DocumentRepository
from app.repositories.document_unit_repository import DocumentUnitRepository
from app.repositories.embedding_repository import EmbeddingRepository
from app.repositories.section_repository import SectionRepository
from app.schemas.chat_schema import (
    ChatMessageCreateRequest,
    ChatSessionCreateRequest,
)
from app.services.chat_service import (
    ChatGenerationError,
    ChatScopeError,
    ChatService,
    ChatSessionNotFoundError,
)
from app.services.embedding_service import EmbeddingService


router = APIRouter(prefix="/chat", tags=["Chat"])
_PROVIDER_ERRORS = (
    ProviderNotFoundError,
    ProviderConfigurationError,
    EmbeddingProviderNotFoundError,
    EmbeddingProviderError,
)


def get_chat_service(
    session: Annotated[Session, Depends(get_db_session)],
) -> ChatService:
    try:
        embedding_provider = EmbeddingProviderRegistry.get_active()
        embedding_dimension = embedding_provider.get_model_info().dimension
    except EmbeddingProviderNotFoundError:
        embedding_provider = None
        embedding_dimension = DEFAULT_EMBEDDING_DIMENSION

    return ChatService(
        chat_session_repository=ChatSessionRepository(session),
        chat_message_repository=ChatMessageRepository(session),
        document_repository=DocumentRepository(session),
        section_repository=SectionRepository(session),
        document_unit_repository=DocumentUnitRepository(session),
        embedding_service=EmbeddingService(
            EmbeddingRepository(session, embedding_dimension=embedding_dimension),
            provider=embedding_provider,
        ),
        retriever=Retriever(
            vector_index=SQLiteVecRetriever(
                session=session,
                embedding_dimension=embedding_dimension,
            )
        ),
        answer_agent=ChatAgent(),
    )


@router.post("/sessions")
def create_chat_session(
    request: ChatSessionCreateRequest,
    service: Annotated[ChatService, Depends(get_chat_service)],
):
    try:
        chat_session = service.create_session(
            workspace_id=request.workspace_id,
            document_id=request.document_id,
            title=request.title,
        )
    except _CHAT_SERVICE_ERRORS as exc:
        raise _http_exception(exc) from exc
    return {
        "code": 200,
        "message": "会话创建成功",
        "data": {"session": chat_session.model_dump()},
    }


@router.get("/sessions")
def list_chat_sessions(
    workspace_id: str,
    service: Annotated[ChatService, Depends(get_chat_service)],
):
    try:
        sessions = service.list_sessions(workspace_id=workspace_id)
    except _CHAT_SERVICE_ERRORS as exc:
        raise _http_exception(exc) from exc
    return {
        "code": 200,
        "message": "会话列表获取成功",
        "data": {"sessions": [chat_session.model_dump() for chat_session in sessions]},
    }


@router.get("/sessions/{session_id}/messages")
def list_chat_messages(
    session_id: str,
    service: Annotated[ChatService, Depends(get_chat_service)],
):
    try:
        messages = service.list_messages(session_id=session_id)
    except _CHAT_SERVICE_ERRORS as exc:
        raise _http_exception(exc) from exc
    return {
        "code": 200,
        "message": "会话消息获取成功",
        "data": {"messages": [message.model_dump() for message in messages]},
    }


@router.post("/sessions/{session_id}/messages")
async def answer_chat_message(
    session_id: str,
    request: ChatMessageCreateRequest,
    service: Annotated[ChatService, Depends(get_chat_service)],
):
    try:
        response = await service.answer(
            session_id=session_id,
            query=request.query,
            section_id=request.section_id,
            top_k=request.top_k,
        )
    except _CHAT_SERVICE_ERRORS as exc:
        raise _http_exception(exc) from exc
    return {
        "code": 200,
        "message": "问答完成",
        "data": response.model_dump(),
    }


_CHAT_SERVICE_ERRORS = (
    ChatSessionNotFoundError,
    ChatScopeError,
    ChatGenerationError,
    *_PROVIDER_ERRORS,
    ValueError,
)


def _http_exception(exc: Exception) -> HTTPException:
    if isinstance(exc, ChatSessionNotFoundError):
        return HTTPException(status_code=404, detail=str(exc))
    if isinstance(exc, ChatScopeError):
        return HTTPException(status_code=400, detail=str(exc))
    if isinstance(exc, ChatGenerationError):
        return HTTPException(
            status_code=502,
            detail={
                "code": "CHAT_GENERATION_FAILED",
                "message": "问答生成失败，请重试",
            },
        )
    if isinstance(exc, _PROVIDER_ERRORS):
        return HTTPException(
            status_code=503,
            detail={
                "code": "AI_PROVIDER_NOT_CONFIGURED",
                "message": "尚未配置 AI 模型服务",
            },
        )
    return HTTPException(status_code=400, detail=str(exc))
