from __future__ import annotations

import uuid
from datetime import datetime, timezone
import logging
import os

# Allow scope changes (e.g. Google adding openid/profile automatically)
os.environ["OAUTHLIB_RELAX_TOKEN_SCOPE"] = "1"

from google.auth.transport.requests import Request

from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build
from app.core.config import settings

logger = logging.getLogger(__name__)

SCOPES = [
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
    "https://www.googleapis.com/auth/calendar",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/gmail.modify",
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
            logger.error(f"Database token fetch failed: {se}")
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
                credentials.refresh(Request())
                new_expiry = credentials.expiry
                if new_expiry.tzinfo is None:
                    new_expiry = new_expiry.replace(tzinfo=timezone.utc)

                update_data = {
                    "access_token": credentials.token,
                    "expiry": new_expiry.isoformat(),
                }

                from app.services.db import DatabaseService as DB

                DB.update(
                    "google_tokens", str(self.user_id), update_data, "user_id"
                )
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

    def get_calendar_service(self):
        if not self.get_status().get("enabled_calendar"):
            return None
        creds = self.get_credentials()
        if not creds:
            return None
        return build("calendar", "v3", credentials=creds, cache_discovery=False)

    def get_drive_service(self):
        if not self.get_status().get("enabled_drive"):
            return None
        creds = self.get_credentials()
        if not creds:
            return None
        return build("drive", "v3", credentials=creds, cache_discovery=False)

    def get_gmail_service(self):
        if not self.get_status().get("enabled_mail"):
            return None
        creds = self.get_credentials()
        if not creds:
            return None
        return build("gmail", "v1", credentials=creds, cache_discovery=False)

    def get_status(self) -> dict:
        try:
            from app.services.db import DatabaseService as DB

            token = DB.get_google_token(str(self.user_id))
            if not token:
                return {"connected": False}
            return {
                "connected": True,
                "enabled_calendar": bool(token.get("enabled_calendar", True)),
                "enabled_drive": bool(token.get("enabled_drive", True)),
                "enabled_mail": bool(token.get("enabled_mail", True)),
            }
        except Exception as e:
            logger.error(f"Status check failed: {e}")
            return {"connected": False}

    def update_settings(self, settings_update: dict):
        from app.services.db import DatabaseService as DB
        from fastapi import HTTPException

        keys = {"enabled_drive", "enabled_mail", "enabled_calendar"}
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
        }
        if any(
            value and not scopes.intersection(grants[key])
            for key, value in settings_update.items()
        ):
            raise HTTPException(409, "Reconnect Google and grant the requested scope")
        DB.update(
            "google_tokens", str(self.user_id), settings_update, "user_id"
        )
