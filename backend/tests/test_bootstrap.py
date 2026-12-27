"""An invalid deployment fails closed and reports only safe setting names."""

from pydantic_settings import SettingsError
from starlette.testclient import TestClient
from app.bootstrap import StartupFailure, startup_diagnostic
from app.config import Settings


def test_malformed_cors_reports_the_field_without_configuration_values():
    diagnostic = startup_diagnostic(
        SettingsError(
            'error parsing value for field "cors_origins" from source EnvSettingsSource: private-password'
        )
    )
    assert diagnostic == {"code": "CONFIGURATION_INVALID", "fields": ["CORS_ORIGINS"]}
    with TestClient(StartupFailure(diagnostic)) as client:
        health = client.get("/api/health")
        assert health.status_code == 503
        assert health.json()["startup"] == diagnostic
        assert "private-password" not in health.text
        private = client.post("/mcp", json={})
        assert private.status_code == 503
        assert "startup" not in private.json()


def test_validation_diagnostics_never_include_secret_inputs():
    try:
        Settings(_env_file=None, llm_provider="private-key-value")
    except ValueError as exc:
        diagnostic = startup_diagnostic(exc)
    assert diagnostic == {"code": "CONFIGURATION_INVALID", "fields": ["LLM_PROVIDER"]}
    assert "private-key-value" not in str(diagnostic)


def test_invalid_jwt_configuration_reports_no_secret():
    diagnostic = startup_diagnostic(RuntimeError("Set a random JWT_SECRET; hidden-value"))
    assert diagnostic == {"code": "JWT_SECRET_INVALID", "fields": ["JWT_SECRET"]}
    assert "hidden-value" not in str(diagnostic)


def test_production_requires_postgresql_and_vercel_requires_production(monkeypatch):
    import pytest

    monkeypatch.setenv("VERCEL", "1")
    with pytest.raises(RuntimeError, match="ENVIRONMENT"):
        Settings(_env_file=None, environment="development").check()
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        Settings(_env_file=None, environment="production", database_url="sqlite:///").check()


def test_vercel_domains_are_exact_trusted_origins(monkeypatch):
    from app.config import deployment_origins

    monkeypatch.setenv("VERCEL_PROJECT_PRODUCTION_URL", "my-project.vercel.app")
    monkeypatch.setenv("VERCEL_URL", "my-project-unique.vercel.app")
    configured = Settings(_env_file=None, cors_origins=["http://localhost:3000"])
    assert configured.browser_origins == [
        "http://localhost:3000",
        "https://my-project.vercel.app",
        "https://my-project-unique.vercel.app",
    ]
    assert deployment_origins() == ["https://my-project.vercel.app", "https://my-project-unique.vercel.app"]


def test_invalid_platform_origins_do_not_create_wildcards_or_accept_paths(monkeypatch):
    from app.config import deployment_origins

    monkeypatch.setenv("VERCEL_PROJECT_PRODUCTION_URL", "*.vercel.app")
    monkeypatch.setenv("VERCEL_URL", "https://project.vercel.app/attacker-path")
    assert deployment_origins() == []
