"""Contents manager that lists `.env` and `.venv` in the JupyterLab file browser.

Jupyter hides any name that starts with a dot. Course work needs those two
visible so the environment file and virtualenv folder appear in the sidebar.

Showing them means turning on Jupyter's `allow_hidden`, which switches off all of
its hidden-file checks. This class puts them back for everything else: other
hidden names (`.git`, `.ipynb_checkpoints`, …) are not listed, opened, or created.
"""
import os
from pathlib import Path

from jupyter_core.paths import is_file_hidden
from jupyter_server.base.handlers import AuthenticatedFileHandler
from jupyter_server.services.contents.largefilemanager import AsyncLargeFileManager
from tornado import web
from traitlets import default

# Shown even though the names start with a dot.
VISIBLE_HIDDEN = frozenset({".env", ".venv"})


def has_hidden_name(name: str) -> bool:
    return name.startswith(".") and name not in VISIBLE_HIDDEN


class CourseFilesHandler(AuthenticatedFileHandler):
    """Serves `/files/…`, which reads from disk without asking the contents manager."""

    def validate_absolute_path(self, root, absolute_path):
        path = super().validate_absolute_path(root, absolute_path)
        if path is not None and self.contents_manager.is_blocked(path):
            raise web.HTTPError(404)
        return path


class CourseContentsManager(AsyncLargeFileManager):
    """File manager used by Course Lab."""

    @default("allow_hidden")
    def _allow_hidden_default(self):
        # The server must be allowed to serve hidden paths, or `.env` / `.venv`
        # never reach the file browser.
        return True

    @default("files_handler_class")
    def _files_handler_class_default(self):
        return CourseFilesHandler

    def is_blocked(self, os_path):
        """Is this file hidden, or inside a hidden folder, and not one we show?"""
        # Checked on the real path: an API path may hide a separator in a name.
        path = Path(os.path.normpath(os_path))
        root = Path(os.path.abspath(self.root_dir))
        if path == root:
            return False
        parts = path.relative_to(root).parts
        if any(has_hidden_name(part) for part in parts):
            return True
        # Windows and macOS can also hide a file without a dot in its name.
        return parts[-1] not in VISIBLE_HIDDEN and is_file_hidden(str(path))

    def _refuse_blocked(self, path):
        if self.is_blocked(self._get_os_path(path)):
            raise web.HTTPError(404, f"file or directory does not exist: {path!r}")

    def _refuse_hidden_name(self, path):
        """A file given a hidden name would vanish from the sidebar, so say no."""
        if self.is_blocked(self._get_os_path(path)):
            name = path.strip("/").rsplit("/", 1)[-1]
            raise web.HTTPError(
                400, f"Course Lab hides {name!r}, so it can't be saved under that name."
            )

    def should_list(self, name):
        return not has_hidden_name(name) and super().should_list(name)

    async def _dir_model(self, path, content=True):
        model = await super()._dir_model(path, content)
        if content:
            model["content"] = [
                item
                for item in model["content"]
                if not self.is_blocked(self._get_os_path(item["path"]))
            ]
        return model

    async def get(self, path, content=True, **kwargs):
        # Listing a folder asks for each entry without content; _dir_model filters those.
        if content:
            self._refuse_blocked(path)
        return await super().get(path, content=content, **kwargs)

    async def save(self, model, path=""):
        self._refuse_hidden_name(path)
        return await super().save(model, path)

    async def rename_file(self, old_path, new_path):
        self._refuse_blocked(old_path)
        self._refuse_hidden_name(new_path)
        return await super().rename_file(old_path, new_path)

    async def delete_file(self, path):
        self._refuse_blocked(path)
        return await super().delete_file(path)

    async def copy(self, from_path, to_path=None):
        self._refuse_blocked(from_path)
        return await super().copy(from_path, to_path)
