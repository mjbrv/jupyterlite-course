"""Start koolGee: `koolgee [folder] [any jupyter lab options]`.

`koolgee <subcommand>` (build, paths, workspaces, ...) works like `jupyter lab <subcommand>`.
`koolgee update` updates koolGee itself and `koolgee --version` prints its version.
A folder that is really called `update` can still be opened as `koolgee ./update`.
"""
import subprocess
import sys

from . import __version__


def update() -> int:
    """Check PyPI and update the way this install was made."""
    from .updates import update_status

    status = update_status()
    latest, channel = status["latest"], status["channel"]
    if latest is None:
        print("Could not reach PyPI to find the latest koolGee.")
    elif not status["update_available"]:
        print(f"koolGee {__version__} is up to date.")
        return 0
    else:
        print(f"koolGee {latest} is available (you have {__version__}).")

    if channel == "installer":
        import webbrowser

        print(f"Download the new installer from {status['download_url']}")
        webbrowser.open(status["download_url"])
        return 0
    command = status["command"]
    if channel == "uv-project" or latest is None:
        print(f"To update, run: {command}")
        return 0

    if channel == "uv-tool":
        argv = ["uv", "tool", "upgrade", "koolgee"]
    elif channel == "uv-venv":
        argv = ["uv", "pip", "install", "--python", sys.executable, "--upgrade", "koolgee"]
    else:
        argv = [sys.executable, "-m", "pip", "install", "--upgrade", "koolgee"]
    print("Close any open koolGee windows first; a running koolGee keeps its old version.")
    if sys.platform == "win32":
        # Windows won't let pip replace koolgee.exe while this very command runs from it,
        # so the update runs in its own window once this process has ended.
        line = subprocess.list2cmdline(argv)
        subprocess.Popen(
            f'cmd /c "timeout /t 2 /nobreak >nul & {line} & pause"',
            creationflags=subprocess.CREATE_NEW_CONSOLE,
        )
        print("The update continues in a new window.")
        return 0
    return subprocess.call(argv)


def main() -> None:
    args = sys.argv[1:]
    if args == ["update"]:
        sys.exit(update())
    if args in (["--version"], ["-V"]):
        print(__version__)
        sys.exit(0)

    from jupyterlab.labapp import LabApp, main as lab_main

    launching_lab = not args or args[0].startswith("-") or args[0] not in LabApp.subcommands
    # A bare folder argument opens koolGee in that folder; JupyterLab's own
    # subcommands are passed through untouched.
    if args and not args[0].startswith("-") and args[0] not in LabApp.subcommands:
        args = [f"--notebook-dir={args[0]}"] + args[1:]
    # Show `.env` and `.venv` in the sidebar. Other hidden names stay hidden
    # because CourseContentsManager.should_list filters them out.
    if launching_lab:
        args = [
            "--ServerApp.contents_manager_class=koolgee.contents.CourseContentsManager",
            "--ContentsManager.allow_hidden=True",
        ] + args
    sys.exit(lab_main(args))


if __name__ == "__main__":
    main()
