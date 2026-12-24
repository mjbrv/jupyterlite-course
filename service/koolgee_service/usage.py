"""What each call cost, and whether a learner still has allowance left.

Allowances are in US dollars of AI cost. A week runs Monday to Sunday and a month is
the calendar month, both in UTC, so "resets on Monday" is true for everyone.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, insert, select
from sqlalchemy.engine import Engine

from .config import ModelCfg, Settings
from .db import usage

MICROS = 1_000_000


@dataclass
class Tokens:
    """Token counts for one call. `input` leaves out the tokens read from a cache."""

    input: int = 0
    output: int = 0
    cache_read: int = 0
    cache_write: int = 0


def estimate_tokens(chars: int) -> int:
    """Roughly how many tokens `chars` characters are, for a call the provider has not counted yet."""
    return -(-max(0, chars) // 4)


def week_start(at: datetime) -> datetime:
    day = at.astimezone(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    return day - timedelta(days=day.weekday())


def month_start(at: datetime) -> datetime:
    return at.astimezone(timezone.utc).replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def next_month(at: datetime) -> datetime:
    start = month_start(at)
    return start.replace(year=start.year + 1, month=1) if start.month == 12 else start.replace(month=start.month + 1)


class LimitReached(Exception):
    def __init__(self, window: str, resets_at: datetime):
        super().__init__(f"{window} allowance used")
        self.window = window  # "week" | "month" | "service"
        self.resets_at = resets_at


class Ledger:
    def __init__(self, engine: Engine, settings: Settings):
        self.engine = engine
        self.settings = settings

    def spent_micros(self, user_id: int | None, since: datetime) -> int:
        query = select(func.coalesce(func.sum(usage.c.cost_micros), 0)).where(usage.c.at >= since)
        if user_id is not None:
            query = query.where(usage.c.user_id == user_id)
        with self.engine.connect() as db:
            return int(db.execute(query).scalar_one())

    def limits(self, user: dict) -> tuple[float, float]:
        """(weekly, monthly) dollars: the user's own limit when set, else the plan's."""
        plan = self.settings.plan(user["plan"])
        weekly = user.get("weekly_limit_usd")
        monthly = user.get("monthly_limit_usd")
        return (
            plan.weekly_usd if weekly is None else float(weekly),
            plan.monthly_usd if monthly is None else float(monthly),
        )

    def allowance(self, user: dict, at: datetime | None = None) -> dict:
        """How much of each window is used, for the app's meter."""
        at = at or datetime.now(timezone.utc)
        weekly, monthly = self.limits(user)
        week_used = self.spent_micros(user["id"], week_start(at)) / MICROS
        month_used = self.spent_micros(user["id"], month_start(at)) / MICROS

        def window(used: float, limit: float, resets: datetime) -> dict:
            return {
                "used_usd": round(used, 6),
                "limit_usd": limit,
                "fraction": 1.0 if limit <= 0 else min(1.0, used / limit),
                "resets_at": resets.isoformat(),
            }

        return {
            "week": window(week_used, weekly, week_start(at) + timedelta(days=7)),
            "month": window(month_used, monthly, next_month(at)),
        }

    def check(self, user: dict, at: datetime | None = None) -> None:
        """Raise LimitReached when the next call must be refused."""
        at = at or datetime.now(timezone.utc)
        budget = self.settings.global_monthly_budget_usd
        if budget > 0 and self.spent_micros(None, month_start(at)) >= budget * MICROS:
            raise LimitReached("service", next_month(at))
        weekly, monthly = self.limits(user)
        # The month first: when both are used up, the later reset is the true one.
        if self.spent_micros(user["id"], month_start(at)) >= monthly * MICROS:
            raise LimitReached("month", next_month(at))
        if self.spent_micros(user["id"], week_start(at)) >= weekly * MICROS:
            raise LimitReached("week", week_start(at) + timedelta(days=7))

    def record(self, user_id: int, model: ModelCfg, tokens: Tokens, status: str = "ok", stop: str = "") -> int:
        """Write one call to the ledger; returns its cost in millionths of a dollar."""
        cost = model.cost_micros(tokens.input, tokens.output, tokens.cache_read, tokens.cache_write)
        with self.engine.begin() as db:
            db.execute(
                insert(usage).values(
                    user_id=user_id,
                    at=datetime.now(timezone.utc),
                    model_key=model.key,
                    provider=model.provider,
                    model_id=model.id,
                    input_tokens=tokens.input,
                    cache_read_tokens=tokens.cache_read,
                    cache_write_tokens=tokens.cache_write,
                    output_tokens=tokens.output,
                    cost_micros=cost,
                    status=status,
                    stop=stop[:30],
                )
            )
        return cost
