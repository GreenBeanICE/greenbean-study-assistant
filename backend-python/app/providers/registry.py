from app.entities.provider_config import ProviderConfig
from app.enums.api_mode import ApiMode
from app.providers.base import AIProvider
from app.providers.llm_provider_secrets import LLMProviderRole
from app.providers.openai_compat_provider import OpenAICompatibleProvider


class ProviderNotFoundError(RuntimeError):
    pass


class ProviderRegistry:
    _active_providers: dict[LLMProviderRole, AIProvider] = {}
    _active_configs: dict[LLMProviderRole, ProviderConfig] = {}

    @classmethod
    def build_provider(cls, config: ProviderConfig) -> AIProvider:
        if config.api_mode == ApiMode.OPENAI_COMPAT:
            return OpenAICompatibleProvider(config)
        raise ValueError(f"不支持的 API 模式: {config.api_mode}")

    @classmethod
    def activate(cls, config: ProviderConfig, *, role: LLMProviderRole) -> AIProvider:
        provider = cls.build_provider(config)
        cls._active_providers[role] = provider
        cls._active_configs[role] = config
        return provider

    @classmethod
    def get_active(cls, role: LLMProviderRole) -> AIProvider:
        provider = cls._active_providers.get(role)
        if provider is None:
            raise ProviderNotFoundError(f"当前没有激活的 {role.value} provider，请先配置并激活。")
        return provider

    @classmethod
    def get_active_config(cls, role: LLMProviderRole) -> ProviderConfig | None:
        return cls._active_configs.get(role)

    @classmethod
    def clear(cls) -> None:
        cls._active_providers.clear()
        cls._active_configs.clear()
