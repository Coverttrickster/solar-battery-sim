from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from solarsim.cli import main
from solarsim.engine import simulate
from solarsim.report import format_summary
from solarsim.scenario import load_scenario


def test_run_prints_the_summary(capsys: pytest.CaptureFixture[str], example_scenario: Path) -> None:
    main(["run", str(example_scenario)])
    out = capsys.readouterr().out
    for label in (
        "oakland-cottage",
        "PV production",
        "PV self-consumed",
        "Grid import",
        "Grid export",
        "Bill before",
        "Bill after",
        "Savings",
    ):
        assert label in out


def test_run_reports_a_missing_file(capsys: pytest.CaptureFixture[str], tmp_path: Path) -> None:
    with pytest.raises(SystemExit) as caught:
        main(["run", str(tmp_path / "missing.yaml")])
    assert caught.value.code == 2
    assert "error:" in capsys.readouterr().err


def test_summary_matches_the_example_result(example_scenario: Path) -> None:
    result = simulate(load_scenario(example_scenario))
    text = format_summary(result)
    assert "oakland-cottage (2025)" in text
    assert result.savings_usd > 0.0
    assert f"${result.savings_usd:,.2f}" in text


def test_console_script_runs_the_example(example_scenario: Path) -> None:
    script = Path(sys.executable).parent / "solarsim"
    assert script.is_file(), "solarsim script was not installed next to this interpreter"
    completed = subprocess.run(
        [str(script), "run", str(example_scenario)],
        check=False,
        capture_output=True,
        text=True,
    )
    assert completed.returncode == 0, completed.stderr
    assert "oakland-cottage" in completed.stdout
    assert "Savings" in completed.stdout
