"""Run after npm run build with Python Playwright and Edge installed."""
import subprocess
import time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

BASE = "http://127.0.0.1:3187"


def check(browser, width):
    page = browser.new_page(viewport={"width": width, "height": 740})
    page.set_default_timeout(5000)
    page.add_init_script("""localStorage.setItem('ring_user', JSON.stringify({id:'test'}))""")
    checks = []
    attempts = []
    patches = []
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    chat = dict(id="abc", transcript="You: hello\nRing: hi", summary="Test chat",
                messages=[dict(who="You", text="hello"), dict(who="Ring", text="hi")])
    run = dict(goal="Workspace check", status="succeeded", created_at="2026-01-01T10:00:00Z",
               steps=[dict(step_id="mail", action="mail_list", status="succeeded",
                           result_summary={"count": 5})])

    def api(route):
        path = urlsplit(route.request.url).path
        if path.endswith("/workflows") and route.request.method == "POST":
            checks.append(route.request.post_data_json)
            return route.fulfill(json=dict(run, id="3"))
        if path.endswith("/stream"):
            attempts.append(route.request.post_data_json)
            if len(attempts) == 1:
                return route.fulfill(content_type="text/event-stream",
                                     body='event: error\ndata: {"detail":"Service busy"}\n\n')
            return route.fulfill(content_type="text/event-stream",
                                 body='event: done\ndata: {"reply":"test reply"}\n\n')
        if route.request.method == "PATCH":
            patches.append(route.request.post_data_json)
            if len(patches) == 1:
                return route.fulfill(status=503, json={"detail": "offline"})
        if path.endswith("/reindex") or route.request.method == "PATCH":
            return route.fulfill(json=dict(conversation=chat, indexing_status="indexed",
                                           persona_status="succeeded"))
        return route.fulfill(json={
            "/api/auth/profile": {"onboarded": True},
            "/api/conversations/abc": dict(conversation=chat, indexing_status="indexed",
                                           persona_status="failed"),
            "/api/workflows": [dict(run, id="1"), dict(run, id="2")],
        }.get(path, []))

    page.route("**/api/**", api)
    page.goto(BASE + "/dashboard/conversations/abc")
    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    button("Retry profile update").click()
    expect(button("Retry profile update")).to_have_count(0)
    assert not patches
    button("Workspace checks").click()
    dialog = page.get_by_role("dialog")
    expect(dialog.get_by_text("Recent emails").first).to_be_visible()
    expect(dialog.locator("details[open]")).to_have_count(1)
    assert dialog.evaluate("d => d.scrollWidth <= d.clientWidth")
    button("Run check").click()
    expect(dialog.locator("details")).to_have_count(3)
    assert [step["action"] for step in checks[0]["steps"]] == [
        "mail_list", "drive_search", "calendar_list"
    ]
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    page.get_by_role("textbox", name="Message").fill("check retry")
    button("Send").click()
    expect(page.get_by_text("Service busy")).to_be_visible()
    expect(page.get_by_role("textbox", name="Message")).to_have_value("check retry")
    expect(page.get_by_role("log").get_by_text("check retry")).to_have_count(0)
    button("Send").click()
    button("Retry save").click()
    assert attempts[0] == attempts[1]
    expect(button("Retry save")).to_have_count(0)
    assert len(patches) == 2 and patches[0] == patches[1]
    assert "check retry" in patches[1]["transcript"]
    expect(page.get_by_text("test reply", exact=True)).to_be_visible()
    assert not errors, errors
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.close()
    print("Passed", width)


if __name__ == "__main__":
    server = subprocess.Popen(["node", "node_modules/next/dist/bin/next", "start",
                               "-H", "127.0.0.1", "-p", "3187"], cwd=Path(__file__).parent)
    try:
        for _ in range(40):
            if server.poll() is not None:
                raise RuntimeError("Server exited")
            try:
                urlopen(BASE).close()
                break
            except OSError:
                time.sleep(.25)
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="msedge", headless=True)
            for width in (390, 1440):
                check(browser, width)
            browser.close()
    finally:
        server.terminate()
        server.wait()
