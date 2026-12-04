from __future__ import annotations

import pytest

from solarsim.models import HOURS_PER_YEAR, PVSystem, Site
from solarsim.pv import hourly_production_kwh

SITE = Site(name="Test", latitude=37.8, longitude=-122.27, timezone="America/Los_Angeles")


def test_stub_is_dark_at_night_and_peaks_at_noon() -> None:
    system = PVSystem(nameplate_kw=6.0, tilt_deg=20.0, azimuth_deg=180.0, losses_frac=0.14)
    hours = hourly_production_kwh(system, SITE, year=2025)
    assert len(hours) == HOURS_PER_YEAR
    for day in range(365):
        block = hours[day * 24 : (day + 1) * 24]
        assert block[3] == 0.0
        assert block[12] == max(block)
        assert block[12] > 0.0


def test_losses_scale_production() -> None:
    bare = PVSystem(nameplate_kw=5.0, losses_frac=0.0)
    lossy = PVSystem(nameplate_kw=5.0, losses_frac=0.5)
    full = sum(hourly_production_kwh(bare, SITE, year=2025))
    cut = sum(hourly_production_kwh(lossy, SITE, year=2025))
    assert cut == pytest.approx(full * 0.5)
    assert full > 0.0


def test_leap_year_is_rejected() -> None:
    system = PVSystem(nameplate_kw=1.0)
    with pytest.raises(ValueError, match="leap"):
        hourly_production_kwh(system, SITE, year=2024)
