import os
from pathlib import Path
from functools import lru_cache
from urllib.parse import urlsplit
from typing import Literal
from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]


def deployment_origins():
    """Exact server-provided project identities, never an incoming Host/Origin header."""
    origins = []
    for name in ("VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_URL"):
        value = os.environ.get(name, "").strip()
        if not value:
            continue
        try:
            url = urlsplit(value if "://" in value else "https://" + value)
            if (
                url.scheme != "https"
                or not url.hostname
                or url.username
                or url.password
                or url.path not in ("", "/")
                or url.query
                or url.fragment
                or url.port not in (None, 443)
                or "*" in url.netloc
                or "\\" in url.netloc
            ):
                continue
            origins.append("https://" + url.hostname.lower())
        except ValueError:
            continue
    return list(dict.fromkeys(origins))


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore", env_ignore_empty=True)
    database_url: str = "sqlite:///./twiggy.db"
    db_pool_size: int = Field(default=5, ge=1, le=20)
    db_max_overflow: int = Field(default=10, ge=0, le=20)
    jwt_secret: str = "development-only-change-this-secret-32-chars"
    environment: str = "development"
    cors_origins: list[str] = ["http://localhost:3000"]
    public_api_url: str = "http://localhost:8000"
    mcp_internal_url: str = "http://127.0.0.1:8000/mcp"
    eval_enabled: bool = True
    order_step_seconds: int = Field(default=20, ge=1)
    confirmation_seconds: int = Field(default=300, ge=1)
    llm_provider: Literal["groq", "gemini", "openai"] = "groq"
    llm_fallback_enabled: bool = True
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-20b"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.1-flash-lite"
    openai_api_key: str = ""
    openmeteo_api_key: str = ""
    openai_model: str = "gpt-4.1-mini"
    llm_input_price_per_million: float | None = None
    llm_output_price_per_million: float | None = None

    groq_input_price_per_million: float | None = None
    groq_output_price_per_million: float | None = None
    gemini_input_price_per_million: float | None = None
    gemini_output_price_per_million: float | None = None
    openai_input_price_per_million: float | None = None
    openai_output_price_per_million: float | None = None

    @field_validator("openai_api_key", "groq_api_key", "gemini_api_key", mode="before")
    @classmethod
    def trim_api_key(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("database_url", mode="before")
    @classmethod
    def postgres_driver(cls, value):
        for prefix in ("postgres://", "postgresql://"):
            if isinstance(value, str) and value.startswith(prefix):
                return "postgresql+psycopg://" + value[len(prefix) :]
        return value

    @property
    def browser_origins(self):
        return list(dict.fromkeys([*self.cors_origins, *deployment_origins()]))

    def check(self):
        if os.environ.get("VERCEL") == "1" and self.environment != "production":
            raise RuntimeError("ENVIRONMENT must be production for the Vercel deployment")
        if self.environment == "production" and not self.database_url.startswith("postgresql+psycopg://"):
            raise RuntimeError("DATABASE_URL must be a cloud PostgreSQL connection for production")
        if self.environment == "production" and (
            "development" in self.jwt_secret
            or self.jwt_secret.startswith("replace-")
            or len(self.jwt_secret) < 32
        ):
            raise RuntimeError("Set a random JWT_SECRET of at least 32 characters for production")


@lru_cache
def settings():
    value = Settings()
    value.check()
    return value
