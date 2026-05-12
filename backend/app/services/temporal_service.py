import math
import logging
from datetime import datetime, timezone
from typing import Literal, Optional, Union

logger = logging.getLogger(__name__)

class TemporalMetadata:
    def __init__(
        self,
        created_at: Union[datetime, str],
        last_referenced_at: Optional[Union[datetime, str]] = None,
        last_updated_at: Optional[Union[datetime, str]] = None,
        decay_rate: float = 0.02,
        pinned: bool = False,
        node_type: str = "TOPIC"
    ):
        self.created_at = self._parse_date(created_at)
        self.last_referenced_at = self._parse_date(last_referenced_at) if last_referenced_at else self.created_at
        self.last_updated_at = self._parse_date(last_updated_at) if last_updated_at else self.created_at
        self.decay_rate = decay_rate
        self.pinned = pinned
        self.node_type = node_type

    def _parse_date(self, dt: Union[datetime, str]) -> datetime:
        if isinstance(dt, datetime):
            if dt.tzinfo is None:
                return dt.replace(tzinfo=timezone.utc)
            return dt
        try:
            clean_ts = dt.replace("Z", "+00:00")
            parsed = datetime.fromisoformat(clean_ts)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            return parsed
        except Exception as e:
            logger.warning(f"Failed to parse date string '{dt}': {e}. Using current time.")
            return datetime.now(timezone.utc)

    def compute_recency_score(self, current_time: Optional[datetime] = None) -> float:
        """
        Computes a recency score from 0.0 to 1.0 using exponential decay.
        """
        if self.pinned:
            return 1.0
            
        current_time = current_time or datetime.now(timezone.utc)
        
        # Calculate days since last referenced
        delta = current_time - self.last_referenced_at
        days_since_ref = max(0.0, delta.total_seconds() / 86400.0)
        
        score = math.exp(-self.decay_rate * days_since_ref)
        
        return max(0.0, min(1.0, score))

    def classify_freshness(self, current_time: Optional[datetime] = None) -> Literal['fresh', 'recent', 'stale', 'old']:
        score = self.compute_recency_score(current_time)
        if self.pinned:
            return 'fresh'
            
        if score >= 0.8:
            return 'fresh'
        elif score >= 0.5:
            return 'recent'
        elif score >= 0.2:
            return 'stale'
        else:
            return 'old'

    def to_dict(self) -> dict:
        return {
            "created_at": self.created_at.isoformat(),
            "last_referenced_at": self.last_referenced_at.isoformat(),
            "last_updated_at": self.last_updated_at.isoformat(),
            "decay_rate": self.decay_rate,
            "pinned": self.pinned,
            "node_type": self.node_type,
            "temporal_context": self.classify_freshness(),
            "recency_score": self.compute_recency_score()
        }
