"""Which hidden files Course Lab shows, opens and creates."""
import asyncio
import ctypes
import sys

import pytest
from tornado import web

from course_lab.contents import CourseContentsManager

TEXT = {"type": "file", "format": "text", "content": "hello"}


@pytest.fixture
def manager(tmp_path):
    (tmp_path / "notes.txt").write_text("notes")
    (tmp_path / "audio").mkdir()
    (tmp_path / ".env").write_text("KEY=value")
    (tmp_path / ".env.local").write_text("KEY=value")
    (tmp_path / ".venv").mkdir()
    (tmp_path / ".venv" / "pyvenv.cfg").write_text("home = x")
    (tmp_path / ".git").mkdir()
    (tmp_path / ".git" / "config").write_text("[core]")
    (tmp_path / ".ipynb_checkpoints").mkdir()
    (tmp_path / "__pycache__").mkdir()
    return CourseContentsManager(root_dir=str(tmp_path))


def run(coroutine):
    return asyncio.run(coroutine)


def listed(manager, path=""):
    model = run(manager.get(path, content=True, type="directory"))
    return {item["name"] for item in model["content"]}


def status(coroutine):
    with pytest.raises(web.HTTPError) as error:
        run(coroutine)
    return error.value.status_code


def test_lists_env_files_but_no_other_hidden_names(manager):
    assert listed(manager) == {"notes.txt", "audio", ".env", ".venv"}


def test_the_shown_hidden_files_work_normally(manager, tmp_path):
    assert run(manager.get(".env"))["content"] == "KEY=value"
    assert listed(manager, ".venv") == {"pyvenv.cfg"}
    run(manager.save(dict(TEXT), ".env"))
    assert (tmp_path / ".env").read_text() == "hello"


@pytest.mark.parametrize("path", [".git", ".git/config", ".env.local", "/.git/config"])
def test_other_hidden_files_cannot_be_read_or_changed(manager, tmp_path, path):
    assert status(manager.get(path)) == 404
    assert status(manager.delete_file(path)) == 404
    assert status(manager.rename_file(path, "seen.txt")) == 404
    assert status(manager.copy(path)) == 404
    assert (tmp_path / ".git" / "config").read_text() == "[core]"
    assert (tmp_path / ".env.local").exists()


def test_a_file_cannot_be_given_a_name_that_makes_it_vanish(manager, tmp_path):
    assert status(manager.rename_file("notes.txt", ".notes.txt")) == 400
    assert status(manager.save(dict(TEXT), ".new.txt")) == 400
    assert status(manager.save({**TEXT, "chunk": 1}, ".upload.txt")) == 400
    assert (tmp_path / "notes.txt").read_text() == "notes"
    assert not (tmp_path / ".new.txt").exists()
    assert not (tmp_path / ".upload.txt").exists()


def test_ordinary_files_can_still_be_renamed_copied_and_deleted(manager, tmp_path):
    run(manager.rename_file("notes.txt", "audio/moved.txt"))
    run(manager.copy("audio/moved.txt", "audio"))
    assert len(listed(manager, "audio")) == 2
    manager.delete_to_trash = False
    run(manager.delete_file("audio/moved.txt"))
    assert not (tmp_path / "audio" / "moved.txt").exists()


def test_a_course_folder_inside_a_hidden_folder_works(tmp_path):
    root = tmp_path / ".courses" / "one"
    root.mkdir(parents=True)
    (root / "a.txt").write_text("a")
    assert listed(CourseContentsManager(root_dir=str(root))) == {"a.txt"}


@pytest.mark.skipif(sys.platform != "win32", reason="Windows hidden attribute")
def test_files_windows_marks_as_hidden_stay_hidden(manager, tmp_path):
    for name in ("desktop.ini", ".env"):
        path = tmp_path / name
        path.touch()
        assert ctypes.windll.kernel32.SetFileAttributesW(str(path), 2)
    assert listed(manager) == {"notes.txt", "audio", ".env", ".venv"}
    assert status(manager.get("desktop.ini")) == 404
