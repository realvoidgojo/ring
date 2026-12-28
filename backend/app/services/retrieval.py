"""BM25 and reciprocal rank fusion over authorized candidate passages."""
import math
import re
from collections import Counter

# Identifiers keep punctuation. Only expand an acronym in a matching work context.
VOCAB = {
    "developer": {"pr": "pull request", "ci": "continuous integration", "api": "endpoint",
                  "bug": "defect error", "deploy": "deployment release", "db": "database",
                  "repo": "repository", "sdk": "library"},
    "business": {"kpi": "metric performance", "arr": "annual recurring revenue",
                 "roi": "return investment", "okr": "objectives results", "forecast": "projection"},
    "hr": {"pto": "leave vacation", "hiring": "recruitment", "onboarding": "orientation",
           "benefits": "insurance compensation", "payroll": "salary", "employee": "staff"},
}
STOP = set("a an the in to what is for my of on this that i you our it are me did from previous chat please show find".split())


def words(text):
    return [w for w in re.findall(r"[\w]+(?:[./+#-][\w]+)*", text.casefold()) if w not in STOP]


def terms(query):
    tokens = list(dict.fromkeys(words(query)))[:32]
    role = max(VOCAB, key=lambda r: sum(t in VOCAB[r] for t in tokens))
    weights = {t: 1.0 for t in tokens}
    for token in tokens:
        for word in VOCAB[role].get(token, "").split():
            weights.setdefault(word, .45)
    return weights


def bm25(query, passages):
    docs = [Counter(words(p)) for p in passages]
    freq = Counter(term for doc in docs for term in doc)
    n = len(docs)
    lengths = [sum(doc.values()) for doc in docs]
    avg = sum(lengths) / max(n, 1) or 1
    weights = terms(query)
    return [
        sum(weight * math.log(1 + (n - freq[t] + .5) / (freq[t] + .5))
            * doc[t] * 2.2 / (doc[t] + 1.2 * (.25 + .75 * length / avg))
            for t, weight in weights.items() if doc[t])
        for doc, length in zip(docs, lengths)
    ]


def hybrid(query, rows, passages, threshold, limit):
    """Keep precise lookups small, expand comparisons, reject weak tails."""
    if not rows or limit < 1:
        return []
    lexical = bm25(query, passages)
    similarities = [float(r.get("similarity", r.get("score", 0)) or 0) for r in rows]
    best = max(similarities)
    ranking = Counter()
    for scores, floor in [(lexical, max(.0001, max(lexical)*.18)),
                          (similarities, max(threshold, best-.15))]:
        for rank, idx in enumerate(sorted(range(len(rows)), key=scores.__getitem__, reverse=True), 1):
            if scores[idx] >= floor:
                ranking[idx] += 1 / (20 + rank)
    broad = re.search(r"\b(compare|differences|across|summary|summarize|trends|all)\b", query, re.I)
    exact = re.search(r"\b[\w.-]*\d[\w.-]*\b|\".+\"", query)
    cap = min(limit, 12 if broad else 3 if (exact and len(words(query)) <= 4) else 6)
    selected, seen = [], set()
    for i in sorted(ranking, key=lambda i: (-ranking[i], -lexical[i], -similarities[i])):
        key = " ".join(passages[i].casefold().split())
        if not key or key in seen:
            continue
        seen.add(key)
        selected.append(dict(rows[i], score=max(similarities[i], 0) + min(.5, lexical[i] / 5)))
        if len(selected) == cap:
            break
    return selected
