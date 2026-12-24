"""Ask Gee on the learner's computer: where the sign-in is kept and what the server answers."""
import json
import os
import stat

import pytest

from koolgee import gee

pytest_plugins = ["pytest_jupyter.jupyter_server"]


@pytest.fixture
def jp_server_config():
    return {"ServerApp": {"jpserver_extensions": {"koolgee": True}}}


@pytest.fixture
def gee_home(tmp_path, monkeypatch):
    monkeypatch.setenv("KOOLGEE_HOME", str(tmp_path))
    monkeypatch.setenv("KOOLGEE_GEE_URL", "https://gee.example.test/")
    return tmp_path


def test_service_url_comes_from_the_environment(gee_home, monkeypatch):
    assert gee.service_url() == "https://gee.example.test"
    monkeypatch.delenv("KOOLGEE_GEE_URL")
    assert gee.service_url() == gee.DEFAULT_SERVICE_URL


def test_token_is_kept_for_the_service_it_came_from(gee_home, monkeypatch):
    assert gee.read_token() == ""
    gee.write_token("secret-token")
    saved = json.loads((gee_home / gee.ACCOUNT_FILE).read_text(encoding="utf-8"))
    assert saved == {"service": "https://gee.example.test", "token": "secret-token"}
    assert gee.read_token() == "secret-token"
    # Another service must never be sent this one's token.
    monkeypatch.setenv("KOOLGEE_GEE_URL", "https://other.example.test")
    assert gee.read_token() == ""
    monkeypatch.setenv("KOOLGEE_GEE_URL", "https://gee.example.test")
    gee.forget_token()
    assert gee.read_token() == ""
    gee.forget_token()  # nothing to forget is fine


def test_the_saved_sign_in_is_for_this_user_only(gee_home):
    file = gee_home / gee.ACCOUNT_FILE
    # A file an older version left open to others, with more in it than the new one.
    file.write_text("x" * 500, encoding="utf-8")
    file.chmod(0o644)
    gee.write_token("t")
    assert json.loads(file.read_text(encoding="utf-8"))["token"] == "t"
    if os.name == "posix":
        assert stat.S_IMODE(file.stat().st_mode) == 0o600


def test_a_damaged_account_file_reads_as_signed_out(gee_home):
    (gee_home / gee.ACCOUNT_FILE).write_text("not json", encoding="utf-8")
    assert gee.read_token() == ""
    (gee_home / gee.ACCOUNT_FILE).write_text('["a list"]', encoding="utf-8")
    assert gee.read_token() == ""


def test_routes():
    paths = [path for path, _ in gee.gee_routes("/base/")]
    assert paths == [f"/base/koolgee/gee/{name}" for name in ("status", "signup", "login", "logout", "chat")]


async def test_status_says_not_set_up_without_a_service(jp_fetch, tmp_path, monkeypatch):
    monkeypatch.setenv("KOOLGEE_HOME", str(tmp_path))
    monkeypatch.delenv("KOOLGEE_GEE_URL", raising=False)
    monkeypatch.setattr(gee, "DEFAULT_SERVICE_URL", "")
    response = await jp_fetch("koolgee", "gee", "status")
    assert json.loads(response.body) == {"configured": False, "signedIn": False}


async def test_status_says_signed_out_without_a_token(jp_fetch, gee_home):
    response = await jp_fetch("koolgee", "gee", "status")
    assert json.loads(response.body) == {"configured": True, "signedIn": False}


async def test_chat_needs_a_sign_in(jp_fetch, gee_home):
    from tornado.httpclient import HTTPClientError

    with pytest.raises(HTTPClientError) as error:
        await jp_fetch("koolgee", "gee", "chat", method="POST", body="{}")
    assert error.value.code == 401
