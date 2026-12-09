# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "herm-workflows @ git+https://github.com/themodernmystic/herm.git@353eff908f80dbf0fd082465c592a96240aca2d2#subdirectory=workflow_tools",
# ]
# ///
"""Run this project's workflow tools with uv run."""
from pathlib import Path

from herm_workflows.cli import main
from campaign import register_tools


if __name__ == "__main__":
    directory = Path(__file__).resolve().parent
    raise SystemExit(main(directory.parents[2], directory / "catalog.json", register_tools=register_tools))
