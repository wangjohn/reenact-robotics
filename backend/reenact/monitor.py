"""Tells whoever runs the server when something breaks, by email.

- A request the backend answers with a 5xx is saved in `errors`, and an email goes out at once.
- A teaching session that ends in an error sends an email too.
- Once a day, at REPORT_HOUR_UTC (default 15, the morning in California), a summary of the last 24 hours:
  new accounts, teaching sessions, runs, server errors, spending and free disk.

Emails go through Resend (RESEND_API_KEY, EMAIL_FROM) to ALERT_EMAIL, which may list several addresses
with commas. Without a key or an address nothing is sent; errors are still saved.

    python -m reenact.monitor         # print the summary
    python -m reenact.monitor send    # email it now, to check the settings
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import sys
import threading
import time
import traceback
import urllib.request
from collections import Counter
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, inspect, select, text

from . import db, spend

log = logging.getLogger(__name__)
ALERT_EVERY = 600  # seconds between emails about errors, so a broken page sends one email and not hundreds
_lock = threading.Lock()
_last_alert = float("-inf")
_held = 0  # errors since the last email that sent none of their own


def configured() -> bool:
    return bool(os.environ.get("RESEND_API_KEY") and os.environ.get("ALERT_EMAIL"))


def send(subject: str, body: str) -> bool:
    """Email the people who run the server. Says whether it went; never raises."""
    if not configured():
        return False
    site = os.environ.get("DOMAIN") or "Reenact"
    message = {
        "from": os.environ.get("EMAIL_FROM") or "Reenact <onboarding@resend.dev>",
        "to": [address.strip() for address in os.environ["ALERT_EMAIL"].split(",") if address.strip()],
        "subject": f"[{site}] {subject}",
        "text": body,
    }
    headers = {"Authorization": f"Bearer {os.environ['RESEND_API_KEY']}", "Content-Type": "application/json", "User-Agent": "reenact-monitor"}
    try:
        urllib.request.urlopen(urllib.request.Request("https://api.resend.com/emails", json.dumps(message).encode(), headers), timeout=15)
    except OSError:
        log.exception("Could not send the email %r", subject)
        return False
    return True


def alert(subject: str, body: str) -> None:
    """Email about something that just broke, without making the caller wait. At most one every ALERT_EVERY seconds."""
    global _last_alert, _held
    if not configured():
        return
    with _lock:
        if time.monotonic() - _last_alert < ALERT_EVERY:
            _held += 1
            return
        held, _held, _last_alert = _held, 0, time.monotonic()
    if held:
        body += f"\n\n{held} more went wrong since the last email and sent none of their own. The daily summary counts them all."
    threading.Thread(target=send, args=(subject, body), daemon=True, name="alert").start()


def server_error(method: str, path: str, status: int, error: BaseException | None = None) -> None:
    """Save a request that ended in a 5xx, and email about it. Never raises: the database may be what broke."""
    kind = type(error).__name__ if error else ""
    detail = "".join(traceback.format_exception(error))[-6000:] if error else ""
    try:
        with db.SessionLocal() as s:
            s.add(db.Error(method=method, path=path, status=status, kind=kind, detail=detail))
            s.commit()
    except Exception:  # the database may be what broke
        log.exception("Could not save the error for %s %s", method, path)
    alert(f"{status} on {method} {path}", f"{kind or 'No exception'} for organization {db.current_org.get()}.\n\n{detail}")


class Watch:
    """Sits around the whole API and notes every answer that is a 5xx, whether a route raised or returned it."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send_) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send_)
        status = 0

        async def watching(message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send_(message)

        try:
            await self.app(scope, receive, watching)
        except Exception as error:
            server_error(scope["method"], scope["path"], 500, error)
            raise
        if status >= 500:
            server_error(scope["method"], scope["path"], status)


# --- the daily summary ---------------------------------------------------------------


def _counts(counter: Counter) -> str:
    return ", ".join(f"{n} {name}" for name, n in counter.most_common()) or "none"


def summary(hours: int = 24) -> str:
    """The last `hours` hours on the whole site, in plain words."""
    since = datetime.now(UTC) - timedelta(hours=hours)
    lines: list[str] = []
    with db.SessionLocal() as s:
        # Accounts and organization names live in the sign-in service's tables, which are in this database only on the server.
        tables = inspect(s.connection()).get_table_names()
        names = dict(s.execute(text("select id, name from organization")).all()) if "organization" in tables else {}

        def org(org_id: str | None) -> str:
            return names.get(org_id) or org_id or "no organization"

        if "user" in tables and "createdAt" in [column["name"] for column in inspect(s.connection()).get_columns("user")]:
            lines.append(f'New accounts: {s.scalar(text('select count(*) from "user" where "createdAt" >= :since'), {"since": since})}')

        sessions = s.execute(select(db.Session.id, db.Session.org, db.Session.status, db.Session.prompt).where(db.Session.created_at >= since).order_by(db.Session.id)).all()
        lines.append(f"Teaching sessions started: {len(sessions)} ({_counts(Counter(row.status for row in sessions))})")
        for row in sessions:
            if row.status == "error":
                entries = s.scalar(select(db.Session.log).where(db.Session.id == row.id))
                why = next((entry["text"] for entry in reversed(entries) if entry["kind"] == "error"), "no reason logged")
                lines.append(f"  Session {row.id} ({org(row.org)}), \"{row.prompt[:60]}\": {why[:300]}")

        runs = s.execute(select(db.Simulation.kind, db.Simulation.status, db.Simulation.result).where(db.Simulation.created_at >= since)).all()
        own = Counter(row.status for row in runs if row.kind == "run")
        tests = Counter(row.status for row in runs if row.kind != "run")
        lines.append(f"Runs people started: {own.total()} ({_counts(own)})")
        lines.append(f"Test runs while teaching: {tests.total()} ({_counts(tests)}). Failures here are normal: Reenact fixes the skill and tries again.")
        reasons = Counter(((row.result or {}).get("reason") or "no reason")[:160] for row in runs if row.kind == "run" and row.status == "failed")
        lines += [f"  {n} x {reason}" for reason, n in reasons.most_common(5)]

        errors = s.execute(select(db.Error.method, db.Error.path, db.Error.status, db.Error.kind).where(db.Error.created_at >= since)).all()
        lines.append(f"Server errors (5xx): {len(errors)}")
        grouped = Counter(f"{row.status} {row.method} {re.sub(r'\d+', 'N', row.path)} {row.kind}".strip() for row in errors)
        lines += [f"  {n} x {what}" for what, n in grouped.most_common(8)]
        latest = s.scalar(select(db.Error.detail).where(db.Error.created_at >= since, db.Error.detail != "").order_by(db.Error.id.desc()).limit(1))
        if latest:
            lines.append("  The latest:\n" + "\n".join(f"    {line}" for line in latest.strip().splitlines()[-12:]))

        by_org = s.execute(select(db.Usage.org, func.sum(db.Usage.dollars)).where(db.Usage.created_at >= since).group_by(db.Usage.org)).all()
        spent = sum(dollars for _, dollars in by_org)
        lines.append(f"Spent on Claude: ${spent:.2f}. This month: ${spend._spent(s):.2f} of ${spend._setting('SITE_BUDGET_USD', 150):.2f}.")
        lines += [f"  {org(org_id)}: ${dollars:.2f}" for org_id, dollars in sorted(by_org, key=lambda row: -row[1])]

    db.DATA_DIR.mkdir(parents=True, exist_ok=True)
    disk = shutil.disk_usage(db.DATA_DIR)
    lines.append(f"Disk: {disk.free / 1e9:.0f} GB free of {disk.total / 1e9:.0f} GB.")
    return f"The last {hours} hours, up to {datetime.now(UTC):%b %d %H:%M} UTC.\n\n" + "\n".join(lines)


def report_if_due(now: datetime | None = None) -> bool:
    """Send today's summary if the hour has come and it has not gone yet. A file in the data folder remembers the day."""
    now = now or datetime.now(UTC)
    sent = db.DATA_DIR / "report-sent"
    today = now.date().isoformat()
    if not configured() or now.hour < int(spend._setting("REPORT_HOUR_UTC", 15)) or (sent.exists() and sent.read_text() == today):
        return False
    db.DATA_DIR.mkdir(parents=True, exist_ok=True)
    sent.write_text(today)  # first, so a summary that fails to send is not tried again every minute
    return send("Daily summary", summary())


def keep_reporting() -> None:
    """Runs in its own thread for as long as the server does."""
    while True:
        try:
            report_if_due()
        except Exception:  # a database hiccup must not end the reports; the next round tries again
            log.exception("Could not send the daily summary")
        time.sleep(60)


if __name__ == "__main__":
    print(summary())
    if sys.argv[1:] == ["send"]:
        print("\nSent." if send("Daily summary", summary()) else "\nNot sent: set RESEND_API_KEY and ALERT_EMAIL, or see the error above.")
