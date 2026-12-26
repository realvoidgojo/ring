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
    workflow_requests = []
    attempts = []
    patches = []
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    calendar = (
        "Here is your calendar.\n\n| Date | Time (IST) | Event |\n|---|:---:|---|\n"
        "| **Dec 26, 2026** | 6 pm | Birthday |\n| | 10 pm | Party |\n"
        "| Sep 15, 2027 | All day | Family \\| friends |\n\nMore details below."
    )
    chat = dict(id="abc", transcript="You: hello\nRing: hi", summary="Test chat",
                messages=[dict(who="You", text="hello"), dict(who="Ring", text=calendar)])

    def api(route):
        path = urlsplit(route.request.url).path
        if path.startswith("/api/workflows"):
            workflow_requests.append(path)
            return route.fulfill(json=[])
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
            "/api/memory/profile": {"profile": {
                "facts": [f"Saved fact {i} about a long-running personal project." for i in range(9)],
                "topics": ["Cardamom tea"],
            }},
            "/api/auth/profile": {"onboarded": True},
            "/api/conversations/abc": dict(conversation=chat, indexing_status="indexed",
                                           persona_status="failed"),
        }.get(path, []))

    page.route("**/api/**", api)
    page.goto(BASE + "/dashboard/conversations/abc")
    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    table = page.get_by_role("table")
    expect(table.get_by_role("columnheader")).to_have_count(3)
    expect(table.get_by_role("row")).to_have_count(4)
    expect(table.locator("strong")).to_have_text("Dec 26, 2026")
    expect(table.get_by_text("Family | friends")).to_be_visible()
    expect(table.locator("tbody tr").nth(1).locator("td").first).to_have_text("")
    box = page.get_by_role("textbox", name="Message")
    box.fill(calendar * 3)
    expect(box).to_have_value(calendar * 3)
    assert box.evaluate("el => el.scrollHeight > el.clientHeight && getComputedStyle(el).scrollbarWidth === 'thin'")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    button("Retry profile update").click()
    expect(button("Retry profile update")).to_have_count(0)
    assert not patches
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
    expect(button("Workspace checks")).to_have_count(0)
    expect(button("Workflows")).to_have_count(0)
    expect(button("Chat")).to_be_visible()
    assert not workflow_requests, workflow_requests
    assert not errors, errors
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.goto(BASE + "/dashboard/memory")
    expect(page.get_by_text("No preferences saved yet.")).to_be_visible()
    expect(page.get_by_text("Cardamom tea")).to_be_visible()
    assert page.locator("section").filter(has_text="No preferences saved yet.").last.bounding_box()["height"] < 110
    button("Edit").first.click()
    expect(page.get_by_role("textbox", name="Edit memory in Facts")).to_be_visible()
    button("Cancel").click()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors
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
