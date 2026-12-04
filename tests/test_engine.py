from __future__ import annotations

from collections.abc import Callable

import pytest

from solarsim.battery import SelfConsumptionStrategy
from solarsim.engine import simulate
from solarsim.models import Scenario, SimulationResult
from solarsim.tariff import TimeOfUseTariff


def _assert_bills(scenario: Scenario, result: SimulationResult) -> None:
    before = 0.0
    after = 0.0
    for index, hour in enumerate(result.hours):
        price_in = scenario.tariff.import_rate(index)
        price_out = scenario.tariff.export_rate(index)
        before += hour.load_kwh * price_in
        after += hour.grid_import_kwh * price_in - hour.grid_export_kwh * price_out
    assert result.bill_before_usd == pytest.approx(before)
    assert result.bill_after_usd == pytest.approx(after)


def test_year_stays_in_balance_and_inside_the_battery(
    make_scenario: Callable[..., Scenario],
) -> None:
    scenario = make_scenario()
    assert scenario.battery is not None
    result = simulate(scenario)
    battery = scenario.battery

    assert len(result.hours) == 8760
    assert result.dispatch == "self-consumption"
    assert result.self_consumption_kwh == pytest.approx(
        result.pv_production_kwh - result.grid_export_kwh
    )
    assert result.savings_usd > 0.0
    _assert_bills(scenario, result)

    for hour in result.hours:
        supplied = hour.pv_kwh + hour.discharge_ac_kwh + hour.grid_import_kwh
        used = hour.load_kwh + hour.charge_ac_kwh + hour.grid_export_kwh
        assert supplied == pytest.approx(used)
        assert hour.charge_ac_kwh == 0.0 or hour.discharge_ac_kwh == 0.0
        assert battery.min_soc_kwh - 1e-6 <= hour.soc_kwh <= battery.capacity_kwh + 1e-6
        assert hour.charge_ac_kwh <= battery.max_charge_kw + 1e-9
        assert hour.discharge_ac_kwh <= battery.max_discharge_kw + 1e-9


def test_pv_only_exports_surplus(make_scenario: Callable[..., Scenario]) -> None:
    result = simulate(make_scenario(with_battery=False))
    assert result.dispatch == "none"
    for hour in result.hours:
        assert hour.charge_ac_kwh == 0.0
        assert hour.discharge_ac_kwh == 0.0
        assert hour.soc_kwh == 0.0
        assert hour.grid_export_kwh == pytest.approx(max(0.0, hour.pv_kwh - hour.load_kwh))
        assert hour.grid_import_kwh == pytest.approx(max(0.0, hour.load_kwh - hour.pv_kwh))


def test_time_of_use_prices_each_hour(make_scenario: Callable[..., Scenario]) -> None:
    tariff = TimeOfUseTariff(
        name="tou-stub",
        peak_import_per_kwh=0.55,
        offpeak_import_per_kwh=0.25,
        export_rate_per_kwh=0.05,
    )
    assert tariff.import_rate(16) == 0.55
    assert tariff.import_rate(16 + 24) == 0.55
    assert tariff.import_rate(3) == 0.25
    scenario = make_scenario(tariff=tariff)
    _assert_bills(scenario, simulate(scenario))


def test_strategy_without_a_battery_is_rejected(make_scenario: Callable[..., Scenario]) -> None:
    with pytest.raises(ValueError, match="battery"):
        simulate(make_scenario(with_battery=False), strategy=SelfConsumptionStrategy())


def test_leap_year_scenario_is_rejected(make_scenario: Callable[..., Scenario]) -> None:
    with pytest.raises(ValueError, match="leap"):
        make_scenario(year=2024)
