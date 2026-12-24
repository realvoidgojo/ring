from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=Path(__file__).resolve().parents[2] / ".env", extra="ignore")

    app_env: str = "development"
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    frontend_origin: str = "http://localhost:3000"

    database_url: str | None = None
    auth_secret: str | None = None
    auth_token_ttl_seconds: int = 60 * 60 * 24 * 7

    gemini_api_key: str | None = None
    groq_api_key: str | None = None
    notion_client_id: str | None = None
    notion_client_secret: str | None = None
    notion_redirect_uri: str = "http://localhost:3000/connect/notion"

    google_client_id: str | None = None
    google_client_secret: str | None = None
    google_login_redirect_uri: str = "http://localhost:3000/auth/callback"
    google_redirect_uri: str = "http://localhost:3000/connect/google"

    fast_llm_model: str = "llama-3.1-8b-instant"
    reasoning_llm_model: str = "llama-3.3-70b-versatile"

    brevo_sender: str | None = None
    brevo_api_key: str | None = None


settings = Settings()
