from __future__ import annotations

import asyncio
from collections import defaultdict
from typing import Any

from fastapi import WebSocket


class NotificationManager:
    def __init__(self) -> None:
        self.connections: dict[str, set[WebSocket]] = defaultdict(set)
        self._lock: asyncio.Lock | None = None

    async def _get_lock(self) -> asyncio.Lock:
        if self._lock is None:
            self._lock = asyncio.Lock()
        return self._lock

    async def connect(self, user_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        lock = await self._get_lock()
        async with lock:
            self.connections[user_id].add(websocket)

    async def disconnect(self, user_id: str, websocket: WebSocket) -> None:
        lock = await self._get_lock()
        async with lock:
            if user_id in self.connections:
                self.connections[user_id].discard(websocket)
                if not self.connections[user_id]:
                    del self.connections[user_id]

    async def send(self, user_id: str, payload: dict[str, Any]) -> None:
        lock = await self._get_lock()
        async with lock:
            sockets = list(self.connections.get(user_id, set()))
            for ws in sockets:
                await ws.send_json(payload)


notification_manager = NotificationManager()

