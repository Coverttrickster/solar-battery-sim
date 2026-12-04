"""Browser entry point. Calls the real solarsim engine and returns JSON.

The page loads this file next to a copy of the package. It does not
reimplement production, dispatch, or billing.
"""

from __future__ import annotations

import json
from typing import Any

from solarsim.engine import simulate
from solarsim.load import synthetic_load
from solarsim.models import Battery, PVSystem, Scenario, Site
from solarsim.tariff import FlatTariff, TimeOfUseTariff

# Same illustrative prices as scenarios/example.yaml and TimeOfUseTariff's shape.
# Not a PG&E tariff.
_FLAT_IMPORT = 0.35
_FLAT_EXPORT = 0.08
_TOU_PEAK = 0.55
_TOU_OFFPEAK = 0.30
_TOU_EXPORT = 0.05


def run_scenario(payload_json: str) -> str:
    """Run one year. Always returns a JSON object, with `error` on failure."""
    try:
        payload = json.loads(payload_json)
        return json.dumps(_run(payload))
    except Exception as exc:
        return json.dumps({"error": f"{type(exc).__name__}: {exc}"})


def _run(payload: dict[str, Any]) -> dict[str, Any]:
    kind = str(payload["tariff"])
    if kind == "flat":
        tariff = FlatTariff(
            name="flat-demo",
            import_rate_per_kwh=_FLAT_IMPORT,
            export_rate_per_kwh=_FLAT_EXPORT,
        )
        tariff_note = "Flat $0.35/kWh import, $0.08/kWh export"
    elif kind == "tou":
        tariff = TimeOfUseTariff(
            name="tou-stub",
            peak_import_per_kwh=_TOU_PEAK,
            offpeak_import_per_kwh=_TOU_OFFPEAK,
            export_rate_per_kwh=_TOU_EXPORT,
        )
        tariff_note = "TOU stub: $0.55 peak (16:00–21:00), $0.30 off-peak, $0.05 export"
    else:
        raise ValueError("tariff must be 'flat' or 'tou'")

    capacity = float(payload["capacity_kwh"])
    power = float(payload["power_kw"])
    battery = None
    if capacity > 0.0 and power > 0.0:
        battery = Battery(
            capacity_kwh=capacity,
            max_charge_kw=power,
            max_discharge_kw=power,
        )

    scenario = Scenario(
        name="browser",
        year=2025,
        site=Site(
            name="Oakland cottage",
            latitude=37.80,
            longitude=-122.27,
            timezone="America/Los_Angeles",
        ),
        pv=PVSystem(
            nameplate_kw=float(payload["nameplate_kw"]),
            tilt_deg=20.0,
            azimuth_deg=180.0,
            losses_frac=0.14,
        ),
        load=synthetic_load(float(payload["annual_kwh"])),
        tariff=tariff,
        battery=battery,
    )
    result = simulate(scenario)
    return {
        "tariff_note": tariff_note,
        "dispatch": result.dispatch,
        "bill_before_usd": result.bill_before_usd,
        "bill_after_usd": result.bill_after_usd,
        "savings_usd": result.savings_usd,
        "self_consumption_kwh": result.self_consumption_kwh,
        "self_consumption_ratio": result.self_consumption_ratio,
        "pv_production_kwh": result.pv_production_kwh,
        "load_kwh": result.load_kwh,
        "grid_import_kwh": result.grid_import_kwh,
        "grid_export_kwh": result.grid_export_kwh,
        "hours": {
            "pv": [round(hour.pv_kwh, 4) for hour in result.hours],
            "load": [round(hour.load_kwh, 4) for hour in result.hours],
            "grid_import": [round(hour.grid_import_kwh, 4) for hour in result.hours],
            "grid_export": [round(hour.grid_export_kwh, 4) for hour in result.hours],
            "soc": [round(hour.soc_kwh, 4) for hour in result.hours],
        },
    }
