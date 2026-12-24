"""The HTTP API koolGee talks to.

    POST /v1/signup   {email, password, name?, code?}  -> {token, ...account}
    POST /v1/login    {email, password}                -> {token, ...account}
    POST /v1/logout
    GET  /v1/me                                        -> account, allowance, models
    POST /v1/chat     {model, messages}                -> a stream of events (text/event-stream)

Every call but the first two needs `Authorization: Bearer <token>`.
Run it with:  uvicorn koolgee_service.app:app
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from collections import Counter
from typing import Any, AsyncIterator

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse

from . import __version__
from .auth import Accounts, AuthError
from .config import Settings, load
from .db import make_engine
from .prompt import SYSTEM, TOOL_NAMES, TOOLS
from .providers import Provider, ProviderError, build
from .usage import Ledger, LimitReached, Tokens

log = logging.getLogger("koolgee_service")

MAX_MESSAGES = 400
MAX_BLOCKS = 64


class BadRequest(Exception):
    pass


def clean_messages(messages: Any, max_chars: int) -> list[dict]:
    """Check the conversation the app sent and keep only the fields we know."""
    if not isinstance(messages, list) or not messages:
        raise BadRequest("`messages` must be a list with at least one message")
    if len(messages) > MAX_MESSAGES:
        raise BadRequest("This chat has grown too long. Start a new chat.")
    if len(json.dumps(messages)) > max_chars:
        raise BadRequest("This chat has grown too long. Start a new chat.")
    out: list[dict] = []
    for i, message in enumerate(messages):
        if not isinstance(message, dict) or message.get("role") not in ("user", "assistant"):
            raise BadRequest(f"messages[{i}]: `role` must be user or assistant")
        role = message["role"]
        if (i == 0 and role != "user") or (out and out[-1]["role"] == role):
            raise BadRequest("messages must start with the user and take turns")
        blocks = message.get("content")
        if not isinstance(blocks, list) or not blocks or len(blocks) > MAX_BLOCKS:
            raise BadRequest(f"messages[{i}]: `content` must be a list of blocks")
        kept: list[dict] = []
        for block in blocks:
            kind = block.get("type") if isinstance(block, dict) else None
            if kind == "text" and isinstance(block.get("text"), str):
                kept.append({"type": "text", "text": block["text"]})
            elif (
                kind == "tool_use"
                and role == "assistant"
                and isinstance(block.get("id"), str)
                and block.get("name") in TOOL_NAMES
                and isinstance(block.get("input"), dict)
            ):
                kept.append({"type": "tool_use", "id": block["id"], "name": block["name"], "input": block["input"]})
            elif (
                kind == "tool_result"
                and role == "user"
                and isinstance(block.get("tool_use_id"), str)
                and isinstance(block.get("content"), str)
            ):
                kept.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": block["tool_use_id"],
                        "content": block["content"],
                        "is_error": bool(block.get("is_error")),
                    }
                )
            else:
                raise BadRequest(f"messages[{i}]: a block is not a text, tool_use or tool_result")
        entry: dict = {"role": role, "content": kept}
        raw = message.get("raw")
        if role == "assistant" and isinstance(raw, dict) and isinstance(raw.get("provider"), str) and "data" in raw:
            entry["raw"] = {"provider": raw["provider"], "data": raw["data"]}
        out.append(entry)
    if out[-1]["role"] != "user":
        raise BadRequest("the last message must be the user's")
    # Every tool call must be answered in the next message, and nothing else may be.
    for i, message in enumerate(out):
        if message["role"] != "assistant":
            continue
        asked = {b["id"] for b in message["content"] if b["type"] == "tool_use"}
        answered = {b["tool_use_id"] for b in out[i + 1]["content"] if b["type"] == "tool_result"}
        if asked != answered:
            raise BadRequest(f"messages[{i + 1}]: tool results do not match the tool calls before them")
    if any(b["type"] == "tool_result" for b in out[0]["content"]):
        raise BadRequest("messages[0]: a tool result with no tool call before it")
    return out


async def with_beats(source: AsyncIterator[dict], every: float) -> AsyncIterator[dict | None]:
    """`source`'s events, and a None whenever `every` seconds pass with nothing to send.

    The model can think, or write a long tool call, for minutes without a word for the
    learner. A line sent meanwhile keeps proxies from dropping the connection, and lets
    koolGee notice the learner pressed Stop, so the call ends instead of being paid for.
    """
    queue: asyncio.Queue = asyncio.Queue(maxsize=256)
    end = object()

    async def pump() -> None:
        try:
            async for event in source:
                await queue.put(event)
        except Exception as error:  # noqa: BLE001 - handed to the reader below
            await queue.put(error)
        else:
            await queue.put(end)

    task = asyncio.create_task(pump())
    getter: asyncio.Future | None = None
    try:
        while True:
            getter = getter or asyncio.ensure_future(queue.get())
            done, _ = await asyncio.wait({getter}, timeout=every)
            if not done:
                yield None
                continue
            item, getter = getter.result(), None
            if item is end:
                return
            if isinstance(item, Exception):
                raise item
            yield item
    finally:
        # Ending the pump ends the request to the AI service.
        if getter:
            getter.cancel()
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task


BEAT = b": keep-alive\n\n"


def sse(event: dict) -> bytes:
    return f"data: {json.dumps(event, separators=(',', ':'))}\n\n".encode()


def create_app(
    settings: Settings | None = None, providers: dict[str, Provider] | None = None, beat_seconds: float = 10.0
) -> FastAPI:
    settings = settings or load()
    engine = make_engine(settings.database_url)
    accounts = Accounts(engine, settings)
    ledger = Ledger(engine, settings)
    built: dict[str, Provider] = dict(providers or {})
    running: Counter[int] = Counter()

    app = FastAPI(title="Gee service", version=__version__, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings
    app.state.accounts = accounts
    app.state.ledger = ledger

    def provider_for(key: str) -> Provider:
        if key not in built:
            built[key] = build(settings.providers[key])
        return built[key]

    def fail(status: int, code: str, message: str, **extra) -> JSONResponse:
        return JSONResponse({"error": {"code": code, "message": message, **extra}}, status_code=status)

    @app.exception_handler(AuthError)
    async def _auth_error(_: Request, error: AuthError):
        return fail(error.status, error.code, error.message)

    def client_ip(request: Request) -> str:
        # X-Forwarded-For is written by whoever sends the request, so it is believed only
        # as far as our own proxies added to it: the address `proxies_in_front` from the right.
        hops = settings.proxies_in_front
        if hops > 0:
            chain = [part.strip() for part in request.headers.get("x-forwarded-for", "").split(",") if part.strip()]
            if len(chain) >= hops:
                return chain[-hops]
        return request.client.host if request.client else ""

    def token_of(request: Request) -> str:
        header = request.headers.get("authorization", "")
        return header[7:].strip() if header.lower().startswith("bearer ") else ""

    def signed_in(request: Request) -> dict:
        user = accounts.user_for(token_of(request))
        if not user:
            raise AuthError("signed_out", "Please sign in again.", 401)
        return user

    def account(user: dict) -> dict:
        plan = settings.plan(user["plan"])
        models = settings.models_for(plan)
        default = settings.default_model if any(m.key == settings.default_model for m in models) else ""
        return {
            "user": {"email": user["email"], "name": user["name"], "plan": plan.key, "plan_label": plan.label},
            "blocked": bool(user["blocked"]),
            "allowance": ledger.allowance(user),
            "models": [{"key": m.key, "label": m.label, "provider": m.provider} for m in models],
            "default_model": default or (models[0].key if models else ""),
            "upgrade_url": settings.upgrade_url,
        }

    async def body_of(request: Request) -> dict:
        try:
            data = await request.json()
        except ValueError:
            data = None
        if not isinstance(data, dict):
            raise AuthError("bad_request", "The request was not understood.")
        return data

    def text(data: dict, name: str) -> str:
        value = data.get(name, "")
        return value if isinstance(value, str) else ""

    @app.get("/health")
    def health():
        return {"ok": True, "version": __version__}

    @app.post("/v1/signup")
    async def signup(request: Request):
        data = await body_of(request)
        user = accounts.signup(
            text(data, "email"), text(data, "password"), text(data, "name"), text(data, "code"), client_ip(request)
        )
        return {"token": accounts.new_token(user["id"]), **account(user)}

    @app.post("/v1/login")
    async def login(request: Request):
        data = await body_of(request)
        user = accounts.login(text(data, "email"), text(data, "password"), client_ip(request))
        return {"token": accounts.new_token(user["id"]), **account(user)}

    @app.post("/v1/logout")
    def logout(request: Request):
        accounts.logout(token_of(request))
        return {"ok": True}

    @app.get("/v1/me")
    def me(request: Request):
        return account(signed_in(request))

    @app.post("/v1/chat")
    async def chat(request: Request):
        user = signed_in(request)
        if user["blocked"]:
            return fail(403, "blocked", "This account has been paused. Contact the course team.")
        data = await body_of(request)
        plan = settings.plan(user["plan"])
        model = next((m for m in settings.models_for(plan) if m.key == data.get("model")), None)
        if not model:
            return fail(403, "model_not_allowed", "That model is not part of your plan.")
        try:
            messages = clean_messages(data.get("messages"), settings.max_request_chars)
        except BadRequest as error:
            return fail(400, "bad_request", str(error))
        try:
            ledger.check(user)
        except LimitReached as limit:
            words = {
                "week": "You have used this week's Ask Gee allowance.",
                "month": "You have used this month's Ask Gee allowance.",
                "service": "Ask Gee is resting until next month.",
            }[limit.window]
            return fail(
                402,
                "limit_reached",
                words,
                window=limit.window,
                resets_at=limit.resets_at.isoformat(),
                upgrade_url=settings.upgrade_url,
            )
        if running[user["id"]] >= settings.max_concurrent_per_user:
            return fail(429, "busy", "Gee is still answering your last question.")

        provider = provider_for(model.provider)

        async def events() -> AsyncIterator[bytes]:
            tokens = Tokens()
            recorded = False
            running[user["id"]] += 1
            try:
                stream = provider.stream(model, SYSTEM, TOOLS, messages, settings.max_output_tokens)
                # Closed as soon as this reply is, so a stopped call ends at the provider too.
                async with contextlib.aclosing(with_beats(stream, beat_seconds)) as beats:
                    async for event in beats:
                        if event is None:
                            yield BEAT
                            continue
                        kind = event["type"]
                        if kind == "tokens":
                            # The count so far (an estimate until the provider reports): what a
                            # call that is stopped or fails from here on is charged.
                            tokens = event["tokens"]
                        elif kind == "done":
                            tokens = event["tokens"]
                            cost = ledger.record(user["id"], model, tokens, "ok", event["stop"])
                            recorded = True
                            message = event["message"]
                            if not message["content"]:
                                # A turn with nothing in it cannot be sent back to any provider.
                                message["content"] = [{"type": "text", "text": ""}]
                            yield sse(
                                {
                                    "type": "message",
                                    "message": message,
                                    "stop": event["stop"],
                                    "usage": {
                                        "input_tokens": tokens.input + tokens.cache_read + tokens.cache_write,
                                        "output_tokens": tokens.output,
                                        "cost_usd": cost / 1_000_000,
                                    },
                                    "allowance": ledger.allowance(user),
                                }
                            )
                        else:
                            yield sse(event)
            except ProviderError as error:
                log.warning("provider %s failed: %s", model.provider, error.detail or error.message)
                ledger.record(user["id"], model, tokens, "error")
                recorded = True
                yield sse({"type": "error", "code": "provider_error", "message": error.message})
            except Exception:  # noqa: BLE001 - the stream must end with an event the app can show
                log.exception("chat failed")
                ledger.record(user["id"], model, tokens, "error")
                recorded = True
                yield sse({"type": "error", "code": "server_error", "message": "Something went wrong. Please try again."})
            finally:
                running[user["id"]] -= 1
                if not recorded:
                    # The learner stopped the reply: charge what was used up to here.
                    ledger.record(user["id"], model, tokens, "aborted")

        return StreamingResponse(
            events(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    return app


def __getattr__(name: str):
    # `uvicorn koolgee_service.app:app` builds the app on first use, so importing this
    # module (tests, the admin tool) does not need a config file.
    if name == "app":
        return create_app()
    raise AttributeError(name)
