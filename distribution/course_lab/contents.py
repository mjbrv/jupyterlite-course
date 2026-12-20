"""Contents manager that lists `.env` and `.venv` in the JupyterLab file browser.

Jupyter hides any name that starts with a dot. Course work needs those two
visible so the environment file and virtualenv folder appear in the sidebar.
Other hidden names (`.git`, `.ipynb_checkpoints`, …) stay hidden.
"""
from jupyter_server.services.contents.largefilemanager import AsyncLargeFileManager
from traitlets import default

# Shown even though the names start with a dot.
VISIBLE_HIDDEN = frozenset({".env", ".venv"})


class CourseContentsManager(AsyncLargeFileManager):
    """File manager used by Course Lab."""

    @default("allow_hidden")
    def _allow_hidden_default(self):
        # The server must be allowed to serve hidden paths, or `.env` / `.venv`
        # never reach the file browser.
        return True

    def should_list(self, name):
        if name in VISIBLE_HIDDEN:
            return super().should_list(name)
        if name.startswith("."):
            return False
        return super().should_list(name)
