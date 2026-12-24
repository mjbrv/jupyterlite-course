"""The owner's tool: see users and what they cost, change plans and limits, pause accounts.

    python -m koolgee_service.admin users
    python -m koolgee_service.admin usage [--days 30]
    python -m koolgee_service.admin calls someone@example.com [--last 20]
    python -m koolgee_service.admin set-plan someone@example.com plus
    python -m koolgee_service.admin set-limits someone@example.com --weekly 2 --monthly 6
    python -m koolgee_service.admin set-limits someone@example.com --clear
    python -m koolgee_service.admin block someone@example.com      (and: unblock)
    python -m koolgee_service.admin set-password someone@example.com
    python -m koolgee_service.admin add-user someone@example.com [--plan plus]

It reads the same config file and database as the service.
"""
from __future__ import annotations

import argparse
import getpass
import sys
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, insert, select, update

from .auth import EMAIL, MIN_PASSWORD, hash_password
from .config import ConfigError, Settings, load
from .db import make_engine, sessions, usage, users
from .usage import MICROS, Ledger


def _dollars(micros: int) -> str:
    return f"${micros / MICROS:,.4f}"


def _find(db, email: str) -> dict:
    row = db.execute(select(users).where(users.c.email == email.strip().lower())).mappings().first()
    if not row:
        sys.exit(f"No account with the email {email}")
    return dict(row)


def _ask_password() -> str:
    password = getpass.getpass("New password: ")
    if len(password) < MIN_PASSWORD:
        sys.exit(f"Use at least {MIN_PASSWORD} characters.")
    if getpass.getpass("Again: ") != password:
        sys.exit("The two passwords differ.")
    return password


def run(argv: list[str], settings: Settings | None = None, out=print) -> None:
    parser = argparse.ArgumentParser(prog="koolgee_service.admin", description="Manage Ask Gee accounts.")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("users", help="every account, with this week's and this month's cost")
    p = sub.add_parser("usage", help="cost per model and per day")
    p.add_argument("--days", type=int, default=30)
    p = sub.add_parser("calls", help="one user's recent calls")
    p.add_argument("email")
    p.add_argument("--last", type=int, default=20)
    p = sub.add_parser("set-plan", help="move a user to another plan")
    p.add_argument("email")
    p.add_argument("plan")
    p = sub.add_parser("set-limits", help="give one user their own weekly / monthly dollar limits")
    p.add_argument("email")
    p.add_argument("--weekly", type=float)
    p.add_argument("--monthly", type=float)
    p.add_argument("--clear", action="store_true", help="go back to the plan's limits")
    for name in ("block", "unblock"):
        sub.add_parser(name, help=f"{name} an account").add_argument("email")
    sub.add_parser("set-password", help="set a new password and sign the user out").add_argument("email")
    p = sub.add_parser("add-user", help="create an account (works when sign-up is closed)")
    p.add_argument("email")
    p.add_argument("--plan")
    p.add_argument("--name", default="")
    args = parser.parse_args(argv)

    settings = settings or load()
    engine = make_engine(settings.database_url)
    ledger = Ledger(engine, settings)

    if args.command == "add-user":
        add_user(args.email, args.plan, args.name, settings, out)
        return

    if args.command == "users":
        with engine.connect() as db:
            rows = [dict(r) for r in db.execute(select(users).order_by(users.c.created_at)).mappings()]
        out(f"{'email':34} {'plan':8} {'week':>18} {'month':>18}  state")
        for user in rows:
            allowance = ledger.allowance(user)
            week, month = allowance["week"], allowance["month"]
            own = "*" if user["weekly_limit_usd"] is not None or user["monthly_limit_usd"] is not None else " "
            out(
                f"{user['email'][:34]:34} {user['plan'][:8]:8} "
                f"{week['used_usd']:8.4f}/{week['limit_usd']:<8.2f}{own}"
                f"{month['used_usd']:8.4f}/{month['limit_usd']:<8.2f}{own} "
                f"{'BLOCKED' if user['blocked'] else 'ok'}"
            )
        out(f"{len(rows)} account(s). * = this user has their own limits.")
        return

    if args.command == "usage":
        since = datetime.now(timezone.utc) - timedelta(days=args.days)
        with engine.connect() as db:
            by_model = db.execute(
                select(
                    usage.c.model_key,
                    func.count(),
                    func.sum(usage.c.input_tokens + usage.c.cache_read_tokens + usage.c.cache_write_tokens),
                    func.sum(usage.c.output_tokens),
                    func.sum(usage.c.cost_micros),
                )
                .where(usage.c.at >= since)
                .group_by(usage.c.model_key)
            ).all()
            by_user = db.execute(
                select(users.c.email, func.count(), func.sum(usage.c.cost_micros))
                .join(users, users.c.id == usage.c.user_id)
                .where(usage.c.at >= since)
                .group_by(users.c.email)
                .order_by(func.sum(usage.c.cost_micros).desc())
                .limit(20)
            ).all()
        out(f"Last {args.days} days")
        out(f"{'model':24} {'calls':>7} {'tokens in':>12} {'tokens out':>12} {'cost':>12}")
        total = 0
        for key, calls, tin, tout, cost in by_model:
            total += cost or 0
            out(f"{key[:24]:24} {calls:7} {tin or 0:12} {tout or 0:12} {_dollars(cost or 0):>12}")
        out(f"{'total':24} {'':7} {'':12} {'':12} {_dollars(total):>12}")
        out("")
        out("Top users")
        for email, calls, cost in by_user:
            out(f"{email[:34]:34} {calls:7} {_dollars(cost or 0):>12}")
        return

    with engine.begin() as db:
        user = _find(db, args.email)
        where = users.c.id == user["id"]

        if args.command == "calls":
            rows = db.execute(
                select(usage).where(usage.c.user_id == user["id"]).order_by(usage.c.at.desc()).limit(args.last)
            ).mappings()
            out(f"{'when (UTC)':20} {'model':20} {'in':>8} {'out':>7} {'cost':>10}  status")
            for row in rows:
                tin = row["input_tokens"] + row["cache_read_tokens"] + row["cache_write_tokens"]
                out(
                    f"{row['at']:%Y-%m-%d %H:%M:%S}  {row['model_key'][:20]:20} {tin:8} "
                    f"{row['output_tokens']:7} {_dollars(row['cost_micros']):>10}  {row['status']} {row['stop']}"
                )
        elif args.command == "set-plan":
            if args.plan not in settings.plans:
                sys.exit(f"No plan named {args.plan}. Plans: {', '.join(settings.plans)}")
            db.execute(update(users).where(where).values(plan=args.plan))
            out(f"{user['email']} is now on the {args.plan} plan.")
        elif args.command == "set-limits":
            if args.clear:
                db.execute(update(users).where(where).values(weekly_limit_usd=None, monthly_limit_usd=None))
                out(f"{user['email']} is back on the plan's limits.")
            else:
                values = {}
                if args.weekly is not None:
                    values["weekly_limit_usd"] = args.weekly
                if args.monthly is not None:
                    values["monthly_limit_usd"] = args.monthly
                if not values:
                    sys.exit("Give --weekly, --monthly or --clear.")
                db.execute(update(users).where(where).values(**values))
                out(f"{user['email']}: limits set to {values}.")
        elif args.command in ("block", "unblock"):
            db.execute(update(users).where(where).values(blocked=args.command == "block"))
            out(f"{user['email']} is {'blocked' if args.command == 'block' else 'active'}.")
        elif args.command == "set-password":
            db.execute(update(users).where(where).values(password_hash=hash_password(_ask_password())))
            db.execute(delete(sessions).where(sessions.c.user_id == user["id"]))
            out(f"Password changed; {user['email']} must sign in again.")


def add_user(argv_email: str, plan: str | None, name: str, settings: Settings, out=print) -> None:
    email = argv_email.strip().lower()
    if not EMAIL.match(email):
        sys.exit("That does not look like an email address.")
    plan = plan or settings.default_plan
    if plan not in settings.plans:
        sys.exit(f"No plan named {plan}. Plans: {', '.join(settings.plans)}")
    engine = make_engine(settings.database_url)
    with engine.begin() as db:
        if db.execute(select(users.c.id).where(users.c.email == email)).first():
            sys.exit("There is already an account with that email.")
        db.execute(
            insert(users).values(
                email=email,
                name=name[:80],
                password_hash=hash_password(_ask_password()),
                plan=plan,
                blocked=False,
                created_at=datetime.now(timezone.utc),
                signup_ip="",
            )
        )
    out(f"Created {email} on the {plan} plan.")


def main() -> None:
    try:
        settings = load()
    except ConfigError as error:
        sys.exit(str(error))
    run(sys.argv[1:], settings)


if __name__ == "__main__":
    main()
