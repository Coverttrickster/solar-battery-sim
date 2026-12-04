"""Retail rate stubs.

Prices are energy-only: no customer charge and no non-bypassable charges.

TODO: PG&E E-TOU-C (seasonal peak windows, baseline credits) and NEM 3.0
hourly export rates from the avoided-cost calculator. Export here is a
single flat credit, which is not how NEM 3.0 works.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol


class RateSchedule(Protocol):
    """Import and export prices for one hour index in ``0 .. 8759``."""

    name: str

    def import_rate(self, hour: int) -> float:
        """USD per kWh charged for energy taken from the grid."""

    def export_rate(self, hour: int) -> float:
        """USD per kWh credited for energy sent to the grid."""


def _check_rate(name: str, value: float) -> None:
    if value < 0.0:
        raise ValueError(f"{name} must be >= 0")


@dataclass(frozen=True, slots=True, kw_only=True)
class FlatTariff:
    """One import price and one export credit, all year."""

    name: str
    import_rate_per_kwh: float
    export_rate_per_kwh: float

    def __post_init__(self) -> None:
        if not self.name.strip():
            raise ValueError("tariff name must not be empty")
        _check_rate("import_rate_per_kwh", self.import_rate_per_kwh)
        _check_rate("export_rate_per_kwh", self.export_rate_per_kwh)

    def import_rate(self, hour: int) -> float:
        return self.import_rate_per_kwh

    def export_rate(self, hour: int) -> float:
        return self.export_rate_per_kwh


@dataclass(frozen=True, slots=True, kw_only=True)
class TimeOfUseTariff:
    """Two-level import price. Export stays flat on purpose.

    Peak hours are hour-of-day in local time, the same every day of the year.
    There are no seasons. That is the gap a real E-TOU-C port would fill.
    """

    name: str
    peak_import_per_kwh: float
    offpeak_import_per_kwh: float
    export_rate_per_kwh: float
    peak_hours: tuple[int, ...] = (16, 17, 18, 19, 20)

    def __post_init__(self) -> None:
        if not self.name.strip():
            raise ValueError("tariff name must not be empty")
        _check_rate("peak_import_per_kwh", self.peak_import_per_kwh)
        _check_rate("offpeak_import_per_kwh", self.offpeak_import_per_kwh)
        _check_rate("export_rate_per_kwh", self.export_rate_per_kwh)
        hours = tuple(int(hour) for hour in self.peak_hours)
        object.__setattr__(self, "peak_hours", hours)
        if not hours:
            raise ValueError("peak_hours must not be empty")
        if len(set(hours)) != len(hours):
            raise ValueError("peak_hours must not contain duplicates")
        if any(hour < 0 or hour > 23 for hour in hours):
            raise ValueError("peak_hours must be in 0..23")

    def import_rate(self, hour: int) -> float:
        if hour % 24 in self.peak_hours:
            return self.peak_import_per_kwh
        return self.offpeak_import_per_kwh

    def export_rate(self, hour: int) -> float:
        return self.export_rate_per_kwh
