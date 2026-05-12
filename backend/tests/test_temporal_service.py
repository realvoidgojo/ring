import pytest
from datetime import datetime, timedelta, timezone
from app.services.temporal_service import TemporalMetadata

def test_temporal_metadata_initialization():
    now = datetime.now(timezone.utc)
    meta = TemporalMetadata(created_at=now)
    assert meta.created_at == now
    assert meta.last_referenced_at == now
    assert meta.last_updated_at == now
    assert meta.decay_rate == 0.02
    assert not meta.pinned
    assert meta.node_type == "TOPIC"

def test_parse_date_string():
    now_str = "2026-04-24T10:00:00Z"
    meta = TemporalMetadata(created_at=now_str)
    assert meta.created_at.year == 2026
    assert meta.created_at.month == 4
    assert meta.created_at.day == 24
    assert meta.created_at.hour == 10
    assert meta.created_at.tzinfo == timezone.utc

def test_compute_recency_score_fresh():
    now = datetime.now(timezone.utc)
    meta = TemporalMetadata(created_at=now)
    score = meta.compute_recency_score(now)
    assert score == 1.0
    assert meta.classify_freshness(now) == "fresh"

def test_compute_recency_score_decay():
    now = datetime.now(timezone.utc)
    past = now - timedelta(days=50) # 50 days * 0.02 = 1.0, math.exp(-1.0) ~ 0.367
    meta = TemporalMetadata(created_at=past)
    score = meta.compute_recency_score(now)
    assert 0.36 < score < 0.37
    assert meta.classify_freshness(now) == "stale" # < 0.5 and >= 0.2

def test_compute_recency_score_old():
    now = datetime.now(timezone.utc)
    past = now - timedelta(days=100) # 100 days * 0.02 = 2.0, math.exp(-2.0) ~ 0.135
    meta = TemporalMetadata(created_at=past)
    score = meta.compute_recency_score(now)
    assert score < 0.2
    assert meta.classify_freshness(now) == "old" # < 0.2

def test_pinned_memory_never_decays():
    now = datetime.now(timezone.utc)
    past = now - timedelta(days=1000)
    meta = TemporalMetadata(created_at=past, pinned=True)
    score = meta.compute_recency_score(now)
    assert score == 1.0
    assert meta.classify_freshness(now) == "fresh"

def test_to_dict():
    now = datetime.now(timezone.utc)
    meta = TemporalMetadata(created_at=now, node_type="PERSON", pinned=True)
    data = meta.to_dict()
    assert data["pinned"] is True
    assert data["node_type"] == "PERSON"
    assert data["recency_score"] == 1.0
    assert data["temporal_context"] == "fresh"
