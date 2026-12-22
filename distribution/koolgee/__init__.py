"""koolGee: JupyterLab with the Course Kit, your branding and default settings.

The file browser lists `.env` and `.venv` so those course files are visible
in the sidebar. As a Jupyter server extension, koolgee also answers the app's
"is there a newer version?" question (see `handlers.py`).
"""

__version__ = "0.3.0"


def _jupyter_server_extension_points():
    return [{"module": "koolgee"}]


def _load_jupyter_server_extension(server_app):
    from .handlers import setup_handlers

    setup_handlers(server_app.web_app)
