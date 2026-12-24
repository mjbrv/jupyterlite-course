"""Accounts: sign up, sign in, and the token that keeps a learner signed in."""
from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import time
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, insert, select
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError

from .config import Settings
from .db import sessions, users

EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,185}\.[^@\s.]{2,}$")
MIN_PASSWORD = 8
MAX_PASSWORD = 200
_SCRYPT = {"n": 2**14, "r": 8, "p": 1, "dklen": 32}


class AuthError(Exception):
    """A problem the learner can fix; `code` is for the app, the message is for them."""

    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


def now() -> datetime:
    return datetime.now(timezone.utc)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, **_SCRYPT)
    return f"scrypt${salt.hex()}${digest.hex()}"


def check_password(password: str, stored: str) -> bool:
    try:
        scheme, salt, digest = stored.split("$")
        if scheme != "scrypt":
            return False
        got = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), **_SCRYPT)
        return hmac.compare_digest(got, bytes.fromhex(digest))
    except (ValueError, TypeError):
        return False


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class Throttle:
    """At most `limit` tries per `window` seconds for one key; kept in memory."""

    # Past this many keys, the ones whose tries have all aged out are dropped.
    SWEEP_AT = 2000

    def __init__(self, limit: int, window: float):
        self.limit = limit
        self.window = window
        self._hits: dict[str, list[float]] = {}
        self._sweep_at = self.SWEEP_AT

    def _recent(self, key: str) -> list[float]:
        cutoff = time.monotonic() - self.window
        hits = [t for t in self._hits.get(key, []) if t > cutoff]
        if hits:
            self._hits[key] = hits
        else:
            self._hits.pop(key, None)
        return hits

    def blocked(self, key: str) -> bool:
        return len(self._recent(key)) >= self.limit

    def hit(self, key: str) -> None:
        self._hits.setdefault(key, []).append(time.monotonic())
        if len(self._hits) >= self._sweep_at:
            for old in list(self._hits):
                self._recent(old)
            # Still crowded with live keys: wait until it has grown again before the next sweep.
            self._sweep_at = max(self.SWEEP_AT, 2 * len(self._hits))

    def clear(self, key: str) -> None:
        self._hits.pop(key, None)


class Accounts:
    def __init__(self, engine: Engine, settings: Settings):
        self.engine = engine
        self.settings = settings
        # Wrong passwords are counted three ways. A caller hammering one account is stopped
        # without locking its owner out (they come from another address); one address trying
        # many accounts is stopped; and many addresses on one account are slowed down.
        self.pair_throttle = Throttle(limit=8, window=15 * 60)
        self.ip_throttle = Throttle(limit=30, window=15 * 60)
        self.email_throttle = Throttle(limit=50, window=15 * 60)
        # Checked against when there is no such account, so both cases take as long.
        self._no_account = hash_password(secrets.token_urlsafe(16))

    # ---- sign up -------------------------------------------------------

    def signup(self, email: str, password: str, name: str = "", code: str = "", ip: str = "") -> dict:
        s = self.settings
        if not s.open_signup:
            raise AuthError("signup_closed", "Sign-up is closed at the moment.", 403)
        if s.signup_code and not hmac.compare_digest(code.strip(), s.signup_code):
            raise AuthError("bad_code", "That sign-up code is not right.", 403)
        email = email.strip().lower()
        if not EMAIL.match(email):
            raise AuthError("bad_email", "That does not look like an email address.")
        if not (MIN_PASSWORD <= len(password) <= MAX_PASSWORD):
            raise AuthError("weak_password", f"Use a password of at least {MIN_PASSWORD} characters.")
        with self.engine.begin() as db:
            if ip and s.signups_per_ip_per_day > 0:
                since = now() - timedelta(days=1)
                made = db.execute(
                    select(func.count()).select_from(users).where(
                        users.c.signup_ip == ip, users.c.created_at >= since
                    )
                ).scalar_one()
                if made >= s.signups_per_ip_per_day:
                    raise AuthError(
                        "too_many_signups", "Too many new accounts from here today. Try again tomorrow.", 429
                    )
            try:
                user_id = db.execute(
                    insert(users).values(
                        email=email,
                        name=name.strip()[:80],
                        password_hash=hash_password(password),
                        plan=s.default_plan,
                        blocked=False,
                        created_at=now(),
                        signup_ip=ip[:64],
                    )
                ).inserted_primary_key[0]
            except IntegrityError:
                raise AuthError(
                    "email_taken", "There is already an account with that email. Sign in instead.", 409
                ) from None
        return self.get(user_id)

    # ---- sign in -------------------------------------------------------

    def login(self, email: str, password: str, ip: str = "") -> dict:
        # The stored column holds 254 characters; a longer "email" is no account's.
        email = email.strip().lower()[:254]
        pair = f"{ip}|{email}"
        if (
            self.pair_throttle.blocked(pair)
            or (ip and self.ip_throttle.blocked(ip))
            or self.email_throttle.blocked(email)
        ):
            raise AuthError("too_many_tries", "Too many tries. Wait a few minutes and try again.", 429)
        with self.engine.connect() as db:
            row = db.execute(select(users).where(users.c.email == email)).mappings().first()
        stored = row["password_hash"] if row else self._no_account
        if not check_password(password, stored) or not row:
            self.pair_throttle.hit(pair)
            self.email_throttle.hit(email)
            if ip:
                self.ip_throttle.hit(ip)
            raise AuthError("bad_login", "That email and password do not match.", 401)
        self.pair_throttle.clear(pair)
        return dict(row)

    def new_token(self, user_id: int) -> str:
        token = secrets.token_urlsafe(32)
        with self.engine.begin() as db:
            db.execute(delete(sessions).where(sessions.c.expires_at < now()))
            db.execute(
                insert(sessions).values(
                    token_hash=_token_hash(token),
                    user_id=user_id,
                    created_at=now(),
                    expires_at=now() + timedelta(days=self.settings.session_days),
                )
            )
        return token

    def user_for(self, token: str) -> dict | None:
        if not token:
            return None
        with self.engine.connect() as db:
            row = db.execute(
                select(users)
                .join(sessions, sessions.c.user_id == users.c.id)
                .where(sessions.c.token_hash == _token_hash(token), sessions.c.expires_at > now())
            ).mappings().first()
        return dict(row) if row else None

    def logout(self, token: str) -> None:
        with self.engine.begin() as db:
            db.execute(delete(sessions).where(sessions.c.token_hash == _token_hash(token)))

    def get(self, user_id: int) -> dict:
        with self.engine.connect() as db:
            return dict(db.execute(select(users).where(users.c.id == user_id)).mappings().one())
