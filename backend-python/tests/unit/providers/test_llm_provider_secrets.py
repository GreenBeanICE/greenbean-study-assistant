import json
import sqlite3
from contextlib import closing

import pytest

from app.providers.base import ProviderConfigurationError
from app.providers.llm_provider_secrets import (
    LLMProviderRole,
    llm_api_key_secret_ref,
    load_active_llm_provider_configs,
    resolve_llm_api_key,
)

SECRET_API_KEY = "real-llm-secret-test-key"


def write_secrets(path, content: object) -> None:
    path.write_text(json.dumps(content), encoding="utf-8")


def llm_secrets_payload(
    *,
    active: dict[str, str] | None = None,
    api_mode: str = "openai-compat",
    api_key: str = SECRET_API_KEY,
) -> dict:
    return {
        "active": active
        or {
            "outline": "outline-model",
            "section_analysis": "analysis-model",
            "chat": "chat-model",
            "classification": "classification-model",
        },
        "providers": {
            "outline-model": provider_payload(
                api_mode=api_mode,
                api_key=api_key,
                model_id="outline-model-id",
                display_name="Outline Model",
            ),
            "analysis-model": provider_payload(
                model_id="analysis-model-id",
                display_name="Analysis Model",
            ),
            "chat-model": provider_payload(
                model_id="chat-model-id",
                display_name="Chat Model",
            ),
            "classification-model": provider_payload(
                model_id="classification-model-id",
                display_name="Classification Model",
            ),
        },
    }


def provider_payload(
    *,
    api_mode: str = "openai-compat",
    api_key: str = "unused-key",
    model_id: str,
    display_name: str,
) -> dict:
    return {
        "api_mode": api_mode,
        "api_key": api_key,
        "api_host": "https://api.test.com/v1",
        "api_path": "/v1/chat/completions",
        "model_id": model_id,
        "display_name": display_name,
        "context_window": 65536,
        "max_output_tokens": 8192,
    }


def sqlite_url(database_path) -> str:
    return f"sqlite:///{database_path.as_posix()}"


def load_test_sqlite_vec(connection: sqlite3.Connection) -> None:
    connection.create_function("vec_version", 0, lambda: "test-sqlite-vec")


def test_load_active_llm_provider_configs_selects_all_roles_and_stores_secret_refs(tmp_path):
    secrets_path = tmp_path / "llm_providers.json"
    write_secrets(secrets_path, llm_secrets_payload())

    configs = load_active_llm_provider_configs(secrets_path)

    assert set(configs) == {
        LLMProviderRole.OUTLINE,
        LLMProviderRole.SECTION_ANALYSIS,
        LLMProviderRole.CHAT,
        LLMProviderRole.CLASSIFICATION,
    }
    assert configs[LLMProviderRole.OUTLINE].name == "outline-model"
    assert configs[LLMProviderRole.OUTLINE].model_id == "outline-model-id"
    assert configs[LLMProviderRole.OUTLINE].api_key == llm_api_key_secret_ref("outline-model")
    assert SECRET_API_KEY not in repr(configs)


def test_load_active_llm_provider_configs_rejects_missing_role(tmp_path):
    secrets_path = tmp_path / "llm_providers.json"
    write_secrets(secrets_path, llm_secrets_payload(active={"outline": "outline-model"}))

    with pytest.raises(ProviderConfigurationError, match="缺少 active.section_analysis"):
        load_active_llm_provider_configs(secrets_path)


def test_load_active_llm_provider_configs_rejects_missing_provider_without_key_leak(tmp_path):
    secrets_path = tmp_path / "llm_providers.json"
    payload = llm_secrets_payload()
    payload["active"]["outline"] = "missing-model"
    write_secrets(secrets_path, payload)

    with pytest.raises(ProviderConfigurationError, match="active.outline 指向不存在") as exc_info:
        load_active_llm_provider_configs(secrets_path)

    assert SECRET_API_KEY not in str(exc_info.value)


def test_resolve_llm_api_key_reads_secret_ref(tmp_path):
    secrets_path = tmp_path / "llm_providers.json"
    write_secrets(secrets_path, llm_secrets_payload())

    value = resolve_llm_api_key(llm_api_key_secret_ref("outline-model"), secrets_path)

    assert value == SECRET_API_KEY


def test_configure_llm_providers_persists_each_role_and_activates_registry(tmp_path):
    from app.db.connection import reset_runtime_database_state
    from app.providers.configure_llm_providers import configure_active_llm_providers
    from app.providers.registry import ProviderRegistry

    secrets_path = tmp_path / "llm_providers.json"
    database_path = tmp_path / "provider.sqlite3"
    write_secrets(secrets_path, llm_secrets_payload())

    try:
        configs = configure_active_llm_providers(
            secrets_path=secrets_path,
            database_url=sqlite_url(database_path),
            sqlite_vec_loader=load_test_sqlite_vec,
        )
        assert configs[LLMProviderRole.OUTLINE].api_key == llm_api_key_secret_ref("outline-model")
        assert ProviderRegistry.get_active(LLMProviderRole.OUTLINE).config.name == "outline-model"
        assert ProviderRegistry.get_active(LLMProviderRole.CHAT).config.name == "chat-model"

        with closing(sqlite3.connect(database_path)) as connection:
            rows = connection.execute(
                """
                SELECT name, api_key, is_active
                FROM provider_configs
                ORDER BY name
                """
            ).fetchall()
    finally:
        ProviderRegistry.clear()
        reset_runtime_database_state()

    assert rows == [
        ("analysis-model", llm_api_key_secret_ref("analysis-model"), 1),
        ("chat-model", llm_api_key_secret_ref("chat-model"), 1),
        ("classification-model", llm_api_key_secret_ref("classification-model"), 1),
        ("outline-model", llm_api_key_secret_ref("outline-model"), 1),
    ]
    assert SECRET_API_KEY not in str(rows)
