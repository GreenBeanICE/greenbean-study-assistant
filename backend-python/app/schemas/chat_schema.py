from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.enums.message_role import MessageRole


class HistoryMessage(BaseModel):
    role: str = Field(..., description="消息角色：'user' 或 'agent'。")
    content: str = Field(..., description="消息内容。")


ChatMessage = HistoryMessage


class ChatMessageCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: str = Field(..., min_length=1, description="用户当前提出的问题。")
    section_id: str | None = Field(default=None, description="可选的章节检索范围。")
    top_k: int = Field(default=5, gt=0, le=20, description="最多召回的语义片段数量。")

    @field_validator("query")
    @classmethod
    def validate_query(cls, value: str) -> str:
        query = value.strip()
        if not query:
            raise ValueError("query must not be blank")
        return query


ChatRequest = ChatMessageCreateRequest


class ChatResponse(BaseModel):
    session_id: str = Field(..., description="会话 ID。")
    answer: str = Field(..., description="AI 生成的回答。")
    source_context: list[dict[str, Any]] = Field(default_factory=list, description="回答引用的检索上下文。")


class ChatSessionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workspace_id: str = Field(..., min_length=1, description="所属工作区 ID。")
    document_id: str | None = Field(default=None, description="关联文档 ID；工作区级会话时留空。")
    title: str = Field(..., min_length=1, description="会话标题。")


class ChatSessionResponse(BaseModel):
    id: str = Field(..., description="会话 ID。")
    workspace_id: str = Field(..., description="所属工作区 ID。")
    document_id: str | None = Field(default=None, description="关联文档 ID。")
    title: str = Field(..., description="会话标题。")
    created_at: datetime = Field(..., description="创建时间。")
    updated_at: datetime = Field(..., description="最后更新时间。")


class ChatMessageResponse(BaseModel):
    id: str = Field(..., description="消息 ID。")
    session_id: str = Field(..., description="所属会话 ID。")
    role: MessageRole = Field(..., description="消息角色。")
    content: str = Field(..., description="消息正文。")
    source_context_json: dict[str, Any] | None = Field(default=None, description="回答引用的检索上下文。")
    created_at: datetime = Field(..., description="创建时间。")
