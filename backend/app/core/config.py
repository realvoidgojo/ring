from __future__ import annotations

from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=Path(__file__).resolve().parents[2] / ".env", extra="ignore")

    app_env: str = "development"
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    frontend_origin: str = "http://localhost:3000"

    database_url: str | None = None
    auth_secret: str | None = None
    token_encryption_key: str | None = None
    auth_token_ttl_seconds: int = 60 * 60 * 24
    session_cookie_name: str = "ring_session"

    gemini_api_key: str | None = None
    usage_owner_id: str | None = None
    daily_token_warning: int | None = Field(default=None, gt=0)
    groq_api_key: str | None = None
    drive_sources_enabled: bool = True
    drive_min_similarity: float = Field(default=0.50, ge=0, le=1)

    google_client_id: str | None = None
    google_client_secret: str | None = None
    google_login_redirect_uri: str = "http://localhost:3000/auth/callback"
    google_redirect_uri: str = "http://localhost:3000/connect/google"

    fast_llm_model: str = "openai/gpt-oss-20b"
    reasoning_llm_model: str = "openai/gpt-oss-120b"

    brevo_sender: str | None = None
    brevo_api_key: str | None = None


settings = Settings()
