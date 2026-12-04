"""Read a scenario YAML file into models.

Paths inside the file are resolved relative to the YAML file, not the
process working directory.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from solarsim.load import load_profile_from_csv, synthetic_load
from solarsim.models import Battery, LoadProfile, PVSystem, Scenario, Site
from solarsim.tariff import FlatTariff, TimeOfUseTariff

_TOP_LEVEL = {"name", "year", "site", "pv", "battery", "load", "tariff"}
_REQUIRED = {"name", "year", "site", "pv", "load", "tariff"}


def load_scenario(path: Path | str) -> Scenario:
    """Parse ``path`` and return a scenario with its load already expanded."""
    scenario_path = Path(path)
    try:
        text = scenario_path.read_text(encoding="utf-8")
    except OSError as exc:
        raise ValueError(f"could not read {scenario_path}: {exc.strerror}") from exc
    try:
        raw = yaml.safe_load(text)
    except yaml.YAMLError as exc:
        raise ValueError(f"{scenario_path}: invalid YAML ({exc})") from exc
    if not isinstance(raw, dict):
        raise ValueError(f"{scenario_path}: expected a YAML mapping")

    label = str(scenario_path)
    _check_fields(raw, required=_REQUIRED, allowed=_TOP_LEVEL, label=label)
    battery_raw = raw.get("battery")
    return Scenario(
        name=_text(raw, "name", label),
        year=_year(raw["year"], label),
        site=_site(raw["site"], scenario_path),
        pv=_pv(raw["pv"], scenario_path),
        load=_load(raw["load"], scenario_path),
        tariff=_tariff(raw["tariff"], scenario_path),
        battery=None if battery_raw is None else _battery(battery_raw, scenario_path),
    )


def _site(value: object, path: Path) -> Site:
    label = f"{path}: site"
    data = _as_dict(value, label)
    allowed = {"name", "latitude", "longitude", "timezone"}
    _check_fields(data, required=allowed, allowed=allowed, label=label)
    return Site(
        name=_text(data, "name", label),
        latitude=_number(data, "latitude", label),
        longitude=_number(data, "longitude", label),
        timezone=_text(data, "timezone", label),
    )


def _pv(value: object, path: Path) -> PVSystem:
    label = f"{path}: pv"
    data = _as_dict(value, label)
    allowed = {"nameplate_kw", "tilt_deg", "azimuth_deg", "losses_frac"}
    _check_fields(data, required={"nameplate_kw"}, allowed=allowed, label=label)
    kwargs: dict[str, float] = {"nameplate_kw": _number(data, "nameplate_kw", label)}
    for key in ("tilt_deg", "azimuth_deg", "losses_frac"):
        if key in data:
            kwargs[key] = _number(data, key, label)
    return PVSystem(**kwargs)


def _battery(value: object, path: Path) -> Battery:
    label = f"{path}: battery"
    data = _as_dict(value, label)
    allowed = {
        "capacity_kwh",
        "max_charge_kw",
        "max_discharge_kw",
        "roundtrip_efficiency",
        "min_soc_frac",
        "initial_soc_frac",
    }
    required = {"capacity_kwh", "max_charge_kw", "max_discharge_kw"}
    _check_fields(data, required=required, allowed=allowed, label=label)
    kwargs: dict[str, float] = {
        "capacity_kwh": _number(data, "capacity_kwh", label),
        "max_charge_kw": _number(data, "max_charge_kw", label),
        "max_discharge_kw": _number(data, "max_discharge_kw", label),
    }
    for key in ("roundtrip_efficiency", "min_soc_frac", "initial_soc_frac"):
        if key in data:
            kwargs[key] = _number(data, key, label)
    return Battery(**kwargs)


def _load(value: object, path: Path) -> LoadProfile:
    label = f"{path}: load"
    data = _as_dict(value, label)
    source = data.get("source")
    if source == "synthetic":
        allowed = {"source", "annual_kwh"}
        _check_fields(data, required=allowed, allowed=allowed, label=label)
        return synthetic_load(_number(data, "annual_kwh", label))
    if source == "csv":
        allowed = {"source", "path"}
        _check_fields(data, required=allowed, allowed=allowed, label=label)
        csv_raw = data["path"]
        if not isinstance(csv_raw, str) or not csv_raw.strip():
            raise ValueError(f"{label}: 'path' must be a string")
        csv_path = Path(csv_raw)
        if not csv_path.is_absolute():
            csv_path = path.parent / csv_path
        return load_profile_from_csv(csv_path)
    raise ValueError(f"{label}: source must be 'synthetic' or 'csv'")


def _tariff(value: object, path: Path) -> FlatTariff | TimeOfUseTariff:
    label = f"{path}: tariff"
    data = _as_dict(value, label)
    kind = data.get("type")
    if kind == "flat":
        allowed = {"type", "name", "import_rate_per_kwh", "export_rate_per_kwh"}
        _check_fields(data, required=allowed, allowed=allowed, label=label)
        return FlatTariff(
            name=_text(data, "name", label),
            import_rate_per_kwh=_number(data, "import_rate_per_kwh", label),
            export_rate_per_kwh=_number(data, "export_rate_per_kwh", label),
        )
    if kind == "tou":
        allowed = {
            "type",
            "name",
            "peak_import_per_kwh",
            "offpeak_import_per_kwh",
            "export_rate_per_kwh",
            "peak_hours",
        }
        _check_fields(data, required=allowed - {"peak_hours"}, allowed=allowed, label=label)
        return TimeOfUseTariff(
            name=_text(data, "name", label),
            peak_import_per_kwh=_number(data, "peak_import_per_kwh", label),
            offpeak_import_per_kwh=_number(data, "offpeak_import_per_kwh", label),
            export_rate_per_kwh=_number(data, "export_rate_per_kwh", label),
            peak_hours=_peak_hours(data, label),
        )
    raise ValueError(f"{label}: type must be 'flat' or 'tou'")


def _peak_hours(data: dict[str, Any], label: str) -> tuple[int, ...]:
    if "peak_hours" not in data:
        return (16, 17, 18, 19, 20)
    peak = data["peak_hours"]
    if not isinstance(peak, list) or not peak:
        raise ValueError(f"{label}: peak_hours must be a non-empty list")
    try:
        return tuple(int(hour) for hour in peak)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label}: peak_hours must be integers") from exc


def _as_dict(value: object, label: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError(f"{label} must be a mapping")
    return value


def _check_fields(
    mapping: dict[str, Any],
    *,
    required: set[str],
    allowed: set[str],
    label: str,
) -> None:
    """Report missing and unexpected keys together so a typo is not hidden."""
    missing = sorted(required - set(mapping))
    extra = sorted(set(mapping) - allowed)
    parts: list[str] = []
    if missing:
        parts.append(f"missing field(s): {', '.join(missing)}")
    if extra:
        parts.append(f"unexpected field(s): {', '.join(extra)}")
    if parts:
        raise ValueError(f"{label}: {'; '.join(parts)}")


def _number(data: dict[str, Any], key: str, label: str) -> float:
    try:
        value = float(data[key])
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label}: '{key}' must be a number") from exc
    if value != value or value in (float("inf"), float("-inf")):
        raise ValueError(f"{label}: '{key}' must be a finite number")
    return value


def _text(data: dict[str, Any], key: str, label: str) -> str:
    value = data[key]
    if not isinstance(value, str):
        raise ValueError(f"{label}: '{key}' must be a string")
    return value


def _year(value: object, label: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{label}: year must be an integer")
    return value
