from __future__ import annotations

from pathlib import Path

import pytest

from solarsim.load import synthetic_load
from solarsim.scenario import load_scenario


def test_example_scenario_loads(example_scenario: Path) -> None:
    scenario = load_scenario(example_scenario)
    assert scenario.name == "oakland-cottage"
    assert scenario.year == 2025
    assert scenario.pv.nameplate_kw == pytest.approx(6.0)
    assert scenario.battery is not None
    assert scenario.battery.capacity_kwh == pytest.approx(13.5)
    assert sum(scenario.load.hourly_kwh) == pytest.approx(7500)
    assert scenario.tariff.import_rate(0) == pytest.approx(0.35)


def test_csv_path_is_relative_to_the_scenario_file(tmp_path: Path) -> None:
    hourly = synthetic_load(1200).hourly_kwh
    load_dir = tmp_path / "loads"
    load_dir.mkdir()
    (load_dir / "home.csv").write_text("kwh\n" + "\n".join(repr(value) for value in hourly))
    scenario_path = tmp_path / "site.yaml"
    scenario_path.write_text(
        """
name: csv-site
year: 2025
site:
  name: CSV site
  latitude: 37.8
  longitude: -122.27
  timezone: America/Los_Angeles
pv:
  nameplate_kw: 1
load:
  source: csv
  path: loads/home.csv
tariff:
  type: flat
  name: flat
  import_rate_per_kwh: 0.30
  export_rate_per_kwh: 0.05
""".lstrip()
    )
    scenario = load_scenario(scenario_path)
    assert scenario.battery is None
    assert scenario.load.hourly_kwh == pytest.approx(hourly)


def test_unknown_field_is_rejected(tmp_path: Path) -> None:
    path = tmp_path / "bad.yaml"
    path.write_text("name: x\nyear: 2025\nextra: 1\n")
    with pytest.raises(ValueError, match="unexpected"):
        load_scenario(path)


def test_missing_file_is_rejected(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="could not read"):
        load_scenario(tmp_path / "missing.yaml")
