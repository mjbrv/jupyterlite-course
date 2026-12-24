"""The three tables: users, their sign-in sessions and one row per AI call."""
from __future__ import annotations

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    create_engine,
)
from sqlalchemy.engine import Engine
from sqlalchemy.pool import StaticPool

metadata = MetaData()

users = Table(
    "users",
    metadata,
    Column("id", Integer, primary_key=True),
    Column("email", String(254), nullable=False, unique=True),
    Column("name", String(80), nullable=False, default=""),
    Column("password_hash", String(200), nullable=False),
    Column("plan", String(40), nullable=False),
    # A limit for this one user, in dollars; empty means "the plan's limit".
    Column("weekly_limit_usd", Float, nullable=True),
    Column("monthly_limit_usd", Float, nullable=True),
    Column("blocked", Boolean, nullable=False, default=False),
    Column("created_at", DateTime(timezone=True), nullable=False),
    Column("signup_ip", String(64), nullable=False, default=""),
)

sessions = Table(
    "sessions",
    metadata,
    # SHA-256 of the token; the token itself is only ever on the learner's computer.
    Column("token_hash", String(64), primary_key=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
    Column("created_at", DateTime(timezone=True), nullable=False),
    Column("expires_at", DateTime(timezone=True), nullable=False),
)

usage = Table(
    "usage",
    metadata,
    Column("id", Integer, primary_key=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
    Column("at", DateTime(timezone=True), nullable=False),
    Column("model_key", String(60), nullable=False),
    Column("provider", String(40), nullable=False),
    Column("model_id", String(100), nullable=False),
    Column("input_tokens", Integer, nullable=False, default=0),
    Column("cache_read_tokens", Integer, nullable=False, default=0),
    Column("cache_write_tokens", Integer, nullable=False, default=0),
    Column("output_tokens", Integer, nullable=False, default=0),
    # Millionths of a US dollar.
    Column("cost_micros", BigInteger, nullable=False, default=0),
    # "ok", "aborted" (the learner stopped it) or "error".
    Column("status", String(20), nullable=False, default="ok"),
    Column("stop", String(30), nullable=False, default=""),
)
Index("usage_user_at", usage.c.user_id, usage.c.at)
Index("usage_at", usage.c.at)


def make_engine(url: str) -> Engine:
    if url.startswith("sqlite"):
        memory = url in ("sqlite://", "sqlite:///:memory:")
        engine = create_engine(
            url,
            connect_args={"check_same_thread": False},
            # One shared connection keeps an in-memory database alive (tests).
            **({"poolclass": StaticPool} if memory else {}),
        )
    else:
        engine = create_engine(url, pool_pre_ping=True)
    metadata.create_all(engine)
    return engine
