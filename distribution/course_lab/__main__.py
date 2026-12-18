"""Start Course Lab: `course-lab [folder] [any jupyter lab options]`."""
import sys


def main() -> None:
    from jupyterlab.labapp import main as lab_main

    args = sys.argv[1:]
    # A bare folder argument opens Course Lab in that folder.
    if args and not args[0].startswith("-"):
        args = [f"--notebook-dir={args[0]}"] + args[1:]
    sys.exit(lab_main(args))


if __name__ == "__main__":
    main()
