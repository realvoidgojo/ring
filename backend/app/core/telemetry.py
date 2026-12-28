from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
import json
import logging
from threading import Lock
import time
import uuid

from fastapi import Request
from starlette.middleware.base import BaseHTTPMiddleware

_metrics_lock = Lock()
_request_counts: Counter[str] = Counter()
_error_counts: Counter[str] = Counter()
_started_at = datetime.now(timezone.utc).isoformat()


class JsonLogFormatter(logging.Formatter):
    """Structured JSON logs compatible with Cloud Run / Cloud Logging."""

    _SEVERITY = {
        logging.DEBUG: "DEBUG",
        logging.INFO: "INFO",
        logging.WARNING: "WARNING",
        logging.ERROR: "ERROR",
        logging.CRITICAL: "CRITICAL",
    }

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "severity": self._SEVERITY.get(record.levelno, "INFO"),
            "logger": record.name,
            "message": record.getMessage(),
        }
        for key in (
            "request_id",
            "method",
            "path",
            "status_code",
            "duration_ms",
            "error_type",
            "chunks_count",
            "reused_embeddings",
            "passages_count",
            "invalid_citations_dropped",
            "ttft_ms",
        ):
            val = getattr(record, key, None)
            if val is not None:
                payload[key] = val
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False)


def configure_logging() -> None:
    root = logging.getLogger()
    handler = logging.StreamHandler()
    handler.setFormatter(JsonLogFormatter())
    root.handlers = [handler]
    root.setLevel(logging.INFO)


def record_request_metric(method: str, path: str, status_code: int) -> None:
    route_key = f"{method} {path}"
    with _metrics_lock:
        _request_counts[route_key] += 1
        if status_code >= 500:
            _error_counts[route_key] += 1


def get_metrics_snapshot() -> dict[str, object]:
    with _metrics_lock:
        return {
            "started_at": _started_at,
            "requests_total": sum(_request_counts.values()),
            "errors_total": sum(_error_counts.values()),
            "errors_by_route": dict(_error_counts.most_common(20)),
        }


class RequestTelemetryMiddleware(BaseHTTPMiddleware):
    """Attach X-Request-ID, log HTTP latency, and track per-route error metrics."""

    async def dispatch(self, request: Request, call_next):
        req_id = (request.headers.get("x-request-id") or "").strip()[:64] or str(uuid.uuid4())
        request.state.request_id = req_id
        start = time.perf_counter()
        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
        except Exception:
            duration_ms = round((time.perf_counter() - start) * 1000, 2)
            record_request_metric(request.method, request.url.path, 500)
            logging.getLogger("ring.http").exception(
                "Unhandled request failure",
                extra={
                    "request_id": req_id,
                    "method": request.method,
                    "path": request.url.path,
                    "status_code": 500,
                    "duration_ms": duration_ms,
                },
            )
            raise
        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        record_request_metric(request.method, request.url.path, status_code)
        if request.url.path != "/health":
            level = logging.ERROR if status_code >= 500 else logging.INFO
            logging.getLogger("ring.http").log(
                level,
                f"{request.method} {request.url.path} -> {status_code}",
                extra={
                    "request_id": req_id,
                    "method": request.method,
                    "path": request.url.path,
                    "status_code": status_code,
                    "duration_ms": duration_ms,
                },
            )
        response.headers["X-Request-ID"] = req_id
        return response
