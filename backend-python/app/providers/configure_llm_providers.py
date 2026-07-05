"""从本地 secrets 初始化并按 role 激活 LLM Provider 配置。"""

from __future__ import annotations

from pathlib import Path

from app.db.connection import get_runtime_session_factory, initialize_runtime_database
from app.db.init_db import SQLiteVecLoader, load_sqlite_vec_extension
from app.entities.provider_config import ProviderConfig
from app.providers.llm_provider_secrets import (
    LLMProviderRole,
    load_active_llm_provider_configs,
    set_runtime_llm_provider_secrets_path,
)
from app.providers.registry import ProviderRegistry
from app.repositories.provider_config_repository import ProviderConfigRepository


def configure_active_llm_providers(
    *,
    secrets_path: str | Path | None = None,
    database_url: str | None = None,
    sqlite_vec_loader: SQLiteVecLoader = load_sqlite_vec_extension,
) -> dict[LLMProviderRole, ProviderConfig]:
    """读取 llm_providers.json，将 role provider 幂等写入 DB 并激活。"""

    initialize_runtime_database(
        database_url=database_url,
        sqlite_vec_loader=sqlite_vec_loader,
    )
    set_runtime_llm_provider_secrets_path(secrets_path)
    configs = load_active_llm_provider_configs(secrets_path)
    session_factory = get_runtime_session_factory(
        database_url=database_url,
        sqlite_vec_loader=sqlite_vec_loader,
    )

    with session_factory() as session:
        repo = ProviderConfigRepository(session)
        for config in configs.values():
            existing = repo.get_by_name(config.name)
            if existing is not None:
                config.id = existing.id
                config.created_at = existing.created_at
            config.is_active = True
            repo.save(config)
        session.commit()

    for role, config in configs.items():
        ProviderRegistry.activate(config, role=role)
    return configs


def main() -> None:
    configs = configure_active_llm_providers()
    roles = ", ".join(f"{role.value}={config.name}" for role, config in configs.items())
    print(f"LLM providers configured: {roles}")


if __name__ == "__main__":
    main()
