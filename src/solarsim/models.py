"""Data models for a site, its equipment, and one simulation year.

The engine always runs a non-leap year of ``HOURS_PER_YEAR`` hours.
Hour 0 is 00:00–01:00 on January 1 in the site's local time.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from solarsim.tariff import RateSchedule

HOURS_PER_YEAR = 8760


def validate_simulation_year(year: int) -> None:
    """Reject leap years until the engine grows a February 29."""
    leap = year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)
    if leap:
        raise ValueError(
            f"{year} is a leap year. This simulator runs a fixed "
            f"{HOURS_PER_YEAR}-hour year; leap days are not modeled yet."
        )


@dataclass(frozen=True, slots=True, kw_only=True)
class Site:
    """Where the system sits. Coordinates are reserved for a real PV model."""

    name: str
    latitude: float
    longitude: float
    timezone: str

    def __post_init__(self) -> None:
        if not self.name.strip():
            raise ValueError("site name must not be empty")
        if not -90.0 <= self.latitude <= 90.0:
            raise ValueError("latitude must be between -90 and 90")
        if not -180.0 <= self.longitude <= 180.0:
            raise ValueError("longitude must be between -180 and 180")
        if not self.timezone.strip():
            raise ValueError("timezone must not be empty")


@dataclass(frozen=True, slots=True, kw_only=True)
class PVSystem:
    """Nameplate AC rating and array orientation.

    ``tilt_deg`` and ``azimuth_deg`` are validated and stored. The production
    stub does not use them yet.
    """

    nameplate_kw: float
    tilt_deg: float = 20.0
    azimuth_deg: float = 180.0
    losses_frac: float = 0.14

    def __post_init__(self) -> None:
        if self.nameplate_kw < 0:
            raise ValueError("nameplate_kw must be >= 0")
        if not 0.0 <= self.tilt_deg <= 90.0:
            raise ValueError("tilt_deg must be between 0 and 90")
        if not 0.0 <= self.azimuth_deg <= 360.0:
            raise ValueError("azimuth_deg must be between 0 and 360")
        if not 0.0 <= self.losses_frac < 1.0:
            raise ValueError("losses_frac must be in [0, 1)")


@dataclass(frozen=True, slots=True, kw_only=True)
class Battery:
    """AC-coupled battery limits. Efficiency is applied in ``solarsim.battery``."""

    capacity_kwh: float
    max_charge_kw: float
    max_discharge_kw: float
    roundtrip_efficiency: float = 0.90
    min_soc_frac: float = 0.10
    initial_soc_frac: float = 0.50

    def __post_init__(self) -> None:
        if self.capacity_kwh <= 0:
            raise ValueError("capacity_kwh must be > 0")
        if self.max_charge_kw <= 0 or self.max_discharge_kw <= 0:
            raise ValueError("charge and discharge power must be > 0")
        if not 0.0 < self.roundtrip_efficiency <= 1.0:
            raise ValueError("roundtrip_efficiency must be in (0, 1]")
        if not 0.0 <= self.min_soc_frac < 1.0:
            raise ValueError("min_soc_frac must be in [0, 1)")
        if not self.min_soc_frac <= self.initial_soc_frac <= 1.0:
            raise ValueError("initial_soc_frac must be between min_soc_frac and 1")

    @property
    def min_soc_kwh(self) -> float:
        return self.capacity_kwh * self.min_soc_frac

    @property
    def initial_soc_kwh(self) -> float:
        return self.capacity_kwh * self.initial_soc_frac


@dataclass(frozen=True, slots=True, kw_only=True)
class LoadProfile:
    """Hourly site load, length ``HOURS_PER_YEAR``, in kWh per hour."""

    hourly_kwh: tuple[float, ...]

    def __post_init__(self) -> None:
        hourly = tuple(float(value) for value in self.hourly_kwh)
        object.__setattr__(self, "hourly_kwh", hourly)
        if len(hourly) != HOURS_PER_YEAR:
            raise ValueError(f"load profile must have {HOURS_PER_YEAR} hours, found {len(hourly)}")
        if any(value < 0.0 for value in hourly):
            raise ValueError("load kWh must be >= 0")


@dataclass(frozen=True, slots=True, kw_only=True)
class Scenario:
    """One year of inputs. ``battery`` may be omitted for a PV-only run."""

    name: str
    year: int
    site: Site
    pv: PVSystem
    load: LoadProfile
    tariff: RateSchedule
    battery: Battery | None = None

    def __post_init__(self) -> None:
        if not self.name.strip():
            raise ValueError("scenario name must not be empty")
        validate_simulation_year(self.year)


@dataclass(frozen=True, slots=True, kw_only=True)
class HourResult:
    """One hour of the AC bus. ``soc_kwh`` is the battery state after the hour."""

    pv_kwh: float
    load_kwh: float
    charge_ac_kwh: float
    discharge_ac_kwh: float
    soc_kwh: float
    grid_import_kwh: float
    grid_export_kwh: float


@dataclass(frozen=True, slots=True, kw_only=True)
class SimulationResult:
    """Annual totals plus the hourly trace the summary does not print."""

    scenario_name: str
    year: int
    dispatch: str
    pv_production_kwh: float
    load_kwh: float
    self_consumption_kwh: float
    grid_import_kwh: float
    grid_export_kwh: float
    bill_before_usd: float
    bill_after_usd: float
    hours: tuple[HourResult, ...] = field(repr=False)

    @property
    def savings_usd(self) -> float:
        return self.bill_before_usd - self.bill_after_usd

    @property
    def self_consumption_ratio(self) -> float:
        if self.pv_production_kwh <= 0.0:
            return 0.0
        return self.self_consumption_kwh / self.pv_production_kwh
