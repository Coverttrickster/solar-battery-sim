# solarsim

Hourly solar + battery scenario simulator for a single home.

Give it a site, a PV array, an optional battery, a year of load, and a tariff. It walks 8,760 hours and reports production, self-consumption, grid import and export, and the energy bill before and after the system. The package is a bare skeleton: the seams are real, the physics are placeholders, and the modeling worth doing is left open on purpose.

The production curve is a daylight half-sine, not a solar model. The rates are flat or a two-level time-of-use stub, not a utility tariff. `scenarios/example.yaml` uses made-up prices so the happy path runs. They are not a PG&E E-TOU-C or NEM 3.0 rate.

## Live demo

https://coverttrickster.github.io/solar-battery-sim/

The page runs this repository's Python package in the browser with Pyodide. It is the same engine as the CLI, not a JavaScript rewrite.

GitHub Pages source must be set to **GitHub Actions** (Settings → Pages → Build and deployment → Source). `.github/workflows/pages.yml` publishes `web/` on a push to `main` or `master`, and when you run the workflow by hand.

Preview locally by copying the package into the site, then serving `web/`:

```bash
python scripts/prepare_pages.py
cd web && python -m http.server
```

## Architecture

```mermaid
flowchart LR
  yaml["Scenario YAML"] --> loader["scenario.load_scenario"]
  csv["Optional load CSV"] --> loader
  loader --> engine["engine.simulate"]
  pv["pv stub"] --> engine
  dispatch["battery strategy"] --> engine
  rates["tariff schedule"] --> engine
  engine --> result["SimulationResult"]
  result --> report["report.format_summary"]
  cli["solarsim run"] --> loader
  report --> cli
```

| Module | Role |
| --- | --- |
| `solarsim.models` | `Site`, `PVSystem`, `Battery`, `LoadProfile`, `Scenario`, `SimulationResult` |
| `solarsim.pv` | Hourly production stub. TODO: pvlib or PVWatts |
| `solarsim.load` | Synthetic residential day, or 8760 rows from CSV |
| `solarsim.battery` | `DispatchStrategy`, plus naive self-consumption |
| `solarsim.tariff` | Flat and time-of-use stubs. TODO: E-TOU-C and NEM 3.0 export |
| `solarsim.engine` | The 8760-hour loop |
| `solarsim.report` | Text summary of the annual totals |
| `solarsim.scenario` | YAML loader |
| `solarsim.cli` | `solarsim run <file>` |

Each hour balances `pv + discharge + grid import = load + charge + grid export`. Self-consumption is production minus export. Bills are energy-only: before is the load with no PV and no battery, after nets export credits against imports.

The year is a non-leap 365 days. Hour 0 is 00:00–01:00 on January 1, local time. Leap days are rejected.

A battery strategy asks for AC charge and discharge. `limit_to_battery` clips that request to the power rating and to the room left in the pack. Round-trip efficiency is split with `sqrt(rte)` on the way in and on the way out. Self-consumption never charges from the grid. It stores PV the load did not use, then covers later load.

## Quickstart

Python 3.11 or newer.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -e .
solarsim run scenarios/example.yaml
```

Lint and tests use the dev extra:

```bash
pip install -e ".[dev]"
ruff check src tests
ruff format --check src tests
pytest
```

`python -m solarsim run scenarios/example.yaml` is the same command.

From Python:

```python
from solarsim.engine import simulate
from solarsim.scenario import load_scenario

result = simulate(load_scenario("scenarios/example.yaml"))
print(result.savings_usd)
```

### Scenario file

`scenarios/example.yaml` is the shape. Load is either `source: synthetic` with `annual_kwh`, or `source: csv` with a `path` to 8760 data rows. A CSV needs a header. The loader uses the column named `kwh` when it exists, otherwise the last column. A relative path is resolved from the YAML file.

`battery` may be omitted for a PV-only run. `tariff.type` is `flat` or `tou`. The time-of-use stub takes `peak_hours`, `peak_import_per_kwh`, `offpeak_import_per_kwh`, and a flat `export_rate_per_kwh`. See `TimeOfUseTariff`.

`SimulationResult.hours` holds the hourly trace. The summary printer does not.

## Roadmap

- [ ] Real PV modeling with pvlib or NREL PVWatts, plus a TMY or NSRDB weather file, so tilt, azimuth, and the site coordinates drive production
- [ ] PG&E E-TOU-C import seasons and NEM 3.0 hourly export rates from the avoided-cost calculator, including non-bypassable charges
- [ ] Time-of-use arbitrage next to self-consumption: charge from the grid off-peak, discharge on-peak
- [ ] Compare several scenarios in one run (system size, with or without a battery, tariffs)
- [ ] Monthly rollups and a plot of the hourly trace
- [ ] Leap days, and maybe sub-hourly steps
- [ ] HTTP API in front of the same engine (the browser demo is `web/`)

## License

MIT. See [LICENSE](LICENSE).
