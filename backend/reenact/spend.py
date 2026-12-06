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


class OverBudget(Exception):
    pass


def cost(model: str, usage) -> float:
    """Dollars for one reply from Claude."""
    price_in, price_out, price_read = PRICES.get(model, OTHER)

    def tokens(name: str) -> int:
        return getattr(usage, name, None) or 0

    return (tokens("input_tokens") * price_in + tokens("cache_creation_input_tokens") * price_in * 1.25
            + tokens("cache_read_input_tokens") * price_read + tokens("output_tokens") * price_out) / 1e6


def record(response) -> None:
    with db.SessionLocal() as s:
        s.add(db.Usage(model=response.model, tokens=response.usage.model_dump(exclude_none=True), dollars=cost(response.model, response.usage)))
        s.commit()


def _spent(s, *where) -> float:
    month = datetime.now(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    return s.scalar(select(func.coalesce(func.sum(db.Usage.dollars), 0.0)).where(db.Usage.created_at >= month, *where))


def _limit(s, org: str | None) -> float:
    own = s.get(db.Budget, org) if org else None
    return own.dollars if own else float(os.environ.get("ORG_BUDGET_USD") or 10)


def summary() -> dict:
    """This month, for the current organization: dollars spent and the most it may spend."""
    org = db.current_org.get()
    with db.SessionLocal() as s:
        return {"spent": _spent(s, db.Usage.org == org), "limit": _limit(s, org)}


def check() -> None:
    """Raises OverBudget when the organization or the whole site has no money left this month."""
    mine = summary()
    if mine["spent"] >= mine["limit"]:
        raise OverBudget(f"Your organization has used its ${mine['limit']:.2f} of teaching for this month. "
                         "It starts again on the 1st. Skills you already have still run.")
    with db.SessionLocal() as s:
        if _spent(s) >= float(os.environ.get("SITE_BUDGET_USD") or 150):
            raise OverBudget("Reenact has reached its limit for this month, so teaching is paused until the 1st. Skills you already have still run.")


def main(args: list[str]) -> None:
    with db.SessionLocal() as s:
        if args:
            s.merge(db.Budget(org=args[0], dollars=float(args[1])))
            s.commit()
        # Organization names live in the sign-in service's table, which is in this database only on the server.
        names = dict(s.execute(text("select id, name from organization")).all()) if inspect(db.engine).has_table("organization") else {}
        orgs = {*s.scalars(select(db.Usage.org).distinct()), *s.scalars(select(db.Budget.org)), *names}
        for org in sorted(orgs, key=str):
            print(f"{org}  {names.get(org, '')}  ${_spent(s, db.Usage.org == org):.2f} of ${_limit(s, org):.2f} this month")
        print(f"Everyone: ${_spent(s):.2f} of ${float(os.environ.get('SITE_BUDGET_USD') or 150):.2f} this month")


if __name__ == "__main__":
    main(sys.argv[1:])
