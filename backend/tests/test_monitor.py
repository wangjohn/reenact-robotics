import json
import time
from datetime import UTC, datetime

from fastapi.testclient import TestClient

from reenact import db, monitor, service


def test_a_server_error_is_saved_emailed_once_and_counted_in_the_daily_summary(client, monkeypatch):
    emails = []
    monkeypatch.setenv("RESEND_API_KEY", "key")
    monkeypatch.setenv("ALERT_EMAIL", "owner@example.com, second@example.com")
    monkeypatch.setattr(monitor.urllib.request, "urlopen", lambda request, timeout: emails.append(json.loads(request.data)))
    monkeypatch.setattr(monitor, "_last_alert", float("-inf"))
    (db.DATA_DIR / "report-sent").write_text(datetime.now(UTC).date().isoformat())  # so the server's own thread stays quiet

    def wait_for_email(n):
        for _ in range(100):
            if len(emails) >= n:
                return emails[n - 1]
            time.sleep(0.02)
        raise AssertionError("no email")

    def broken(*_):
        raise RuntimeError("the arm fell off")

    monkeypatch.setattr(service, "shuffle_scene", broken)
    scene = client.get("/api/scenes").json()[0]["id"]
    crashing = TestClient(client.app, raise_server_exceptions=False)
    assert crashing.post(f"/api/scenes/{scene}/shuffle").status_code == 500
    assert crashing.post(f"/api/scenes/{scene}/shuffle").status_code == 500  # within ten minutes: saved, not emailed
    assert client.get("/api/health").status_code == 200  # an answer that is fine is not noted

    email = wait_for_email(1)
    assert email["to"] == ["owner@example.com", "second@example.com"]
    assert "500 on POST" in email["subject"] and "the arm fell off" in email["text"]

    # A teaching session that fails emails too, and says how many errors went by without an email.
    monkeypatch.setattr(monitor, "ALERT_EVERY", 0)
    for name in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    session = client.post("/api/sessions", data={"prompt": "Sort the tubes."}).json()
    email = wait_for_email(2)
    assert f"Teaching session {session['id']} failed" in email["subject"] and "1 more went wrong" in email["text"]

    # The summary goes out once a day, after the hour.
    assert not monitor.report_if_due(datetime(2098, 1, 1, 8, tzinfo=UTC))
    assert monitor.report_if_due(datetime(2099, 1, 1, 16, tzinfo=UTC))
    assert not monitor.report_if_due(datetime(2099, 1, 1, 17, tzinfo=UTC))
    assert len(emails) == 3 and "Daily summary" in emails[2]["subject"]
    text = emails[2]["text"]
    assert "Server errors (5xx): 2" in text and "2 x 500 POST /api/scenes/N/shuffle RuntimeError" in text and "the arm fell off" in text
    assert f"Session {session['id']} (no organization), \"Sort the tubes.\"" in text and "Spent on Claude: $0.00" in text

    monkeypatch.delenv("ALERT_EMAIL")  # nobody to tell: nothing is sent
    assert not monitor.send("Daily summary", text) and len(emails) == 3
