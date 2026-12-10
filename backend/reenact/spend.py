"""What each organization has spent on Claude this month, and the limits on it.

Every call to Claude is checked against two limits first and recorded after: the organization's own
(ORG_BUDGET_USD unless it has a row in budgets) and the whole site's (SITE_BUDGET_USD). Both start again
on the first of each month, UTC. The spend limit on the API key in the Claude Console is the backstop.

See what was spent, or give one organization a different limit:
    python -m reenact.spend
    python -m reenact.spend ORGANIZATION_ID DOLLARS
"""

from __future__ import annotations

import os
import sys
from datetime import UTC, datetime

from sqlalchemy import func, inspect, select, text

from . import db

# Dollars per million tokens: input, output, cache read. Writing to the cache costs 1.25 times input.
PRICES = {"claude-opus-5-5": (4, 20, 0.2)}
OTHER = (5, 25, 0.5)  # any other model (a fallback), priced as the dearer older Opus so nothing is undercounted
# Teaching that has started may go this many dollars over, so a session is not cut off part way for a few cents.
GRACE = 1.0


class OverBudget(Exception):
    pass


def cost(response) -> float:
    """Dollars for one reply from Claude. When another model had to step in, every attempt is counted."""
    total = 0.0
    for part in getattr(response.usage, "iterations", None) or [response.usage]:
        price_in, price_out, price_read = PRICES.get(getattr(part, "model", None) or response.model, OTHER)

        def tokens(name: str, part=part) -> int:
            return getattr(part, name, None) or 0

        total += (tokens("input_tokens") * price_in + tokens("cache_creation_input_tokens") * price_in * 1.25
                  + tokens("cache_read_input_tokens") * price_read + tokens("output_tokens") * price_out) / 1e6
    return total


def record(response, session_id: int | None = None) -> None:
    with db.SessionLocal() as s:
        s.add(db.Usage(model=response.model, tokens=response.usage.model_dump(mode="json", exclude_none=True), dollars=cost(response), session_id=session_id))
        s.commit()


def _setting(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name) or default)
    except ValueError:
        return default


def _spent(s, *where) -> float:
    month = datetime.now(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    return s.scalar(select(func.coalesce(func.sum(db.Usage.dollars), 0.0)).where(db.Usage.created_at >= month, *where))


def _limit(s, org: str | None) -> float:
    own = s.get(db.Budget, org) if org else None
    return own.dollars if own else _setting("ORG_BUDGET_USD", 10)


def _paused(s, org: str | None, grace: float = 0) -> str | None:
    """Why teaching is paused, in words for the teacher, or None when there is money left."""
    limit = _limit(s, org)
    if _spent(s, db.Usage.org == org) >= limit + grace:
        return f"Your organization has used its ${limit:.2f} for this month, so teaching is paused until the 1st. Skills you already have still run."
    if _spent(s) >= _setting("SITE_BUDGET_USD", 150) + grace:
        return "Reenact has reached its limit for this month, so teaching is paused until the 1st. Skills you already have still run."
    return None


def summary() -> dict:
    """This month, for the current organization: dollars spent, the most it may spend, and why teaching is paused if it is."""
    org = db.current_org.get()
    with db.SessionLocal() as s:
        return {"spent": _spent(s, db.Usage.org == org), "limit": _limit(s, org), "paused": _paused(s, org)}


def session_spent(session_id: int) -> float:
    """Dollars one teaching session has cost so far."""
    with db.SessionLocal() as s:
        return s.scalar(select(func.coalesce(func.sum(db.Usage.dollars), 0.0)).where(db.Usage.session_id == session_id))


def check(grace: float = 0) -> None:
    """Raises OverBudget when the organization or the whole site has no money left this month."""
    with db.SessionLocal() as s:
        paused = _paused(s, db.current_org.get(), grace)
    if paused:
        raise OverBudget(paused)


def main(args: list[str]) -> None:
    with db.SessionLocal() as s:
        if len(args) not in (0, 2):
            sys.exit(__doc__)
        if args:
            s.merge(db.Budget(org=args[0], dollars=float(args[1])))
            s.commit()
        # Organization names live in the sign-in service's table, which is in this database only on the server.
        names = dict(s.execute(text("select id, name from organization")).all()) if inspect(db.engine).has_table("organization") else {}
        orgs = {*s.scalars(select(db.Usage.org).distinct()), *s.scalars(select(db.Budget.org)), *names}
        for org in sorted(orgs, key=str):
            print(f"{org}  {names.get(org, '')}  ${_spent(s, db.Usage.org == org):.2f} of ${_limit(s, org):.2f} this month")
        print(f"Everyone: ${_spent(s):.2f} of ${_setting('SITE_BUDGET_USD', 150):.2f} this month")


if __name__ == "__main__":
    main(sys.argv[1:])
