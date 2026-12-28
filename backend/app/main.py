import asyncio
from contextlib import asynccontextmanager, suppress
from datetime import datetime
import logging
import uuid
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.api.router import api_router, public_router
from app.core.config import settings
from app.core.telemetry import (
    RequestTelemetryMiddleware,
    configure_logging,
    get_metrics_snapshot,
)

configure_logging()
logger = logging.getLogger("ring.api")


async def _expire_drive_uploads():
    from app.services.drive_sources import purge_expired

    while True:
        await asyncio.sleep(3600)
        try:
            await asyncio.to_thread(purge_expired)
        except Exception:
            logger.exception("Failed to expire unattached Drive sources")


@asynccontextmanager
async def lifespan(app: FastAPI):
    cleanup = asyncio.create_task(_expire_drive_uploads())
    try:
        yield
    finally:
        cleanup.cancel()
        with suppress(asyncio.CancelledError):
            await cleanup


app = FastAPI(title="Ring API", lifespan=lifespan)
app.add_middleware(RequestTelemetryMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin.rstrip("/")],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    req_id = getattr(request.state, "request_id", None) or str(uuid.uuid4())
    logger.exception(
        "Unhandled server exception",
        extra={
            "request_id": req_id,
            "method": request.method,
            "path": request.url.path,
            "error_type": type(exc).__name__,
        },
    )
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error", "request_id": req_id},
        headers={"X-Request-ID": req_id},
    )


app.include_router(public_router)
app.include_router(api_router)


@app.get("/")
def root():
    return {"status": "ok"}


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "awake", "time": datetime.now().isoformat()}


@app.get("/metrics")
def metrics() -> dict[str, object]:
    return get_metrics_snapshot()

