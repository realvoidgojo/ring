from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

from fastapi import HTTPException
from fastapi.testclient import TestClient
import jwt
import pytest

from app.api import deps
from app.api.deps import UserInfo, create_access_token, get_current_user
from app.api.routes import assistant, auth, context
from app.core.config import settings
from app.main import app
from app.services import conversation_pipeline as pipeline
from app.services.db import DatabaseService
from app.services.google_service import GoogleService

client = TestClient(app)
uid = uuid4()

PUBLIC_API_PATHS = {
    "/api/auth/config",
    "/api/auth/login/google",
    "/api/auth/login/google/callback",
    "/api/auth/logout",
}


@pytest.fixture
def signed_in(monkeypatch):
    monkeypatch.setattr(assistant, "get_user_profile", lambda _: {})
    app.dependency_overrides[get_current_user] = lambda: UserInfo(uid, "user@example.com")
    yield
    app.dependency_overrides.clear()


def test_api_requires_authentication():
    assert client.get("/health").status_code == 200
    for path, methods in app.openapi()["paths"].items():
        if path.startswith("/api/") and path not in PUBLIC_API_PATHS:
            for method in methods:
                assert client.request(method, path).status_code in (401, 403), path


def test_jwt_verification_and_rejection(monkeypatch):
    secret = "test-auth-secret-at-least-32-bytes-long!"
    monkeypatch.setattr(settings, "auth_secret", secret)

    token = create_access_token(uid, "ring@example.com")
    with patch.object(DatabaseService, "select") as select_mock:
        select_mock.return_value.data = []
        resp = client.get("/api/tasks", headers={"Authorization": f"Bearer {token}"})
        assert resp.status_code == 200

    # Wrong signature rejected
    bad_token = jwt.encode(
        {
            "sub": str(uid),
            "iss": deps.TOKEN_ISSUER,
            "aud": deps.TOKEN_AUDIENCE,
            "iat": int(datetime.now(timezone.utc).timestamp()),
            "exp": int((datetime.now(timezone.utc) + timedelta(minutes=5)).timestamp()),
        },
        "wrong-secret-01234567890123456789012345",
        algorithm="HS256",
    )
    assert (
        client.get("/api/tasks", headers={"Authorization": f"Bearer {bad_token}"}).status_code
        == 401
    )

    # Expired token rejected
    expired_token = jwt.encode(
        {
            "sub": str(uid),
            "iss": deps.TOKEN_ISSUER,
            "aud": deps.TOKEN_AUDIENCE,
            "iat": int((datetime.now(timezone.utc) - timedelta(hours=2)).timestamp()),
            "exp": int((datetime.now(timezone.utc) - timedelta(hours=1)).timestamp()),
        },
        secret,
        algorithm="HS256",
    )
    assert (
        client.get("/api/tasks", headers={"Authorization": f"Bearer {expired_token}"}).status_code
        == 401
    )


def test_google_login_flow_identity_only(monkeypatch):
    monkeypatch.setattr(settings, "auth_secret", "test-auth-secret-at-least-32-bytes-long!")
    monkeypatch.setattr(settings, "google_client_id", "client-id.apps.googleusercontent.com")
    monkeypatch.setattr(settings, "google_client_secret", "client-secret")
    monkeypatch.setattr(settings, "google_login_redirect_uri", "http://localhost:3000/auth/callback")

    assert client.get("/api/auth/config").json() == {"google_login_enabled": True}

    state_id = str(uuid4())
    with patch.object(auth, "reserve", return_value=state_id) as reserve_mock:
        res = client.get("/api/auth/login/google")
        assert res.status_code == 200
        url = res.json()["url"]
        assert "accounts.google.com" in url
        assert "gmail" not in url and "drive" not in url and "calendar" not in url
        assert reserve_mock.call_args.args[:2] == (None, "login")

    fake_flow = MagicMock()
    fake_flow.credentials.id_token = "fake-id-token"
    with (
        patch.object(auth, "consume", return_value={"verifier": "v"}) as consume_mock,
        patch.object(auth, "_login_flow", return_value=fake_flow),
        patch.object(
            auth.google_id_token,
            "verify_oauth2_token",
            return_value={
                "sub": "google-sub-123",
                "email": "ada@example.com",
                "email_verified": True,
                "name": "Ada Lovelace",
                "picture": "https://example.com/ada.png",
            },
        ),
        patch.object(
            auth.DB,
            "query",
            return_value=[
                {
                    "id": str(uid),
                    "email": "ada@example.com",
                    "display_name": "Ada Lovelace",
                    "avatar_url": "https://example.com/ada.png",
                    "onboarded": False,
                }
            ],
        ),
    ):
        cb = client.post(
            f"/api/auth/login/google/callback?state={state_id}",
            json={"code": "auth-code"},
        )
        assert cb.status_code == 200
        body = cb.json()
        assert body["token_type"] == "bearer"
        assert body["user"]["email"] == "ada@example.com"
        decoded = jwt.decode(
            body["access_token"],
            settings.auth_secret,
            algorithms=["HS256"],
            audience=deps.TOKEN_AUDIENCE,
            issuer=deps.TOKEN_ISSUER,
        )
        assert decoded["sub"] == str(uid)
        consume_mock.assert_called_once()


def test_context_uses_verified_owner(signed_in):
    with (
        patch.object(context, "embed_text", return_value=[1]),
        patch.object(context, "search_user_context", return_value=[]) as search,
        patch.object(context, "search_memory_graph", return_value=[]),
    ):
        response = client.post(
            "/api/context/retrieve", json={"query": "project", "user_id": str(uuid4())}
        )
        assert response.status_code == 200
        assert search.call_args.args[0] == uid


def test_settings_reject_token_changes():
    with pytest.raises(HTTPException):
        GoogleService(uid).update_settings({"user_id": "other", "access_token": "test"})


def test_oauth_requires_consumable_state(signed_in):
    with (
        patch("app.api.routes.google_auth.consume", side_effect=HTTPException(400)),
        patch.object(GoogleService, "handle_callback") as exchange,
    ):
        result = client.post(
            f"/api/auth/google/callback?state={uuid4()}", json={"code": "test"}
        )
        assert result.status_code == 400
        exchange.assert_not_called()


def test_ask_for_missing_recipient():
    plan = assistant.Plan(
        reply="", action="mail_send", args={"body": "Hello", "subject": "Hi"}
    )
    assert assistant.validate_plan(plan, []) is not None


def test_draft_questions_and_exact_recipient():
    plan = assistant.Plan(reply="", action="draft_create")
    assert "email address" in assistant.validate_plan(plan, [])
    plan.args["to"] = "qa@example.invalid"
    assert "subject" in assistant.validate_plan(plan, [])
    plan.args["subject"] = "Check"
    assert "say" in assistant.validate_plan(plan, [])
    plan.args["body"] = "Details"
    assert assistant.validate_plan(plan, ["Ring: qa@example.invalid", "You: otherqa@example.invalid"])
    assert assistant.validate_plan(plan, ["You: qa@example.invalid."]) is None


def test_unknown_action_never_reaches_provider():
    service = MagicMock()
    with pytest.raises(HTTPException):
        assistant.execute(service, "calendar_unknown", {"id": "test"})
    assert not service.mock_calls


def test_action_requires_review(signed_in, monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setattr(settings, "groq_api_key", "test")
    llm = MagicMock()
    result = SimpleNamespace(
        choices=[
            SimpleNamespace(
                message=SimpleNamespace(
                    content="OK",
                    tool_calls=[
                        SimpleNamespace(
                            id="call_drive",
                            type="function",
                            function=SimpleNamespace(
                                name="drive_create",
                                arguments='{"name":"note","body":"hello"}',
                            ),
                        )
                    ],
                )
            )
        ]
    )
    llm.chat.completions.create = AsyncMock(return_value=result)
    request_id = str(uuid4())
    with (
        patch.object(assistant, "_get_client", return_value=llm),
        patch.object(assistant, "reserve", return_value=request_id) as save,
        patch.object(assistant, "execute", return_value={"id": "ok"}) as execute,
    ):
        response = client.post(
            "/api/assistant/turn", json={"message": "Create note containing hello"}
        )
        assert response.json()["pending"] == request_id
        execute.assert_not_called()
        with patch.object(
            assistant,
            "consume",
            side_effect=[save.call_args.args[2], HTTPException(400)],
        ):
            url = f"/api/assistant/{request_id}/confirm"
            assert client.post(url).status_code == 200
            assert client.post(url).status_code == 400
            execute.assert_called_once()


@pytest.mark.parametrize("action,fields", [(a, f) for a, f in assistant.FIELDS.items() if a not in assistant.PERSONAL])
def test_google_dispatch(action, fields):
    if action == "memory_search":
        with (
            patch.object(assistant, "embed_text", return_value=[1]),
            patch.object(assistant, "search_user_context") as search,
        ):
            assistant.execute(GoogleService(uid), action, {"query": "meeting"})
            search.assert_called_once_with(uid, [1], limit=5, query="meeting")
        return
    service = MagicMock()
    result = assistant.execute(service, action, {k: "example" for k in fields})
    assert result is not None
    assert any("execute" in str(call) for call in service.mock_calls)


@pytest.mark.asyncio
async def test_transcript_survives_ai_failure():
    with (
        patch.object(pipeline.DB, "upsert") as save,
        patch.object(pipeline, "embed_text", side_effect=RuntimeError),
    ):
        save.return_value.data = [{"transcript": "hello"}]
        assert (await pipeline.create_conversation(uid, "hello", None, []))[
            "transcript"
        ] == "hello"
        result = await pipeline.process_conversation(uid, uuid4(), "hello", [])
        assert result["ai_error_type"] == "other"


def test_db_rejects_unknown_table_or_column():
    with pytest.raises(ValueError):
        DatabaseService.select("nonexistent_table")
    with pytest.raises(ValueError):
        DatabaseService.select("tasks", filters={"injected; drop table users": "x"})


def test_transcribe_uses_groq_whisper(signed_in, monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "test")
    llm = MagicMock()
    llm.audio.transcriptions.create = AsyncMock(return_value=MagicMock(text="list my last mail"))
    with patch.object(assistant, "_get_client", return_value=llm):
        res = client.post(
            "/api/assistant/transcribe",
            files={"file": ("voice.webm", b"webm-bytes", "audio/webm")},
        )
        assert res.status_code == 200
        assert res.json() == {"text": "list my last mail"}


def test_vapi_voice_tools_and_prepare(signed_in):
    tools_res = client.get("/api/assistant/tools")
    assert tools_res.status_code == 200
    assert "mail_list" in tools_res.json()
    assert "calendar_create" in tools_res.json()

    # Missing recipient triggers follow-up question without reserving a pending action
    missing_res = client.post(
        "/api/assistant/tools/prepare",
        json={"action": "mail_send", "args": {"subject": "Hi", "body": "Hello"}, "transcript": ""},
    )
    assert missing_res.status_code == 200
    assert "pending" not in missing_res.json()
    assert "reply" in missing_res.json()

    # Valid tool call reserves a pending action for on-screen review
    req_id = str(uuid4())
    with patch.object(assistant, "reserve", return_value=req_id) as reserve_mock:
        ok_res = client.post(
            "/api/assistant/tools/prepare",
            json={
                "action": "mail_send",
                "args": {"to": "ada@example.com", "subject": "Hi", "body": "Hello"},
                "transcript": "Send an email to ada@example.com",
            },
        )
        assert ok_res.status_code == 200
        assert ok_res.json()["pending"] == req_id
        assert ok_res.json()["action"] == "mail_send"
        reserve_mock.assert_called_once()


def test_conversation_autosave_patch_and_delete(signed_in):
    from app.api.routes import conversations as conv_routes

    cid = str(uuid4())
    row = {
        "id": cid,
        "user_id": str(uid),
        "transcript": "You: Draft an email\nRing: Who should I send it to?",
        "summary": "Draft an email",
        "messages": [
            {"who": "You", "text": "Draft an email"},
            {"who": "Ring", "text": "Who should I send it to?"},
        ],
        "duration_seconds": None,
        "tags": ["chat"],
        "created_at": "2026-12-25T10:00:00+00:00",
        "updated_at": "2026-12-25T10:00:00+00:00",
    }

    with (
        patch.object(pipeline.DB, "upsert") as upsert_mock,
        patch.object(conv_routes, "process_conversation") as extract_mock,
    ):
        upsert_mock.return_value.data = [row]
        res = client.post(
            "/api/conversations",
            json={
                "transcript": row["transcript"],
                "messages": row["messages"],
                "tags": ["chat"],
                "extract": False,
            },
        )
        assert res.status_code == 200
        assert res.json()["conversation"]["summary"] == "Draft an email"
        extract_mock.assert_not_called()

    updated = {**row, "transcript": row["transcript"] + "\nYou: ada@example.com"}
    with (
        patch.object(DatabaseService, "get_by_id", return_value=row),
        patch.object(DatabaseService, "update") as update_mock,
    ):
        update_mock.return_value.data = [updated]
        patch_res = client.patch(
            f"/api/conversations/{cid}",
            json={"transcript": updated["transcript"], "extract": False},
        )
        assert patch_res.status_code == 200
        assert "ada@example.com" in patch_res.json()["conversation"]["transcript"]

    with (
        patch.object(DatabaseService, "get_by_id", return_value={**row, "user_id": str(uuid4())}),
        patch.object(DatabaseService, "execute") as cleanup,
        patch.object(DatabaseService, "delete") as delete_mock,
    ):
        assert client.delete(f"/api/conversations/{cid}").status_code == 404
        delete_mock.assert_not_called()
        cleanup.assert_not_called()

    with (
        patch.object(DatabaseService, "get_by_id", return_value=row),
        patch.object(DatabaseService, "execute") as cleanup,
        patch.object(DatabaseService, "delete") as delete_mock,
    ):
        del_res = client.delete(f"/api/conversations/{cid}")
        assert del_res.status_code == 200
        assert cleanup.call_args.args[1] == (str(uid), str(cid))
        assert del_res.json() == {"ok": True}
        delete_mock.assert_called_once_with("conversations", cid)


def test_turn_stream_emits_deltas_and_done(signed_in, monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "test")

    async def fake_stream():
        for tok in ["Hello", " world\nnext line"]:
            chunk = MagicMock()
            chunk.choices = [MagicMock(delta=MagicMock(content=tok, tool_calls=None))]
            yield chunk

    llm = MagicMock()
    llm.chat.completions.create = AsyncMock(return_value=fake_stream())
    with patch.object(assistant, "_get_client", return_value=llm):
        res = client.post("/api/assistant/turn/stream", json={"message": "Hi"})
        assert res.status_code == 200
        body = res.text
        assert "event: delta" in body
        assert '"Hello"' in body or '"delta": "Hello"' in body
        assert "event: done" in body
        assert "Hello world\\nnext line" in body


def test_read_actions_skip_confirm_and_use_tool_context(signed_in, monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "test")

    # 1. Context validation: id from Tool context is accepted, recipient to is rejected
    plan_read = assistant.Plan(reply="", action="mail_read", args={"id": "msg_3"})
    assert assistant.validate_plan(plan_read, ["Tool [mail_list]: 3. id=msg_3 subject='Hello'"]) is None
    plan_send = assistant.Plan(
        reply="",
        action="mail_send",
        args={"to": "spoof@example.com", "subject": "Hi", "body": "Body"},
    )
    assert assistant.validate_plan(plan_send, ["Tool [mail_list]: from=spoof@example.com"]) is not None

    # 2. Read-only action runs immediately without reserve/confirm
    from types import SimpleNamespace

    llm = MagicMock()
    llm.chat.completions.create = AsyncMock(
        return_value=SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(
                        content="Here are your recent emails.",
                        tool_calls=[
                            SimpleNamespace(
                                id="call_ml",
                                type="function",
                                function=SimpleNamespace(name="mail_list", arguments="{}"),
                            )
                        ],
                    )
                )
            ]
        )
    )
    with (
        patch.object(assistant, "_get_client", return_value=llm),
        patch.object(assistant, "reserve") as reserve_mock,
        patch.object(assistant, "execute", return_value=[{"id": "msg_1"}]) as execute_mock,
    ):
        res = client.post("/api/assistant/turn", json={"message": "List my emails"})
        assert res.status_code == 200
        data = res.json()
        assert "pending" not in data
        assert data["action"] == "mail_list"
        assert data["result"] == [{"id": "msg_1"}]
        reserve_mock.assert_not_called()
        execute_mock.assert_called_once()


def test_clean_email_text_strips_mso_and_spacers():
    raw = (
        "Hello\u034f\n\n\n<!--[if !mso]><!-->\n"
        "<v:roundrect>button</v:roundrect>\n"
        "<https://accounts.google.com/long?a=1>\n"
        "<![endif]-->\n\n\nWorld"
    )
    cleaned = assistant._clean_email_text(raw)
    assert "<!--[if" not in cleaned
    assert "<![endif]" not in cleaned
    assert "<v:roundrect>" not in cleaned
    assert "\u034f" not in cleaned
    assert "Hello\n\nbutton\nhttps://accounts.google.com/long?a=1\n\nWorld" == cleaned


def test_mail_read_returns_html_part():
    import base64

    html_b64 = base64.urlsafe_b64encode(b"<div><b>Hi</b></div>").decode()
    txt_b64 = base64.urlsafe_b64encode(b"Hi plain").decode()
    service = MagicMock()
    service.get_gmail_service.return_value.users.return_value.messages.return_value.get.return_value.execute.return_value = {
        "snippet": "Hi",
        "payload": {
            "headers": [{"name": "Subject", "value": "Welcome"}],
            "parts": [
                {"mimeType": "text/plain", "body": {"data": txt_b64}},
                {"mimeType": "text/html", "body": {"data": html_b64}},
            ],
        },
    }
    res = assistant.execute(service, "mail_read", {"id": "m1"})
    assert res["text"] == "Hi plain"
    assert res["html"] == "<div><b>Hi</b></div>"


def test_google_service_discovery_versions():
    from app.services import google_service as gs_mod

    svc = GoogleService(uid)
    with (
        patch.object(svc, "get_status", return_value={"connected": True, "enabled_mail": True, "enabled_drive": True, "enabled_calendar": True}),
        patch.object(svc, "get_credentials", return_value=MagicMock()),
        patch.object(gs_mod, "build") as build_mock,
    ):
        svc.get_gmail_service()
        svc.get_drive_service()
        svc.get_calendar_service()
    versions = [(c.args[0], c.args[1]) for c in build_mock.call_args_list]
    assert versions == [("gmail", "v1"), ("drive", "v3"), ("calendar", "v3")]
