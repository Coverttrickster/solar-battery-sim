from __future__ import annotations

from pathlib import Path

import pytest

from solarsim.load import load_profile_from_csv, synthetic_load
from solarsim.models import HOURS_PER_YEAR, LoadProfile


def test_synthetic_load_matches_the_annual_total() -> None:
    profile = synthetic_load(7500)
    assert len(profile.hourly_kwh) == HOURS_PER_YEAR
    assert sum(profile.hourly_kwh) == pytest.approx(7500)
    assert profile.hourly_kwh[19] > profile.hourly_kwh[3]


def test_csv_load_round_trip(tmp_path: Path) -> None:
    hourly = synthetic_load(1000).hourly_kwh
    path = tmp_path / "load.csv"
    path.write_text("hour,kwh\n" + "\n".join(f"{i},{value!r}" for i, value in enumerate(hourly)))
    loaded = load_profile_from_csv(path)
    assert loaded.hourly_kwh == pytest.approx(hourly)


def test_csv_load_rejects_a_short_file(tmp_path: Path) -> None:
    path = tmp_path / "short.csv"
    path.write_text("kwh\n1\n2\n")
    with pytest.raises(ValueError, match="8760"):
        load_profile_from_csv(path)


def test_load_profile_rejects_the_wrong_length() -> None:
    with pytest.raises(ValueError, match="8760"):
        LoadProfile(hourly_kwh=(0.0,))
