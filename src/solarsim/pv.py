"""Hourly PV production.

This is a placeholder shape so the engine has something to integrate.
It is not a solar model: tilt, azimuth, and site coordinates are ignored.

TODO: replace ``hourly_production_kwh`` with pvlib's ModelChain or NREL
PVWatts v8, driven by a TMY or NSRDB weather file. Latitude, longitude,
timezone, tilt, and azimuth should enter there.
"""

from __future__ import annotations

import math

from solarsim.models import HOURS_PER_YEAR, PVSystem, Site, validate_simulation_year

# Relative output by month. Not irradiance data. June–July are the peak.
_MONTH_FACTOR: tuple[float, ...] = (
    0.55,
    0.65,
    0.80,
    0.90,
    1.00,
    1.00,
    1.00,
    0.95,
    0.85,
    0.70,
    0.55,
    0.50,
)
_MONTH_DAYS: tuple[int, ...] = (31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)


def _daytime_shape(hour_of_day: int) -> float:
    """Half-sine across the clock hours 8 through 16. Zero at night, 1 at noon."""
    if hour_of_day < 8 or hour_of_day > 16:
        return 0.0
    return math.sin((hour_of_day - 8) / 8 * math.pi)


def hourly_production_kwh(pv: PVSystem, site: Site, *, year: int) -> tuple[float, ...]:
    """Return 8760 hourly AC kWh for a non-leap year.

    ``site`` is unused. It is part of the signature so a real PV model can
    take location without a caller change. ``year`` is validated and otherwise
    unused; a weather file would key off it.
    """
    validate_simulation_year(year)
    if len(_MONTH_FACTOR) != 12 or sum(_MONTH_DAYS) != 365:
        raise RuntimeError("month tables must describe a 365-day year")

    peak_scale = pv.nameplate_kw * (1.0 - pv.losses_frac)
    hours: list[float] = []
    for month, days in enumerate(_MONTH_DAYS):
        peak_kw = peak_scale * _MONTH_FACTOR[month]
        for _day in range(days):
            hours.extend(peak_kw * _daytime_shape(hour_of_day) for hour_of_day in range(24))
    if len(hours) != HOURS_PER_YEAR:
        raise RuntimeError(f"production stub built {len(hours)} hours")
    return tuple(hours)
