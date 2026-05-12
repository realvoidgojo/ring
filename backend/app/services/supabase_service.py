from __future__ import annotations

from typing import Any
from supabase import create_client, Client, ClientOptions
from app.core.config import settings
import httpx
from httpx import RemoteProtocolError
import sys
import time

class SupabaseService:
    _client: Client | None = None

    @classmethod
    def get_client(cls) -> Client:
        if cls._client is None:
            if not settings.supabase_url or not settings.supabase_key:
                raise ValueError("SUPABASE_URL and SUPABASE_KEY must be set to use SupabaseService")
            
            # Disable HTTP/2 on Windows to avoid WinError 10035
            # but keep it enabled for production (Linux/Render)
            is_windows = sys.platform == "win32"
            
            cls._client = create_client(
                settings.supabase_url, 
                settings.supabase_key,
                options=ClientOptions(
                    postgrest_client_timeout=10,
                    storage_client_timeout=10
                )
            )
            
            if is_windows:
                # Override the underlying httpx client session to disable http2 on Windows
                # We must preserve the base_url and headers from the original session
                original_session = cls._client.postgrest.session
                cls._client.postgrest.session = httpx.Client(
                    base_url=original_session.base_url,
                    headers=original_session.headers,
                    http2=False
                )
        return cls._client

    @classmethod
    def _execute_with_retry(cls, query_or_table, retries: int = 3):
        """Helper to execute Supabase queries with retries for connection issues."""
        for attempt in range(retries):
            try:
                return query_or_table.execute()
            except RemoteProtocolError as e:
                if attempt == retries - 1:
                    raise e
                time.sleep(0.5)
            except Exception as e:
                # Catch other potential connection errors from httpx
                if "ConnectionTerminated" in str(e) or "error_code:9" in str(e):
                    if attempt == retries - 1:
                        raise e
                    time.sleep(0.5)
                else:
                    raise e

    @classmethod
    def upsert(cls, table: str, data: dict):
        client = cls.get_client()
        return cls._execute_with_retry(client.table(table).upsert(data))

    @classmethod
    def update(cls, table: str, id_val: Any, data: dict, id_col: str = "id"):
        client = cls.get_client()
        return cls._execute_with_retry(client.table(table).update(data).eq(id_col, id_val))

    @classmethod
    def select(cls, table: str, filters: dict = None, order_by: str = "created_at", descending: bool = True):
        client = cls.get_client()
        query = client.table(table).select("*")
        if filters:
            for key, value in filters.items():
                query = query.eq(key, value)
        
        if order_by:
            query = query.order(order_by, desc=descending)
            
        return cls._execute_with_retry(query)

    @classmethod
    def get_by_id(cls, table: str, id_val: Any, id_col: str = "id"):
        client = cls.get_client()
        res = cls._execute_with_retry(client.table(table).select("*").eq(id_col, id_val))
        return res.data[0] if res.data else None

    @classmethod
    def delete(cls, table: str, id_val: Any, id_col: str = "id"):
        client = cls.get_client()
        return cls._execute_with_retry(client.table(table).delete().eq(id_col, id_val))

    @classmethod
    def sync_google_token(cls, user_id: str, data: dict):
        return cls.upsert("google_tokens", {"user_id": user_id, **data})

    @classmethod
    def get_google_token(cls, user_id: str):
        return cls.get_by_id("google_tokens", user_id, "user_id")

    @classmethod
    def sync_notion_token(cls, user_id: str, data: dict):
        return cls.upsert("notion_tokens", {"user_id": user_id, **data})

    @classmethod
    def get_notion_token(cls, user_id: str):
        return cls.get_by_id("notion_tokens", user_id, "user_id")

    @classmethod
    def delete_notion_token(cls, user_id: str):
        return cls.delete("notion_tokens", user_id, "user_id")
