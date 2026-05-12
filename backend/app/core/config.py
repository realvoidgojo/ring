from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=Path(__file__).resolve().parents[2] / ".env", extra="ignore")

    app_env: str = "development"
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    frontend_origin: str = "http://localhost:3000"

    database_url: str = "postgresql+psycopg://postgres:tarundevx%4069@db.nmgzkxoptwmeuznzzvqk.supabase.co:5432/postgres"
    redis_url: str = "redis://localhost:6379/0"

    qdrant_url: str = "http://localhost:6333"
    qdrant_api_key: str | None = None
    qdrant_conversations_collection: str = "ring_conversations"
    qdrant_user_profiles_collection: str = "ring_user_profiles"

    gemini_api_key: str | None = None
    anthropic_api_key: str | None = None
    groq_api_key: str | None = None
    notion_api_key: str | None = None
    notion_client_id: str | None = None
    notion_client_secret: str | None = None
    notion_redirect_uri: str = "http://localhost:8000/api/auth/notion/callback"
    supabase_jwt_secret: str | None = None
    supabase_url: str | None = None
    supabase_key: str | None = None
    vapi_assistant_id: str | None = None

    google_client_id: str | None = None
    google_client_secret: str | None = None
    google_redirect_uri: str = "http://localhost:8000/api/auth/google/callback"
    
    fast_llm_model: str = "llama-3.1-8b-instant"
    reasoning_llm_model: str = "llama-3.3-70b-versatile"

    brevo_api_key: str | None = None


settings = Settings()
if settings.supabase_jwt_secret:
    settings.supabase_jwt_secret = settings.supabase_jwt_secret.strip()


# Force reload
