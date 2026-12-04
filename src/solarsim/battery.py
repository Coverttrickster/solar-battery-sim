"""Battery limits and the dispatch strategy interface.

The ``Battery`` dataclass lives in ``solarsim.models``. This module decides
how that battery is operated and how state of charge moves.

TODO: a time-of-use arbitrage strategy that can charge from the grid off-peak
and discharge on-peak. ``SelfConsumptionStrategy`` never grid-charges. It only
stores PV the load did not use, then gives that energy back to the load.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Protocol

from solarsim.models import Battery


@dataclass(frozen=True, slots=True, kw_only=True)
class DispatchState:
    """What a strategy can see at the start of an hour."""

    hour: int
    pv_kwh: float
    load_kwh: float
    soc_kwh: float
    battery: Battery


@dataclass(frozen=True, slots=True, kw_only=True)
class DispatchDecision:
    """AC kWh into and out of the battery for one hour, before clipping."""

    charge_ac_kwh: float
    discharge_ac_kwh: float


class DispatchStrategy(Protocol):
    """Choose charge and discharge for a single hour."""

    name: str

    def decide(self, state: DispatchState) -> DispatchDecision:
        """Return desired AC kWh into and out of the battery.

        The engine passes the request through ``limit_to_battery``, so a
        strategy may ask for more energy than the pack can accept.
        """


def _one_way_efficiency(battery: Battery) -> float:
    return math.sqrt(battery.roundtrip_efficiency)


def limit_to_battery(
    battery: Battery,
    soc_kwh: float,
    decision: DispatchDecision,
) -> DispatchDecision:
    """Clip an AC request to power rating and state-of-charge room.

    Round-trip efficiency is split with ``sqrt(rte)`` on the way in and on
    the way out, so one full cycle returns ``rte`` of the AC energy.
    Charge and discharge in the same hour is rejected.
    """
    if decision.charge_ac_kwh < 0.0 or decision.discharge_ac_kwh < 0.0:
        raise ValueError("charge and discharge must be >= 0")
    if decision.charge_ac_kwh > 0.0 and decision.discharge_ac_kwh > 0.0:
        raise ValueError("cannot charge and discharge in the same hour")

    eta = _one_way_efficiency(battery)
    room_ac = (battery.capacity_kwh - soc_kwh) / eta
    available_ac = (soc_kwh - battery.min_soc_kwh) * eta
    charge = min(decision.charge_ac_kwh, battery.max_charge_kw, max(0.0, room_ac))
    discharge = min(
        decision.discharge_ac_kwh,
        battery.max_discharge_kw,
        max(0.0, available_ac),
    )
    return DispatchDecision(charge_ac_kwh=charge, discharge_ac_kwh=discharge)


def next_soc(battery: Battery, soc_kwh: float, decision: DispatchDecision) -> float:
    """State of charge after a decision that ``limit_to_battery`` already clipped."""
    eta = _one_way_efficiency(battery)
    return soc_kwh + decision.charge_ac_kwh * eta - decision.discharge_ac_kwh / eta


class SelfConsumptionStrategy:
    """Store unused PV, then cover later load from the battery.

    The request ignores room in the pack. ``limit_to_battery`` drops what
    does not fit, and the engine exports the rest.
    """

    name = "self-consumption"

    def decide(self, state: DispatchState) -> DispatchDecision:
        surplus = max(0.0, state.pv_kwh - state.load_kwh)
        deficit = max(0.0, state.load_kwh - state.pv_kwh)
        return DispatchDecision(charge_ac_kwh=surplus, discharge_ac_kwh=deficit)
