from __future__ import annotations

import logging
from unittest.mock import MagicMock, patch
from uuid import uuid4

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from app.core.config import settings
from app.core.crypto import _fernet_for, decrypt_token, encrypt_token
from app.main import app
from app.services.db import DatabaseService as DB

client = TestClient(app, raise_server_exceptions=False)


def test_google_tokens_encrypted_at_rest_and_rotation(monkeypatch):
    key1 = Fernet.generate_key().decode()
    key2 = Fernet.generate_key().decode()
    monkeypatch.setattr(settings, "token_encryption_key", key1)
    monkeypatch.setattr(settings, "auth_secret", "fallback-auth-secret-32-bytes-long")
    _fernet_for.cache_clear()

    stored_row: dict[str, object] = {}

    def fake_upsert(table, data):
        stored_row.clear()
        stored_row.update(data)
        return MagicMock(data=[stored_row])

    with (
        patch.object(DB, "upsert", side_effect=fake_upsert),
        patch.object(DB, "get_by_id", side_effect=lambda *_: dict(stored_row)),
    ):
        DB.sync_google_token(
            "u-1",
            {"access_token": "ya29.secret-access", "refresh_token": "1//secret-refresh"},
        )
        assert str(stored_row["access_token"]).startswith("enc:v1:")
        assert str(stored_row["refresh_token"]).startswith("enc:v1:")
        assert "ya29.secret-access" not in str(stored_row["access_token"])
        assert "1//secret-refresh" not in str(stored_row["refresh_token"])

        loaded = DB.get_google_token("u-1")
        assert loaded is not None
        assert loaded["access_token"] == "ya29.secret-access"
        assert loaded["refresh_token"] == "1//secret-refresh"

        # Key rotation: rotate primary key2 with fallback key1/auth_secret compatibility
        legacy_secret = "fallback-auth-secret-32-bytes-long"
        monkeypatch.setattr(settings, "token_encryption_key", None)
        monkeypatch.setattr(settings, "auth_secret", legacy_secret)
        _fernet_for.cache_clear()
        legacy_cipher = encrypt_token("ya29.old-token")
        assert legacy_cipher and legacy_cipher.startswith("enc:v1:")

        monkeypatch.setattr(settings, "token_encryption_key", key2)
        _fernet_for.cache_clear()
        assert decrypt_token(legacy_cipher) == "ya29.old-token"


def test_legacy_plaintext_token_still_reads_and_production_requires_key(monkeypatch):
    monkeypatch.setattr(settings, "token_encryption_key", None)
    monkeypatch.setattr(settings, "auth_secret", None)
    monkeypatch.setattr(settings, "app_env", "production")
    _fernet_for.cache_clear()

    assert decrypt_token("legacy-plain-token") == "legacy-plain-token"
    try:
        encrypt_token("secret-token")
        assert False, "Expected RuntimeError in production without encryption keys"
    except RuntimeError:
        pass


def test_httponly_cookie_session_flow_and_shorter_ttl(monkeypatch):
    from app.api.routes import auth as auth_routes

    assert settings.auth_token_ttl_seconds <= 86400
    secret = "test-cookie-secret-32-bytes-minimum!"
    monkeypatch.setattr(settings, "auth_secret", secret)
    monkeypatch.setattr(settings, "google_client_id", "cid")
    monkeypatch.setattr(settings, "google_client_secret", "csec")

    uid = str(uuid4())
    state_id = str(uuid4())
    fake_flow = MagicMock()
    fake_flow.credentials.id_token = "raw-id"

    with (
        patch.object(auth_routes, "consume", return_value={"verifier": "pkce-v"}),
        patch.object(auth_routes, "_login_flow", return_value=fake_flow),
        patch.object(
            auth_routes.google_id_token,
            "verify_oauth2_token",
            return_value={"sub": uid, "email": "ring@example.com", "email_verified": True, "name": "Ring"},
        ),
        patch.object(
            auth_routes.DB,
            "query",
            return_value=[{"id": uid, "email": "ring@example.com", "display_name": "Ring", "avatar_url": None, "onboarded": True}],
        ),
    ):
        cb = client.post(
            f"/api/auth/login/google/callback?state={state_id}",
            json={"code": "oauth-code"},
        )
        assert cb.status_code == 200
        set_cookie = cb.headers.get("set-cookie", "")
        assert "ring_session=" in set_cookie
        assert "HttpOnly" in set_cookie
        assert "SameSite=lax" in set_cookie.replace("SameSite=Lax", "SameSite=lax")

    # Cookie-only authentication works without an Authorization header
    with patch.object(
        auth_routes.DB,
        "get_by_id",
        return_value={"id": uid, "email": "ring@example.com", "display_name": "Ring", "avatar_url": None, "onboarded": True},
    ):
        sess = client.get("/api/auth/session")
        assert sess.status_code == 200
        assert sess.json()["user"]["email"] == "ring@example.com"

        refreshed = client.post("/api/auth/refresh")
        assert refreshed.status_code == 200
        assert "ring_session=" in refreshed.headers.get("set-cookie", "")

    logged_out = client.post("/api/auth/logout")
    assert logged_out.status_code == 200
    assert "ring_session=" in logged_out.headers.get("set-cookie", "")
    assert client.get("/api/auth/session").status_code == 401


def test_structured_logging_request_id_and_error_metrics(caplog, monkeypatch):
    def boom():
        raise RuntimeError("boom detail never leaked")

    route_path = "/_test/boom"
    app.add_api_route(route_path, boom, methods=["GET"], include_in_schema=False)
    try:
        with caplog.at_level(logging.ERROR):
            res = client.get(route_path)
        assert res.status_code == 500
        body = res.json()
        assert body["detail"] == "Internal server error"
        assert body["request_id"]
        assert res.headers.get("X-Request-ID") == body["request_id"]

        metrics_res = client.get("/metrics")
        assert metrics_res.status_code == 200
        metrics_data = metrics_res.json()
        assert metrics_data["errors_total"] >= 1
        assert metrics_data["errors_by_route"].get(f"GET {route_path}", 0) >= 1
    finally:
        app.router.routes = [r for r in app.router.routes if getattr(r, "path", None) != route_path]


def test_google_workspace_oauth_pkce_contract(monkeypatch):
    from app.api.deps import UserInfo, get_current_user
    from app.api.routes import google_auth

    uid = uuid4()
    key = Fernet.generate_key().decode()
    monkeypatch.setattr(settings, "token_encryption_key", key)
    monkeypatch.setattr(settings, "google_client_id", "cid")
    monkeypatch.setattr(settings, "google_client_secret", "csec")
    _fernet_for.cache_clear()

    app.dependency_overrides[get_current_user] = lambda: UserInfo(uid, "ring@example.com")
    saved_token_row: dict[str, object] = {}

    try:
        state_id = str(uuid4())
        with (
            patch.object(google_auth, "reserve", return_value=state_id),
            patch("app.services.google_service.Flow.from_client_config") as flow_cls,
        ):
            flow_cls.return_value.authorization_url.return_value = ("https://accounts.google.com/o/oauth2/v2/auth?state=1", "1")
            auth_res = client.get("/api/auth/google/authorize")
            assert auth_res.status_code == 200
            assert "accounts.google.com" in auth_res.json()["url"]

        with (
            patch.object(google_auth, "consume", return_value={"verifier": "pkce-verifier"}),
            patch("app.services.google_service.Flow.from_client_config") as flow_cls,
            patch.object(DB, "upsert", side_effect=lambda _t, d: saved_token_row.update(d) or MagicMock(data=[d])),
        ):
            creds = MagicMock(
                token="ya29.workspace-access",
                refresh_token="1//workspace-refresh",
                granted_scopes=["openid", "https://www.googleapis.com/auth/gmail.modify"],
                expiry=None,
            )
            flow_cls.return_value.credentials = creds
            cb_res = client.post(f"/api/auth/google/callback?state={state_id}", json={"code": "ws-code"})
            assert cb_res.status_code == 200
            assert str(saved_token_row["access_token"]).startswith("enc:v1:")
            assert saved_token_row["enabled_mail"] is True
    finally:
        app.dependency_overrides.clear()
