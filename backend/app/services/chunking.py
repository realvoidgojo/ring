def chunk_transcript(transcript: str, max_chars: int = 900) -> list[str]:
    """Preserve exact source spans, including in long single-turn messages."""
    if max_chars < 1:
        raise ValueError("max_chars must be positive")
    chunks = []
    start = 0
    while start < len(transcript):
        end = start + max_chars
        if end < len(transcript):
            for separator in ("\n\n", "\n", ". ", " "):
                boundary = transcript.rfind(separator, start + max_chars // 2, end)
                if boundary >= 0:
                    end = boundary + len(separator)
                    break
        chunk = transcript[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(transcript):
            break
        start = end - min(100, max_chars // 8)
    return chunks
