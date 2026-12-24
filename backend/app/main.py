from datetime import datetime
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.api.router import api_router, public_router
from app.core.config import settings

app = FastAPI(title="Ring API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin.rstrip("/")],
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)

@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})

app.include_router(public_router)
app.include_router(api_router)

@app.get("/")
def root():
    return {"status": "ok"}


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "awake", "time": datetime.now().isoformat()}

