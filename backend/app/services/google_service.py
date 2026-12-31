from __future__ import annotations

import uuid
from datetime import datetime, timezone
import logging
import os

# Allow scope changes (e.g. Google adding openid/profile automatically)
os.environ["OAUTHLIB_RELAX_TOKEN_SCOPE"] = "1"

from google.auth.transport.requests import Request
from google_auth_httplib2 import AuthorizedHttp
import httplib2

from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build
from app.core.config import settings

logger = logging.getLogger(__name__)
GOOGLE_API_TIMEOUT_SECONDS = 20
GOOGLE_REFRESH_TIMEOUT_SECONDS = 15


class _TimeoutRequest(Request):
    def __call__(self, url, method="GET", body=None, headers=None, timeout=None, **kwargs):
        return super().__call__(
            url,
            method=method,
            body=body,
            headers=headers,
            timeout=GOOGLE_REFRESH_TIMEOUT_SECONDS if timeout is None else timeout,
            **kwargs,
        )

TASKS_SCOPE = "https://www.googleapis.com/auth/tasks"

SCOPES = [
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
    "https://www.googleapis.com/auth/calendar",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/gmail.modify",
    TASKS_SCOPE,
]


class GoogleService:
    def __init__(self, user_id: uuid.UUID):
        self.user_id = user_id
        self._credentials = None

    def _get_flow_config(self):
        return {
            "web": {
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                "token_uri": "https://oauth2.googleapis.com/token",
            }
        }

    def get_auth_url(self, state, verifier) -> str:
        flow = Flow.from_client_config(
            client_config=self._get_flow_config(),
            scopes=SCOPES,
            code_verifier=verifier,
            autogenerate_code_verifier=False,
        )
        flow.redirect_uri = settings.google_redirect_uri
        auth_url, _ = flow.authorization_url(
            access_type="offline",
            include_granted_scopes="true",
            prompt="consent",
            state=state,
        )
        return auth_url

    def handle_callback(self, code: str, verifier: str):
        try:
            flow = Flow.from_client_config(
                client_config=self._get_flow_config(),
                scopes=SCOPES,
                code_verifier=verifier,
                autogenerate_code_verifier=False,
            )
            flow.redirect_uri = settings.google_redirect_uri
            flow.fetch_token(code=code)
            credentials = flow.credentials

            expiry = credentials.expiry
            if expiry:
                if expiry.tzinfo is None:
                    expiry = expiry.replace(tzinfo=timezone.utc)
                else:
                    expiry = expiry.astimezone(timezone.utc)
            else:
                from datetime import timedelta

                expiry = datetime.now(timezone.utc) + timedelta(hours=1)

            granted = credentials.granted_scopes or credentials.scopes or []
            token_data = {
                "access_token": credentials.token,
                "refresh_token": credentials.refresh_token,
                "scopes": list(granted),
                "expiry": expiry.isoformat(),
                "enabled_calendar": SCOPES[3] in granted or SCOPES[4] in granted,
                "enabled_mail": SCOPES[6] in granted,
                "enabled_drive": SCOPES[5] in granted,
                "enabled_tasks": TASKS_SCOPE in granted,
            }

            from app.services.db import DatabaseService as DB

            DB.sync_google_token(str(self.user_id), token_data)
            logger.info(
                f"Successfully saved Google tokens for user {self.user_id}"
            )

        except Exception as e:
            logger.warning("Google authorization failed")
            raise e

    def get_credentials(self) -> Credentials | None:
        if self._credentials:
            return self._credentials

        try:
            from app.services.db import DatabaseService as DB

            token_data = DB.get_google_token(str(self.user_id))
        except Exception as se:
            logger.error("Database token fetch failed (%s)", type(se).__name__)
            return None

        if not token_data:
            return None

        expiry = token_data.get("expiry")
        if isinstance(expiry, str):
            from dateutil import parser

            expiry = parser.isoparse(expiry)

        # Ensure expiry is naive for google-auth comparison
        if expiry and expiry.tzinfo is not None:
            expiry = expiry.replace(tzinfo=None)

        credentials = Credentials(
            token=token_data.get("access_token"),
            refresh_token=token_data.get("refresh_token"),
            token_uri="https://oauth2.googleapis.com/token",
            client_id=settings.google_client_id,
            client_secret=settings.google_client_secret,
            scopes=token_data.get("scopes"),
            expiry=expiry,
        )

        if credentials.expired and credentials.refresh_token:
            try:
                credentials.refresh(_TimeoutRequest())
                new_expiry = credentials.expiry
                if new_expiry.tzinfo is None:
                    new_expiry = new_expiry.replace(tzinfo=timezone.utc)

                update_data = {
                    "access_token": credentials.token,
                    "expiry": new_expiry.isoformat(),
                }

                from app.services.db import DatabaseService as DB

                DB.sync_google_token(str(self.user_id), update_data)
            except Exception:
                logger.warning("Google authorization expired")
                return None

        self._credentials = credentials
        return credentials

    @staticmethod
    async def list_calendar_events(user_id: str, time_min: str, time_max: str):
        """
        Static method to list calendar events for a specific user ID.
        Used by background workers.
        """
        service = GoogleService(uuid.UUID(user_id))
        cal = service.get_calendar_service()
        if not cal:
            return {"events": []}

        events_result = (
            cal.events()
            .list(
                calendarId="primary",
                timeMin=time_min,
                timeMax=time_max,
                singleEvents=True,
                orderBy="startTime",
            )
            .execute()
        )
        return {"events": events_result.get("items", [])}

    def _build_service(self, service_name: str, version: str, setting_key: str):
        if not self.get_status().get(setting_key):
            return None
        creds = self.get_credentials()
        if not creds:
            return None
        authed_http = AuthorizedHttp(creds, http=httplib2.Http(timeout=GOOGLE_API_TIMEOUT_SECONDS))
        return build(service_name, version, http=authed_http, cache_discovery=False)

    def get_calendar_service(self):
        return self._build_service("calendar", "v3", "enabled_calendar")

    def get_drive_service(self):
        return self._build_service("drive", "v3", "enabled_drive")

    def get_gmail_service(self):
        return self._build_service("gmail", "v1", "enabled_mail")

    def get_tasks_service(self):
        return self._build_service("tasks", "v1", "enabled_tasks")

    def get_status(self) -> dict:
        try:
            from app.services.db import DatabaseService as DB

            token = DB.get_google_token(str(self.user_id))
            if not token:
                return {"connected": False}
            scopes = set(token.get("scopes") or [])
            return {
                "connected": True,
                "enabled_calendar": bool(token.get("enabled_calendar", True)),
                "enabled_drive": bool(token.get("enabled_drive", True)),
                "enabled_mail": bool(token.get("enabled_mail", True)),
                "enabled_tasks": bool(token.get("enabled_tasks", False)),
                "tasks_scope_granted": TASKS_SCOPE in scopes,
                "tasks_last_synced_at": token.get("tasks_last_synced_at"),
                "tasks_last_sync_error": token.get("tasks_last_sync_error"),
                "tasks_selected_list_ids": list(token.get("tasks_selected_list_ids") or []),
                "tasks_default_list_id": token.get("tasks_default_list_id"),
            }
        except Exception as e:
            logger.error("Status check failed (%s)", type(e).__name__)
            return {"connected": False}

    def update_settings(self, settings_update: dict):
        from app.services.db import DatabaseService as DB
        from fastapi import HTTPException

        keys = {"enabled_drive", "enabled_mail", "enabled_calendar", "enabled_tasks"}
        if (
            not settings_update
            or not settings_update.keys() <= keys
            or any(type(value) is not bool for value in settings_update.values())
        ):
            raise HTTPException(422, "Invalid settings")
        token = DB.get_google_token(str(self.user_id))
        if not token:
            raise HTTPException(409, "Connect Google first")
        scopes = set(token.get("scopes") or [])
        grants = {
            "enabled_calendar": {SCOPES[3], SCOPES[4]},
            "enabled_mail": {SCOPES[6]},
            "enabled_drive": {SCOPES[5]},
            "enabled_tasks": {TASKS_SCOPE},
        }
        if any(
            value and not scopes.intersection(grants[key])
            for key, value in settings_update.items()
        ):
            raise HTTPException(409, "Reconnect Google and grant the requested scope")
        DB.update(
            "google_tokens", str(self.user_id), settings_update, "user_id"
        )
