"""Command line entry point."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from solarsim import __version__
from solarsim.engine import simulate
from solarsim.report import format_summary
from solarsim.scenario import load_scenario


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="solarsim",
        description="Simulate one year of PV, load, battery dispatch, and utility bills.",
    )
    parser.add_argument("--version", action="version", version=f"solarsim {__version__}")
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("run", help="run one scenario YAML and print a summary")
    run.add_argument("scenario", type=Path, help="path to a scenario YAML file")
    return parser


def main(argv: list[str] | None = None) -> None:
    """Parse arguments and run the requested command."""
    args = build_parser().parse_args(argv)
    _run(args.scenario)


def _run(path: Path) -> None:
    try:
        result = simulate(load_scenario(path))
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(2) from exc
    print(format_summary(result))


if __name__ == "__main__":
    main()
