import inspect
import json
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from koolgee_service.app import BadRequest, clean_messages, create_app
from koolgee_service.auth import check_password, hash_password
from koolgee_service.config import ConfigError, parse
from koolgee_service.providers.anthropic_provider import request_args, to_anthropic
from koolgee_service.providers.mock import reply
from koolgee_service.providers.openai_compat import Assembler, to_openai, to_openai_tools
from koolgee_service.prompt import SYSTEM, TOOLS
from koolgee_service.usage import Tokens, month_start, next_month, week_start

CONFIG = {
    "service": {"default_plan": "free", "database_url": "sqlite://", "signups_per_ip_per_day": 0},
    "plans": {
        "free": {"weekly_usd": 0.01, "monthly_usd": 0.03, "models": ["mock"]},
        "plus": {"weekly_usd": 5, "monthly_usd": 15, "models": ["mock", "claude"]},
    },
    "providers": {"mock": {"kind": "mock"}, "anthropic": {"kind": "anthropic", "key_env": "NO_SUCH_KEY_SET"}},
    "models": {
        "mock": {"provider": "mock", "id": "mock-1", "input_usd": 3, "output_usd": 15},
        "claude": {"provider": "anthropic", "id": "claude-opus-5-6", "input_usd": 4, "output_usd": 20,
                   "cache_read_usd": 0.2, "effort": "medium", "refusal_fallback": True},
    },
}


def user_text(text):
    return {"role": "user", "content": [{"type": "text", "text": text}]}


@pytest.fixture
def client():
    return TestClient(create_app(parse(CONFIG)))


def signup(client, email="ada@example.com", password="correct horse"):
    response = client.post("/v1/signup", json={"email": email, "password": password, "name": "Ada"})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}


def events(response):
    return [json.loads(line[5:]) for line in response.text.splitlines() if line.startswith("data:")]


# ---- config and prices ----------------------------------------------------


def test_cost_is_tokens_times_price_rounded_up():
    model = parse(CONFIG).models["claude"]
    # 1000 in at $4/M, 500 out at $20/M, 2000 cached at $0.20/M, 100 written at $5/M
    assert model.cost_micros(1000, 500, 2000, 100) == 4000 + 10000 + 400 + 500
    assert model.cost_micros(1, 0) == 4
    assert parse(CONFIG).models["mock"].cache_read_usd == pytest.approx(0.3)


def test_config_rejects_unknown_names():
    bad = json.loads(json.dumps(CONFIG))
    bad["plans"]["free"]["models"] = ["nope"]
    with pytest.raises(ConfigError):
        parse(bad)


def test_models_without_a_key_are_left_out():
    settings = parse(CONFIG)
    assert [m.key for m in settings.models_for(settings.plans["plus"])] == ["mock"]


def test_windows():
    at = datetime(2026, 12, 23, 15, 30, tzinfo=timezone.utc)  # a Wednesday
    assert week_start(at) == datetime(2026, 12, 21, tzinfo=timezone.utc)
    assert month_start(at) == datetime(2026, 12, 1, tzinfo=timezone.utc)
    assert next_month(at) == datetime(2027, 1, 1, tzinfo=timezone.utc)


# ---- accounts ---------------------------------------------------------------


def test_password_hashing():
    stored = hash_password("s3cret-pass")
    assert check_password("s3cret-pass", stored)
    assert not check_password("other", stored)
    assert not check_password("x", "garbage")


def test_signup_login_me_logout(client):
    headers = signup(client)
    me = client.get("/v1/me", headers=headers).json()
    assert me["user"] == {"email": "ada@example.com", "name": "Ada", "plan": "free", "plan_label": "Free"}
    assert me["models"] == [{"key": "mock", "label": "mock", "provider": "mock"}]
    assert me["allowance"]["week"]["limit_usd"] == 0.01

    assert client.post("/v1/signup", json={"email": "ADA@example.com", "password": "another one"}).status_code == 409
    assert client.post("/v1/signup", json={"email": "nope", "password": "long enough"}).json()["error"]["code"] == "bad_email"
    assert client.post("/v1/signup", json={"email": "b@example.com", "password": "short"}).json()["error"]["code"] == "weak_password"

    assert client.post("/v1/login", json={"email": "ada@example.com", "password": "wrong"}).status_code == 401
    again = client.post("/v1/login", json={"email": "Ada@Example.com", "password": "correct horse"})
    assert again.status_code == 200

    client.post("/v1/logout", headers=headers)
    assert client.get("/v1/me", headers=headers).status_code == 401
    assert client.get("/v1/me").status_code == 401


def test_signup_code_and_closed_signup():
    config = json.loads(json.dumps(CONFIG))
    config["service"]["signup_code"] = "LEARN"
    c = TestClient(create_app(parse(config)))
    assert c.post("/v1/signup", json={"email": "a@example.com", "password": "long enough"}).status_code == 403
    assert c.post("/v1/signup", json={"email": "a@example.com", "password": "long enough", "code": "LEARN"}).status_code == 200
    config["service"]["open_signup"] = False
    c = TestClient(create_app(parse(config)))
    assert c.post("/v1/signup", json={"email": "a@example.com", "password": "long enough", "code": "LEARN"}).json()["error"]["code"] == "signup_closed"


# ---- chat -------------------------------------------------------------------


def test_chat_streams_records_cost_and_reports_allowance(client):
    headers = signup(client)
    response = client.post("/v1/chat", headers=headers, json={"model": "mock", "messages": [user_text("hello there")]})
    assert response.status_code == 200
    got = events(response)
    assert got[0]["type"] == "text"
    final = got[-1]
    assert final["type"] == "message" and final["stop"] == "end"
    assert "hello there" in final["message"]["content"][0]["text"]
    assert final["usage"]["cost_usd"] > 0
    assert final["allowance"]["week"]["used_usd"] == pytest.approx(final["usage"]["cost_usd"])
    assert client.get("/v1/me", headers=headers).json()["allowance"]["month"]["used_usd"] > 0


def test_chat_tool_call_then_result(client):
    headers = signup(client)
    first = events(client.post("/v1/chat", headers=headers, json={"model": "mock", "messages": [user_text("what files are here")]}))
    final = first[-1]
    assert final["stop"] == "tool_use"
    call = final["message"]["content"][0]
    assert call["name"] == "list_files"
    assert any(e["type"] == "tool_start" for e in first)
    messages = [
        user_text("what files are here"),
        final["message"],
        {"role": "user", "content": [{"type": "tool_result", "tool_use_id": call["id"], "content": "lesson-01.ipynb"}]},
    ]
    second = events(client.post("/v1/chat", headers=headers, json={"model": "mock", "messages": messages}))
    assert "lesson-01.ipynb" in second[-1]["message"]["content"][0]["text"]


def test_chat_is_refused_once_the_allowance_is_used(client):
    headers = signup(client)
    ledger, settings = client.app.state.ledger, client.app.state.settings
    user = client.app.state.accounts.login("ada@example.com", "correct horse")
    # $0.012 of use against a $0.01 week.
    ledger.record(user["id"], settings.models["mock"], Tokens(input=4000))
    response = client.post("/v1/chat", headers=headers, json={"model": "mock", "messages": [user_text("hi")]})
    assert response.status_code == 402
    error = response.json()["error"]
    assert error["code"] == "limit_reached" and error["window"] == "week" and error["resets_at"]


def test_own_limits_plan_change_and_block(client):
    from sqlalchemy import update
    from koolgee_service.db import users

    headers = signup(client)
    accounts, ledger, settings = client.app.state.accounts, client.app.state.ledger, client.app.state.settings
    user = accounts.login("ada@example.com", "correct horse")
    ledger.record(user["id"], settings.models["mock"], Tokens(input=4000))
    body = {"model": "mock", "messages": [user_text("hi")]}
    assert client.post("/v1/chat", headers=headers, json=body).status_code == 402
    with accounts.engine.begin() as db:
        db.execute(update(users).values(weekly_limit_usd=1.0, monthly_limit_usd=1.0))
    assert client.post("/v1/chat", headers=headers, json=body).status_code == 200
    with accounts.engine.begin() as db:
        db.execute(update(users).values(blocked=True))
    assert client.post("/v1/chat", headers=headers, json=body).json()["error"]["code"] == "blocked"


def test_global_budget_stops_everyone():
    config = json.loads(json.dumps(CONFIG))
    config["service"]["global_monthly_budget_usd"] = 0.001
    c = TestClient(create_app(parse(config)))
    headers = signup(c)
    body = {"model": "mock", "messages": [user_text("hi")]}
    assert c.post("/v1/chat", headers=headers, json=body).status_code == 200
    response = c.post("/v1/chat", headers=signup(c, "bob@example.com"), json=body)
    assert response.status_code == 402 and response.json()["error"]["window"] == "service"


def test_chat_refuses_models_outside_the_plan_and_bad_messages(client):
    headers = signup(client)
    assert client.post("/v1/chat", headers=headers, json={"model": "claude", "messages": [user_text("hi")]}).status_code == 403
    assert client.post("/v1/chat", headers=headers, json={"model": "mock", "messages": []}).status_code == 400
    assert client.post("/v1/chat", json={"model": "mock", "messages": [user_text("hi")]}).status_code == 401


def test_clean_messages():
    call = {"type": "tool_use", "id": "t1", "name": "read_cells", "input": {"cell_ids": ["a"]}}
    good = [
        user_text("hi"),
        {"role": "assistant", "content": [call], "raw": {"provider": "x", "data": [1]}, "junk": 1},
        {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t1", "content": "ok", "extra": 1}]},
    ]
    cleaned = clean_messages(good, 10_000)
    assert cleaned[1] == {"role": "assistant", "content": [call], "raw": {"provider": "x", "data": [1]}}
    assert cleaned[2]["content"][0] == {"type": "tool_result", "tool_use_id": "t1", "content": "ok", "is_error": False}
    for bad in (
        [{"role": "system", "content": [{"type": "text", "text": "x"}]}],
        [user_text("a"), user_text("b")],
        good[:2],  # ends on the assistant
        [user_text("hi"), {"role": "assistant", "content": [call]}, user_text("no result")],
        [user_text("hi"), {"role": "assistant", "content": [{**call, "name": "rm_rf"}]}, good[2]],
        [{"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t1", "content": "ok"}]}],
    ):
        with pytest.raises(BadRequest):
            clean_messages(bad, 10_000)
    with pytest.raises(BadRequest):
        clean_messages([user_text("x" * 500)], 100)


# ---- providers --------------------------------------------------------------

CONVERSATION = [
    user_text("fix it"),
    {
        "role": "assistant",
        "content": [
            {"type": "text", "text": "On it."},
            {"type": "tool_use", "id": "t1", "name": "edit_cell", "input": {"cell_id": "a", "new_source": "x", "summary": "s"}},
        ],
        "raw": {"provider": "anthropic", "data": [{"type": "thinking", "thinking": "", "signature": "sig"}, {"type": "text", "text": "On it."}]},
    },
    {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t1", "content": "rejected", "is_error": True}]},
]


def test_anthropic_gets_its_own_turns_back_unchanged():
    out = to_anthropic(CONVERSATION)
    assert out[1]["content"] == CONVERSATION[1]["raw"]["data"]
    assert out[2]["content"][0] == {"type": "tool_result", "tool_use_id": "t1", "content": "rejected", "is_error": True}


def test_anthropic_request_matches_the_sdk():
    import anthropic

    model = parse(CONFIG).models["claude"]
    args = request_args(model, SYSTEM, TOOLS, CONVERSATION, 8000)
    accepted = inspect.signature(anthropic.AsyncAnthropic(api_key="x").beta.messages.stream).parameters
    assert set(args) <= set(accepted)
    assert args["fallbacks"] == "default" and args["output_config"] == {"effort": "medium"}
    assert all(tool["eager_input_streaming"] for tool in args["tools"])


def test_openai_shape_from_another_providers_turns():
    out = to_openai("openai", "SYS", CONVERSATION)
    assert out[0] == {"role": "system", "content": "SYS"}
    assert out[2]["tool_calls"][0]["function"] == {
        "name": "edit_cell",
        "arguments": json.dumps({"cell_id": "a", "new_source": "x", "summary": "s"}),
    }
    assert out[3] == {"role": "tool", "tool_call_id": "t1", "content": "Error: rejected"}
    tools = to_openai_tools(TOOLS)
    assert tools[0]["type"] == "function" and tools[0]["function"]["parameters"]["type"] == "object"


def test_openai_stream_is_put_back_together():
    a = Assembler()
    chunks = [
        {"choices": [{"delta": {"role": "assistant", "content": "Hi "}}]},
        {"choices": [{"delta": {"content": "there"}}]},
        {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "call_1", "type": "function", "function": {"name": "read_cells", "arguments": ""}}]}}]},
        {"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {"arguments": "{\"cell_ids\":"}}]}}]},
        {"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {"arguments": "[\"a\"]}"}}]}}]},
        {"choices": [{"delta": {}, "finish_reason": "tool_calls"}]},
        {"choices": [], "usage": {"prompt_tokens": 120, "completion_tokens": 30, "prompt_tokens_details": {"cached_tokens": 100}}},
    ]
    seen = [e for chunk in chunks for e in a.feed(chunk)]
    assert [e["type"] for e in seen] == ["text", "text", "tool_start"]
    done = a.done("openai")
    assert done["stop"] == "tool_use"
    assert done["message"]["content"] == [
        {"type": "text", "text": "Hi there"},
        {"type": "tool_use", "id": "call_1", "name": "read_cells", "input": {"cell_ids": ["a"]}},
    ]
    assert done["tokens"] == Tokens(input=20, output=30, cache_read=100)
    # The provider's own copy goes back as it came.
    assert to_openai("openai", "S", [user_text("q"), done["message"]])[2] == done["message"]["raw"]["data"]


def test_gemini_style_calls_keep_their_extra_fields():
    a = Assembler()
    a.feed({"choices": [{"delta": {"tool_calls": [
        {"function": {"name": "list_files", "arguments": "{\"path\":\"\"}"}, "extra_content": {"google": {"thought_signature": "abc"}}},
        {"function": {"name": "list_variables", "arguments": "{}"}},
    ]}, "finish_reason": "stop"}]})
    done = a.done("gemini")
    assert done["stop"] == "tool_use"
    assert [b["name"] for b in done["message"]["content"]] == ["list_files", "list_variables"]
    calls = done["message"]["raw"]["data"]["tool_calls"]
    assert calls[0]["extra_content"] == {"google": {"thought_signature": "abc"}}
    assert calls[0]["id"] and calls[0]["id"] != calls[1]["id"]


def test_a_cut_off_tool_call_is_not_run():
    a = Assembler()
    a.feed({"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "c", "function": {"name": "edit_cell", "arguments": "{\"cell_id\": \"a"}}]}, "finish_reason": "length"}]})
    assert a.done("openai")["stop"] == "max_tokens"


def test_mock_edits_the_attached_cell():
    text = (
        '<notebook_context>\n<notebook path="a.ipynb">\n<cell number="1" id="c1" type="code">x = 1</cell>\n</notebook>\n'
        '<attached_cell number="2" id="c2" type="code">\n<source>\nprint(1)\nprint(2)\n</source>\n</attached_cell>\n'
        "</notebook_context>\n\nfix this cell"
    )
    call = reply([user_text(text)])[1]
    assert call["name"] == "edit_cell" and call["input"]["cell_id"] == "c2"
    assert call["input"]["new_source"] == "# Tidied by Gee\nprint(1)\nprint(2)  # checked by Gee"
