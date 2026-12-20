"""Hidden files through the running server, including its direct `/files/` route."""
import pytest
from tornado.httpclient import HTTPClientError

pytest_plugins = ["pytest_jupyter.jupyter_server"]


@pytest.fixture
def jp_server_config():
    return {
        "ServerApp": {
            "contents_manager_class": "course_lab.contents.CourseContentsManager"
        }
    }


@pytest.fixture
def course(jp_root_dir):
    (jp_root_dir / ".git").mkdir()
    (jp_root_dir / ".git" / "config").write_text("[core]")
    (jp_root_dir / ".env").write_text("KEY=value")
    (jp_root_dir / "a.txt").write_text("hello")


@pytest.mark.parametrize("name", ["a.txt", ".env"])
async def test_shown_files_are_served(jp_fetch, course, name):
    assert (await jp_fetch("files", name)).code == 200
    assert (await jp_fetch("api", "contents", name)).code == 200


@pytest.mark.parametrize("route", [("files",), ("api", "contents")])
async def test_hidden_files_are_not_served(jp_fetch, course, route):
    with pytest.raises(HTTPClientError) as error:
        await jp_fetch(*route, ".git", "config")
    assert error.value.code == 404
