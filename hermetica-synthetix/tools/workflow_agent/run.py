# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "herm-workflows @ git+https://github.com/themodernmystic/herm.git@ad181cddce9687ac5d8c3ac1c9fcce10de404a4f#subdirectory=workflow_tools",
# ]
# ///
"""Run this project's workflow tools with uv run."""
from pathlib import Path

from herm_workflows.cli import main


if __name__ == "__main__":
    directory = Path(__file__).resolve().parent
    raise SystemExit(main(directory.parents[2], directory / "catalog.json"))
