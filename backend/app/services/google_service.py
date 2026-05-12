from __future__ import annotations

import uuid
from datetime import datetime, timezone
import json
import logging
import os
from typing import Any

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
    "https://www.googleapis.com/auth/drive.readonly",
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

    def get_auth_url(self) -> str:
        flow = Flow.from_client_config(
            client_config=self._get_flow_config(),
            scopes=SCOPES,
        )
        flow.redirect_uri = settings.google_redirect_uri
        auth_url, _ = flow.authorization_url(
            access_type="offline",
            include_granted_scopes="true",
            prompt="consent",
            state=str(self.user_id),
        )
        return auth_url

    def handle_callback(self, code: str):
        try:
            flow = Flow.from_client_config(
                client_config=self._get_flow_config(),
                scopes=SCOPES,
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

            token_data = {
                "access_token": credentials.token,
                "refresh_token": credentials.refresh_token,
                "token_uri": credentials.token_uri or "https://oauth2.googleapis.com/token",
                "client_id": credentials.client_id or settings.google_client_id,
                "client_secret": credentials.client_secret or settings.google_client_secret,
                "scopes": credentials.scopes or SCOPES,
                "expiry": expiry.isoformat(),
                "enabled_calendar": 1,
                "enabled_mail": 1,
                "enabled_drive": 1
            }

            from app.services.supabase_service import SupabaseService
            SupabaseService.sync_google_token(str(self.user_id), token_data)
            logger.info(f"Successfully saved Google tokens for user {self.user_id} via Supabase SDK")
            
        except Exception as e:
            logger.error(f"Failed to handle Google callback: {str(e)}", exc_info=True)
            raise e

    def get_credentials(self) -> Credentials | None:
        if self._credentials:
            return self._credentials

        try:
            from app.services.supabase_service import SupabaseService
            token_data = SupabaseService.get_google_token(str(self.user_id))
        except Exception as se:
            logger.error(f"Supabase SDK fetch failed: {se}")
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
            token_uri=token_data.get("token_uri"),
            client_id=token_data.get("client_id"),
            client_secret=token_data.get("client_secret"),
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
                    "expiry": new_expiry.isoformat()
                }
                
                from app.services.supabase_service import SupabaseService
                SupabaseService.sync_google_token(str(self.user_id), update_data)
            except Exception as e:
                logger.error(f"Failed to refresh Google token: {e}")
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
            
        events_result = cal.events().list(
            calendarId='primary', 
            timeMin=time_min,
            timeMax=time_max,
            singleEvents=True,
            orderBy='startTime'
        ).execute()
        return {"events": events_result.get('items', [])}

    def get_calendar_service(self):
        creds = self.get_credentials()
        if not creds: return None
        return build("calendar", "v3", credentials=creds, cache_discovery=False)

    def get_drive_service(self):
        creds = self.get_credentials()
        if not creds: return None
        return build("drive", "v3", credentials=creds, cache_discovery=False)

    def get_gmail_service(self):
        creds = self.get_credentials()
        if not creds: return None
        return build("gmail", "v1", credentials=creds, cache_discovery=False)

    def get_status(self) -> dict:
        try:
            from app.services.supabase_service import SupabaseService
            token = SupabaseService.get_google_token(str(self.user_id))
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
        try:
            from app.services.supabase_service import SupabaseService
            SupabaseService.sync_google_token(str(self.user_id), settings_update)
        except Exception as e:
            logger.error(f"Update settings failed: {e}")
