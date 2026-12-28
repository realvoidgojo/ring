from uuid import uuid4

from fastapi.testclient import TestClient

from app.api.deps import UserInfo, get_current_user
from app.api.routes import google_tasks
from app.main import app


def test_calendar_connection_states(monkeypatch):
    client = TestClient(app)
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: UserInfo(uuid4()))
    url = "/api/google/calendar/list"
    tools = {}
    monkeypatch.setattr(google_tasks, "get_calendar_tools", lambda user: tools)
    disconnected = client.get(url)
    assert disconnected.status_code == 400
    assert disconnected.json() == {"detail": "Google Calendar not connected"}
    tools["list_upcoming_events"] = lambda: []
    assert client.get(url).json() == {"events": []}

    def offline():
        raise RuntimeError("offline")

    tools["list_upcoming_events"] = offline
    assert client.get(url).status_code == 502
