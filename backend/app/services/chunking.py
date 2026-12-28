import math
import re


def topic_break(text):
    """Prefer a change of subject late in the passage, with bounded embedding cost."""
    from app.services.embeddings import passage_vectors
    starts = [m.end() for m in re.finditer(r"\n\s*\n|(?<=[.!?])\s+", text)
              if .58 * len(text) < m.end() < .94 * len(text)]
    if len(starts) < 2:
        return None
    candidates = starts[::max(1, len(starts)//4)][:4]
    samples = [fragment for i in candidates for fragment in (text[max(0,i-240):i], text[i:i+240])]
    vectors = passage_vectors(samples)
    if len(vectors) != len(samples):
        return None

    def cosine(i):
        a, b = vectors[2*i:2*i+2]
        return sum(x*y for x, y in zip(a,b)) / (math.hypot(*a)*math.hypot(*b) or 1)

    return candidates[min(range(len(candidates)), key=cosine)]


def recursive_boundary(text, separators=("\n\n", "\n", ". ", " ")):
    if not separators:
        return len(text)
    i = text.rfind(separators[0], len(text)//2)
    return i + len(separators[0]) if i >= 0 else recursive_boundary(text, separators[1:])


def chunk_transcript(transcript: str, max_chars: int = 900) -> list[str]:
    """Preserve exact source spans, including in long single-turn messages."""
    if max_chars < 1:
        raise ValueError("max_chars must be positive")
    chunks = []
    start = 0
    while start < len(transcript):
        end = start + max_chars
        if end < len(transcript):
            window = transcript[start:end]
            semantic = topic_break(window) if len(chunks) % 5 == 4 else None
            end = start + (semantic or recursive_boundary(window))
        chunk = transcript[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(transcript):
            break
        start = end - min(100, max_chars // 8)
    return chunks
