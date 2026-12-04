"""Site load: a synthetic residential shape, or 8760 rows from CSV."""

from __future__ import annotations

import csv
from pathlib import Path

from solarsim.models import HOURS_PER_YEAR, LoadProfile

# Relative weight by hour of day. The same shape is repeated every day.
# TODO: seasonal HVAC, weekends, and a real interval-data import.
_HOUR_WEIGHT: tuple[float, ...] = (
    0.35,
    0.30,
    0.28,
    0.28,
    0.30,
    0.40,
    0.70,
    0.90,
    0.75,
    0.55,
    0.50,
    0.50,
    0.50,
    0.50,
    0.55,
    0.60,
    0.75,
    1.10,
    1.25,
    1.20,
    1.00,
    0.70,
    0.50,
    0.40,
)


def synthetic_load(annual_kwh: float) -> LoadProfile:
    """Spread ``annual_kwh`` across a repeated residential day.

    The evening is heavier than the morning, and the middle of the night is
    the trough. Each of the 365 days is identical.
    """
    if annual_kwh < 0.0:
        raise ValueError("annual_kwh must be >= 0")
    if len(_HOUR_WEIGHT) != 24:
        raise RuntimeError("hour weights must cover 24 hours")
    day_weight = sum(_HOUR_WEIGHT)
    per_hour = tuple(annual_kwh / 365.0 * (weight / day_weight) for weight in _HOUR_WEIGHT)
    hourly = tuple(per_hour[hour % 24] for hour in range(HOURS_PER_YEAR))
    return LoadProfile(hourly_kwh=hourly)


def load_profile_from_csv(path: Path) -> LoadProfile:
    """Read hourly kWh from CSV.

    Requires a header. Uses the column named ``kwh`` (any case) when present,
    otherwise the last column. Exactly 8760 data rows.
    """
    with path.open(newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        if not reader.fieldnames:
            raise ValueError(f"{path}: CSV needs a header row")
        key = _kwh_column(reader.fieldnames)
        values: list[float] = []
        for line_no, row in enumerate(reader, start=2):
            raw = (row.get(key) or "").strip()
            if raw == "":
                raise ValueError(f"{path}:{line_no}: missing {key}")
            try:
                values.append(float(raw))
            except ValueError as exc:
                raise ValueError(f"{path}:{line_no}: {key} is not a number") from exc
    if len(values) != HOURS_PER_YEAR:
        raise ValueError(f"{path}: expected {HOURS_PER_YEAR} rows, found {len(values)}")
    return LoadProfile(hourly_kwh=tuple(values))


def _kwh_column(fieldnames: list[str] | tuple[str, ...]) -> str:
    for name in fieldnames:
        if name.strip().lower() == "kwh":
            return name
    return fieldnames[-1]
