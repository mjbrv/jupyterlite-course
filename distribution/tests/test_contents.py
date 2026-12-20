"""Which dot-files the Course Lab file browser shows."""
import asyncio

from course_lab.contents import CourseContentsManager


def listed(root):
    manager = CourseContentsManager(root_dir=str(root))
    model = asyncio.run(manager.get("", content=True, type="directory"))
    return {item["name"] for item in model["content"]}


def test_lists_env_files_but_no_other_hidden_names(tmp_path):
    (tmp_path / "lesson.ipynb").write_text('{"cells":[],"metadata":{},"nbformat":4,"nbformat_minor":5}')
    (tmp_path / ".env").write_text("KEY=value")
    (tmp_path / ".venv").mkdir()
    (tmp_path / ".git").mkdir()
    (tmp_path / ".ipynb_checkpoints").mkdir()
    (tmp_path / ".env.local").write_text("KEY=value")

    assert listed(tmp_path) == {"lesson.ipynb", ".env", ".venv"}


def test_keeps_jupyters_own_filters(tmp_path):
    (tmp_path / "__pycache__").mkdir()
    (tmp_path / "audio").mkdir()

    assert listed(tmp_path) == {"audio"}
