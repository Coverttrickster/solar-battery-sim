"""One-year simulation loop.

Each hour the AC bus balances::

    pv + battery_discharge + grid_import = load + battery_charge + grid_export

``bill_before_usd`` prices the load with no PV and no battery.
``bill_after_usd`` nets export credits against imports. Both are energy-only.

Self-consumption is PV that stayed on site (production minus export). Battery
round-trip losses count as self-consumed, because that energy was not exported.
That reading assumes the battery is not charged from the grid, which is true
of ``SelfConsumptionStrategy`` and would not hold for an arbitrage strategy.
"""

from __future__ import annotations

from solarsim.battery import (
    DispatchState,
    DispatchStrategy,
    SelfConsumptionStrategy,
    limit_to_battery,
    next_soc,
)
from solarsim.models import HOURS_PER_YEAR, HourResult, Scenario, SimulationResult
from solarsim.pv import hourly_production_kwh


def simulate(
    scenario: Scenario,
    strategy: DispatchStrategy | None = None,
) -> SimulationResult:
    """Run ``scenario`` for 8760 hours.

    With no battery, surplus exports and deficits import. With a battery and
    no ``strategy``, the run uses ``SelfConsumptionStrategy``.
    """
    battery = scenario.battery
    if battery is None:
        if strategy is not None:
            raise ValueError("a dispatch strategy needs a battery on the scenario")
        dispatch_name = "none"
        active: DispatchStrategy | None = None
    else:
        active = strategy if strategy is not None else SelfConsumptionStrategy()
        dispatch_name = active.name

    pv = hourly_production_kwh(scenario.pv, scenario.site, year=scenario.year)
    load = scenario.load.hourly_kwh
    if len(pv) != HOURS_PER_YEAR or len(load) != HOURS_PER_YEAR:
        raise ValueError(f"pv and load must each have {HOURS_PER_YEAR} hours")

    soc = battery.initial_soc_kwh if battery is not None else 0.0
    hours: list[HourResult] = []
    pv_total = 0.0
    load_total = 0.0
    import_total = 0.0
    export_total = 0.0
    bill_before = 0.0
    bill_after = 0.0

    for hour in range(HOURS_PER_YEAR):
        pv_kwh = pv[hour]
        load_kwh = load[hour]
        charge = 0.0
        discharge = 0.0
        if battery is not None and active is not None:
            requested = active.decide(
                DispatchState(
                    hour=hour,
                    pv_kwh=pv_kwh,
                    load_kwh=load_kwh,
                    soc_kwh=soc,
                    battery=battery,
                )
            )
            applied = limit_to_battery(battery, soc, requested)
            charge = applied.charge_ac_kwh
            discharge = applied.discharge_ac_kwh
            soc = next_soc(battery, soc, applied)

        net = load_kwh + charge - pv_kwh - discharge
        if net >= 0.0:
            grid_import = net
            grid_export = 0.0
        else:
            grid_import = 0.0
            grid_export = -net

        import_rate = scenario.tariff.import_rate(hour)
        export_rate = scenario.tariff.export_rate(hour)
        bill_before += load_kwh * import_rate
        bill_after += grid_import * import_rate - grid_export * export_rate

        pv_total += pv_kwh
        load_total += load_kwh
        import_total += grid_import
        export_total += grid_export
        hours.append(
            HourResult(
                pv_kwh=pv_kwh,
                load_kwh=load_kwh,
                charge_ac_kwh=charge,
                discharge_ac_kwh=discharge,
                soc_kwh=soc,
                grid_import_kwh=grid_import,
                grid_export_kwh=grid_export,
            )
        )

    return SimulationResult(
        scenario_name=scenario.name,
        year=scenario.year,
        dispatch=dispatch_name,
        pv_production_kwh=pv_total,
        load_kwh=load_total,
        self_consumption_kwh=pv_total - export_total,
        grid_import_kwh=import_total,
        grid_export_kwh=export_total,
        bill_before_usd=bill_before,
        bill_after_usd=bill_after,
        hours=tuple(hours),
    )
