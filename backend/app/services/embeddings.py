import httpx
from app.core.config import settings


def embed_text(text: str) -> list[float]:
    if not settings.gemini_api_key:
        raise RuntimeError("Configure GEMINI_API_KEY to use semantic memory")
    result = httpx.post(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent",
        headers={"x-goog-api-key": settings.gemini_api_key},
        json={"content": {"parts": [{"text": text}]}, "outputDimensionality": 768},
        timeout=15,
    )
    result.raise_for_status()
    return result.json()["embedding"]["values"]
