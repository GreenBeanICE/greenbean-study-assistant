# Python 后端应用入口占位文件，后续用于创建 FastAPI 应用并注册路由。
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import analysis_controller, chat_controller, document_controller
from app.db.connection import initialize_runtime_database
from app.providers.base import ProviderConfigurationError
from app.providers.configure_llm_providers import configure_active_llm_providers
from app.providers.embedding_registry import EmbeddingProviderRegistry
from app.providers.embedding_setup import initialize_embedding_provider
from app.providers.registry import ProviderRegistry


@asynccontextmanager
async def lifespan(fastapi_app: FastAPI) -> AsyncIterator[None]:
    """应用生命周期：启动时装配 Embedding Provider，关闭时清理进程内状态。"""

    database_result = initialize_runtime_database()
    fastapi_app.state.database_path = str(database_result.database_path)
    fastapi_app.state.database_persistence_ready = database_result.persistence_ready
    setup_result = initialize_embedding_provider()
    fastapi_app.state.embedding_available = setup_result.available
    fastapi_app.state.embedding_error = setup_result.error
    try:
        llm_configs = configure_active_llm_providers()
        fastapi_app.state.llm_provider_available = True
        fastapi_app.state.llm_provider_roles = {
            role.value: config.name for role, config in llm_configs.items()
        }
        fastapi_app.state.llm_provider_error = None
    except (ProviderConfigurationError, ValueError):
        ProviderRegistry.clear()
        fastapi_app.state.llm_provider_available = False
        fastapi_app.state.llm_provider_error = "AI Provider 配置不可用"
    try:
        yield
    finally:
        EmbeddingProviderRegistry.clear()
        ProviderRegistry.clear()


app = FastAPI(title="Greenbean Study Assistant API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^(http://(localhost|127\.0\.0\.1)(:\d+)?|https?://tauri\.localhost|tauri://localhost)$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 注册文档上传解析的路由
app.include_router(document_controller.router, prefix="/api")
app.include_router(analysis_controller.router, prefix="/api")
app.include_router(chat_controller.router, prefix="/api")

# ... 你的其他 main.py 配置（如 CORS、其他路由等）
