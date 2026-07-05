"""Role-based LLM Provider 本地 secrets 配置读取与解析。"""

import json
from enum import StrEnum
from pathlib import Path
from typing import Any

from app.entities.provider_config import ProviderConfig
from app.enums.api_mode import ApiMode
from app.providers.base import ProviderConfigurationError

BACKEND_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_LLM_PROVIDERS_SECRETS_PATH = BACKEND_ROOT / "secrets" / "llm_providers.json"
LLM_SECRET_REF_PREFIX = "secret://llm.providers."
LLM_SECRET_REF_SUFFIX = ".api_key"
_runtime_llm_provider_secrets_path: Path | None = None


class LLMProviderRole(StrEnum):
    OUTLINE = "outline"
    SECTION_ANALYSIS = "section_analysis"
    CHAT = "chat"
    CLASSIFICATION = "classification"


class LLMProviderSecretsError(ProviderConfigurationError):
    """LLM Provider secrets 无法安全加载。"""


def llm_api_key_secret_ref(provider_name: str) -> str:
    """返回 provider_configs.api_key 中应持久化的 LLM 密钥引用。"""

    return f"{LLM_SECRET_REF_PREFIX}{provider_name}{LLM_SECRET_REF_SUFFIX}"


def set_runtime_llm_provider_secrets_path(path: str | Path | None) -> None:
    """设置当前进程解析 LLM secret ref 时使用的 secrets 文件路径。"""

    global _runtime_llm_provider_secrets_path
    _runtime_llm_provider_secrets_path = Path(path) if path is not None else None


def load_active_llm_provider_configs(
    secrets_path: str | Path | None = None,
) -> dict[LLMProviderRole, ProviderConfig]:
    """读取每个 role 的 active LLM provider 配置。"""

    path = _resolve_secrets_path(secrets_path)
    payload = _read_json_object(path, "LLM provider secrets")
    active = payload.get("active")
    if not isinstance(active, dict):
        raise LLMProviderSecretsError("LLM provider secrets 缺少 active role mapping")
    providers = payload.get("providers")
    if not isinstance(providers, dict):
        raise LLMProviderSecretsError("LLM provider secrets 缺少 providers")

    configs: dict[LLMProviderRole, ProviderConfig] = {}
    for role in LLMProviderRole:
        provider_name = _required_string(
            active,
            role.value,
            f"LLM provider secrets 缺少 active.{role.value}",
        )
        raw_config = providers.get(provider_name)
        if not isinstance(raw_config, dict):
            raise LLMProviderSecretsError(
                f"LLM provider active.{role.value} 指向不存在的 provider: {provider_name}"
            )
        configs[role] = _provider_config_from_payload(provider_name, raw_config)
    return configs


def resolve_llm_api_key(
    value: str,
    secrets_path: str | Path | None = None,
) -> str:
    """解析 provider_configs.api_key 中的 secret://llm.providers 引用。"""

    if not value.startswith(LLM_SECRET_REF_PREFIX):
        return value

    provider_name = _provider_name_from_secret_ref(value)
    path = _resolve_secrets_path(secrets_path)
    payload = _read_json_object(path, "LLM provider secrets")
    providers = payload.get("providers")
    if not isinstance(providers, dict):
        raise LLMProviderSecretsError("LLM provider secrets 缺少 providers")

    raw_config = providers.get(provider_name)
    if not isinstance(raw_config, dict):
        raise LLMProviderSecretsError(
            f"LLM provider secret 引用指向不存在的 provider: {provider_name}"
        )

    return _required_string(
        raw_config,
        "api_key",
        f"LLM provider {provider_name} 缺少 api_key",
    )


def _provider_config_from_payload(provider_name: str, raw_config: dict[str, Any]) -> ProviderConfig:
    api_mode = _required_string(
        raw_config,
        "api_mode",
        f"LLM provider {provider_name} 缺少 api_mode",
    )
    if api_mode != ApiMode.OPENAI_COMPAT.value:
        raise LLMProviderSecretsError(f"不支持的 LLM provider api_mode: {api_mode}")

    _required_string(
        raw_config,
        "api_key",
        f"LLM provider {provider_name} 缺少 api_key",
    )
    api_host = _required_string(
        raw_config,
        "api_host",
        f"LLM provider {provider_name} 缺少 api_host",
    )
    model_id = _required_string(
        raw_config,
        "model_id",
        f"LLM provider {provider_name} 缺少 model_id",
    )
    display_name = _required_string(
        raw_config,
        "display_name",
        f"LLM provider {provider_name} 缺少 display_name",
    )

    return ProviderConfig(
        name=provider_name,
        api_mode=ApiMode.OPENAI_COMPAT,
        api_key=llm_api_key_secret_ref(provider_name),
        api_host=api_host,
        api_path=_optional_string(raw_config, "api_path") or "/v1/chat/completions",
        model_id=model_id,
        display_name=display_name,
        context_window=_optional_positive_int(raw_config, "context_window", 65536),
        max_output_tokens=_optional_positive_int(raw_config, "max_output_tokens", 8192),
        is_active=True,
    )


def _resolve_secrets_path(secrets_path: str | Path | None) -> Path:
    if secrets_path is not None:
        return Path(secrets_path)
    if _runtime_llm_provider_secrets_path is not None:
        return _runtime_llm_provider_secrets_path
    return DEFAULT_LLM_PROVIDERS_SECRETS_PATH


def _provider_name_from_secret_ref(value: str) -> str:
    if not value.endswith(LLM_SECRET_REF_SUFFIX):
        raise LLMProviderSecretsError("LLM provider secret 引用格式无效")
    provider_name = value[len(LLM_SECRET_REF_PREFIX) : -len(LLM_SECRET_REF_SUFFIX)]
    if not provider_name.strip():
        raise LLMProviderSecretsError("LLM provider secret 引用缺少 provider 名称")
    return provider_name


def _read_json_object(path: Path, label: str) -> dict[str, Any]:
    try:
        content = path.read_text(encoding="utf-8")
    except FileNotFoundError as exc:
        raise LLMProviderSecretsError(f"{label} 文件不存在: {path}") from exc
    except OSError as exc:
        raise LLMProviderSecretsError(f"无法读取 {label} 文件: {path}") from exc

    try:
        payload = json.loads(content)
    except json.JSONDecodeError as exc:
        raise LLMProviderSecretsError(f"{label} 不是有效 JSON") from exc
    if not isinstance(payload, dict):
        raise LLMProviderSecretsError(f"{label} 顶层必须是 JSON object")
    return payload


def _required_string(payload: dict[str, Any], key: str, message: str) -> str:
    value = payload.get(key)
    if not isinstance(value, str) or not value.strip():
        raise LLMProviderSecretsError(message)
    return value.strip()


def _optional_string(payload: dict[str, Any], key: str) -> str | None:
    value = payload.get(key)
    if value is None:
        return None
    if not isinstance(value, str) or not value.strip():
        raise LLMProviderSecretsError(f"LLM provider {key} 必须是非空字符串")
    return value.strip()


def _optional_positive_int(payload: dict[str, Any], key: str, default: int) -> int:
    value = payload.get(key, default)
    if not isinstance(value, int) or value <= 0:
        raise LLMProviderSecretsError(f"LLM provider {key} 必须是正整数")
    return value
