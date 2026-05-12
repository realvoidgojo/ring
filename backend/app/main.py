from __future__ import annotations

import asyncio
import contextlib
import json
from datetime import datetime


from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core.config import settings
from app.services.qdrant_service import ensure_collections
from app.services.notification_manager import notification_manager

app = FastAPI(title="Ring API", version="0.1.0")

# Clean up frontend origin for CORS (remove trailing slash)
frontend_origin = settings.frontend_origin.rstrip("/")
origins = [
    frontend_origin,
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "https://ring.windloom.tech",
    "https://ring-main.onrender.com",
    "https://ring-main-69v8.onrender.com",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)

from fastapi import Request
from fastapi.responses import JSONResponse
import logging

logger = logging.getLogger(__name__)

@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error(f"GLOBAL ERROR: {str(exc)}", exc_info=True)
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal Server Error", "error": str(exc)},
        headers={
            "Access-Control-Allow-Origin": "https://ring.windloom.tech",
            "Access-Control-Allow-Credentials": "true",
        }
    )

app.include_router(api_router)


@app.get("/")
def root() -> dict[str, str]:
    return {"status": "ok"}


@app.on_event("startup")
async def startup() -> None:
    logger.info("Startup sequence initiated...")
    try:
        ensure_collections()
        logger.info("Qdrant collections verified.")
    except Exception as e:
        logger.error(f"Error during startup collections verification: {e}")
        import traceback
        traceback.print_exc()

@app.on_event("shutdown")
async def shutdown() -> None:
    pass


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "awake", "time": datetime.now().isoformat()}

