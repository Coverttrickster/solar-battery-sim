"""Text summary of one simulation.

TODO: monthly rollups, and a plot of the hourly trace on ``SimulationResult.hours``.
"""

from __future__ import annotations

from solarsim.models import SimulationResult


def format_summary(result: SimulationResult) -> str:
    """Return a plain-text summary for the terminal."""
    ratio = result.self_consumption_ratio * 100.0
    lines = [
        f"Scenario: {result.scenario_name} ({result.year})",
        f"Dispatch: {result.dispatch}",
        "Bills are energy-only, before and after this system.",
        "",
        _row("PV production", _kwh(result.pv_production_kwh)),
        _row("Site load", _kwh(result.load_kwh)),
        _row("PV self-consumed", f"{_kwh(result.self_consumption_kwh)} ({ratio:.1f}%)"),
        _row("Grid import", _kwh(result.grid_import_kwh)),
        _row("Grid export", _kwh(result.grid_export_kwh)),
        _row("Bill before", _usd(result.bill_before_usd)),
        _row("Bill after", _usd(result.bill_after_usd)),
        _row("Savings", _usd(result.savings_usd)),
    ]
    return "\n".join(lines)


def _row(label: str, value: str) -> str:
    return f"{label:<22}{value}"


def _kwh(value: float) -> str:
    return f"{value:,.1f} kWh"


def _usd(value: float) -> str:
    sign = "-" if value < 0.0 else ""
    return f"{sign}${abs(value):,.2f}"
