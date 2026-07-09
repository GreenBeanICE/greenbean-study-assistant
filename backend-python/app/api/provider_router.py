"""
Provider 配置路由（内存模式），无需数据库即可配置 AI Provider。
直接在 ProviderRegistry 上操作，不修改原有的 provider_service。
"""
from fastapi import APIRouter, HTTPException
from fastapi import status as http_status

from app.entities.provider_config import ProviderConfig
from app.enums.api_mode import ApiMode
from app.providers.registry import ProviderRegistry

router = APIRouter(prefix="/provider", tags=["Provider"])

_RESPONSE_400_BAD_REQUEST = {
    http_status.HTTP_400_BAD_REQUEST: {"description": "请求参数无效"}
}
_RESPONSE_500_INTERNAL_ERROR = {
    http_status.HTTP_500_INTERNAL_SERVER_ERROR: {"description": "服务器内部错误"}
}


@router.post(
    "/activate",
    responses=_RESPONSE_400_BAD_REQUEST,
)
async def activate_provider(request: dict):
    """
    激活 AI Provider（内存模式，无需数据库）。
    
    请求体:
    {
        "api_key": "sk-xxx",
        "api_host": "https://api.deepseek.com",
        "model_id": "deepseek-chat",
        "name": "my-provider",
        "display_name": "我的 AI 模型"
    }
    """
    api_key = request.get("api_key", "")
    api_host = request.get("api_host", "")
    model_id = request.get("model_id", "")
    name = request.get("name", "default")
    display_name = request.get("display_name", name)

    if not api_key or not api_host or not model_id:
        raise HTTPException(
            status_code=400,
            detail="api_key、api_host 和 model_id 为必填参数",
        )

    try:
        config = ProviderConfig(
            name=name,
            api_mode=ApiMode.OPENAI_COMPAT,
            api_key=api_key,
            api_host=api_host,
            model_id=model_id,
            display_name=display_name,
            is_active=True,
        )
        ProviderRegistry.activate(config)
        return {
            "code": 200,
            "message": f"Provider '{display_name}' 已激活",
            "data": {
                "name": config.name,
                "display_name": config.display_name,
                "model_id": config.model_id,
                "api_host": config.api_host,
            },
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"激活 Provider 失败: {str(e)}")


@router.get("/status")
async def get_provider_status():
    """
    查看当前 Provider 激活状态。
    """
    active_config = ProviderRegistry.get_active_config()
    if active_config is None:
        return {
            "code": 200,
            "data": {
                "active": False,
                "provider": None,
            },
        }
    return {
        "code": 200,
        "data": {
            "active": True,
            "provider": {
                "name": active_config.name,
                "display_name": active_config.display_name,
                "model_id": active_config.model_id,
                "api_host": active_config.api_host,
                "context_window": active_config.context_window,
                "max_output_tokens": active_config.max_output_tokens,
            },
        },
    }