"""Start Course Lab: `course-lab [folder] [any jupyter lab options]`.

`course-lab <subcommand>` (build, paths, workspaces, ...) works like `jupyter lab <subcommand>`.
"""
import sys


def main() -> None:
    from jupyterlab.labapp import LabApp, main as lab_main

    args = sys.argv[1:]
    # A bare folder argument opens Course Lab in that folder; JupyterLab's own
    # subcommands are passed through untouched.
    if args and not args[0].startswith("-") and args[0] not in LabApp.subcommands:
        args = [f"--notebook-dir={args[0]}"] + args[1:]
    sys.exit(lab_main(args))


if __name__ == "__main__":
    main()
