from __future__ import annotations

import pytest

from solarsim.battery import (
    DispatchDecision,
    DispatchState,
    SelfConsumptionStrategy,
    limit_to_battery,
    next_soc,
)
from solarsim.models import Battery


def _battery(**overrides: float) -> Battery:
    values: dict[str, float] = {
        "capacity_kwh": 10.0,
        "max_charge_kw": 2.0,
        "max_discharge_kw": 2.0,
        "roundtrip_efficiency": 1.0,
        "min_soc_frac": 0.1,
        "initial_soc_frac": 0.5,
    }
    values.update(overrides)
    return Battery(**values)


def test_self_consumption_asks_for_surplus_or_deficit() -> None:
    battery = _battery()
    strategy = SelfConsumptionStrategy()
    surplus = strategy.decide(
        DispatchState(hour=12, pv_kwh=10.0, load_kwh=1.0, soc_kwh=5.0, battery=battery)
    )
    assert surplus.charge_ac_kwh == pytest.approx(9.0)
    assert surplus.discharge_ac_kwh == 0.0

    deficit = strategy.decide(
        DispatchState(hour=20, pv_kwh=0.0, load_kwh=2.0, soc_kwh=5.0, battery=battery)
    )
    assert deficit.charge_ac_kwh == 0.0
    assert deficit.discharge_ac_kwh == pytest.approx(2.0)


def test_limit_clips_power_and_state_of_charge() -> None:
    battery = _battery()
    full = limit_to_battery(
        battery,
        soc_kwh=10.0,
        decision=DispatchDecision(charge_ac_kwh=5.0, discharge_ac_kwh=0.0),
    )
    assert full.charge_ac_kwh == 0.0

    capped = limit_to_battery(
        battery,
        soc_kwh=5.0,
        decision=DispatchDecision(charge_ac_kwh=5.0, discharge_ac_kwh=0.0),
    )
    assert capped.charge_ac_kwh == pytest.approx(2.0)

    low = limit_to_battery(
        battery,
        soc_kwh=1.5,
        decision=DispatchDecision(charge_ac_kwh=0.0, discharge_ac_kwh=5.0),
    )
    assert low.discharge_ac_kwh == pytest.approx(0.5)


def test_limit_rejects_charge_and_discharge_together() -> None:
    with pytest.raises(ValueError, match="same hour"):
        limit_to_battery(
            _battery(),
            soc_kwh=5.0,
            decision=DispatchDecision(charge_ac_kwh=1.0, discharge_ac_kwh=1.0),
        )


def test_round_trip_keeps_the_efficiency_fraction() -> None:
    battery = _battery(
        capacity_kwh=100.0,
        max_charge_kw=50.0,
        max_discharge_kw=50.0,
        roundtrip_efficiency=0.81,
        min_soc_frac=0.0,
        initial_soc_frac=0.0,
    )
    charged = next_soc(
        battery,
        0.0,
        DispatchDecision(charge_ac_kwh=1.0, discharge_ac_kwh=0.0),
    )
    assert charged == pytest.approx(0.9)
    emptied = next_soc(
        battery,
        charged,
        DispatchDecision(charge_ac_kwh=0.0, discharge_ac_kwh=0.81),
    )
    assert emptied == pytest.approx(0.0)
