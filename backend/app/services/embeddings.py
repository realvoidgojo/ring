import httpx
from app.services.usage import record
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
    record("embedding", "gemini-embedding-001", status=result.status_code)
    result.raise_for_status()
    return result.json()["embedding"]["values"]


def passage_vectors(texts):
    if not settings.gemini_api_key:
        return []
    model = "models/gemini-embedding-001"
    try:
        response = httpx.post(
            f"https://generativelanguage.googleapis.com/v1beta/{model}:batchEmbedContents",
            headers={"x-goog-api-key": settings.gemini_api_key},
            json={"requests": [{"model": model, "content": {"parts": [{"text": t}]},
                                "outputDimensionality": 768} for t in texts]},
            timeout=5,
        )
        record("embedding", "gemini-embedding-001", status=response.status_code)
        response.raise_for_status()
        return [entry["values"] for entry in response.json()["embeddings"]]
    except (httpx.HTTPError, KeyError, ValueError):
        return []
