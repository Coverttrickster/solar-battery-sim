"""Shared scenario builder for the starter tests."""

from __future__ import annotations

from pathlib import Path

import pytest

from solarsim.load import synthetic_load
from solarsim.models import Battery, PVSystem, Scenario, Site
from solarsim.tariff import FlatTariff, TimeOfUseTariff

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def example_scenario() -> Path:
    return ROOT / "scenarios" / "example.yaml"


def _make_scenario(
    *,
    year: int = 2025,
    with_battery: bool = True,
    tariff: FlatTariff | TimeOfUseTariff | None = None,
    annual_kwh: float = 7500.0,
) -> Scenario:
    battery = None
    if with_battery:
        battery = Battery(
            capacity_kwh=13.5,
            max_charge_kw=5.0,
            max_discharge_kw=5.0,
            roundtrip_efficiency=0.90,
            min_soc_frac=0.10,
            initial_soc_frac=0.50,
        )
    return Scenario(
        name="test",
        year=year,
        site=Site(
            name="Test site",
            latitude=37.8,
            longitude=-122.27,
            timezone="America/Los_Angeles",
        ),
        pv=PVSystem(nameplate_kw=6.0, tilt_deg=20.0, azimuth_deg=180.0, losses_frac=0.14),
        load=synthetic_load(annual_kwh),
        tariff=tariff
        or FlatTariff(name="flat", import_rate_per_kwh=0.35, export_rate_per_kwh=0.08),
        battery=battery,
    )


@pytest.fixture
def make_scenario():
    return _make_scenario
