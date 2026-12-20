"""The arguments `course-lab` passes on to JupyterLab."""
import sys

import jupyterlab.labapp
import pytest

from course_lab.__main__ import main

COURSE_ARGS = [
    "--ServerApp.contents_manager_class=course_lab.contents.CourseContentsManager",
    "--ContentsManager.allow_hidden=True",
]


@pytest.fixture
def launch(monkeypatch):
    def run(*args):
        received = []
        monkeypatch.setattr(sys, "argv", ["course-lab", *args])
        monkeypatch.setattr(jupyterlab.labapp, "main", received.append)
        with pytest.raises(SystemExit):
            main()
        return received[0]

    return run


def test_no_arguments(launch):
    assert launch() == COURSE_ARGS


def test_folder_becomes_the_notebook_dir(launch):
    assert launch("my notebooks", "--port", "8899") == [
        *COURSE_ARGS,
        "--notebook-dir=my notebooks",
        "--port",
        "8899",
    ]


def test_options_are_passed_on(launch):
    assert launch("--no-browser") == [*COURSE_ARGS, "--no-browser"]


def test_jupyterlab_subcommands_are_untouched(launch):
    assert launch("paths", "--json") == ["paths", "--json"]
