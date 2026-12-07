# Solar Coverage Lab

A simulated model that sizes a solar array and a home battery against a year of utility consumption. It runs entirely in the browser from Github Pages.

Solar is sized from annual energy: annual use, times an offset target, divided by the kilowatt-hours one kilowatt of panels produces at the chosen orientation. The battery is sized from hourly coverage. It stores surplus solar and gives it back later.

## Run it locally

Open `index.html`

## GitHub Pages

`https://coverttrickster.github.io/solar-battery-sim/`

`.github/workflows/pages.yml` deploys the repository root on each push to `master`. `.nojekyll` is included so GitHub Pages serves the files as they are.

## Inputs

- Twelve monthly bills, an annual total with a seasonal shape, or pasted data.
- Pasted data can be 12 monthly kWh values, 24 hours of a typical day, 8,760 hourly values, or a utility interval export with a start time, a duration, and incoming usage. `scenarios/temperate-home.csv` and `scenarios/utility-interval-day.csv` are examples.
- A climate preset, or your own latitude and specific yield (annual AC kWh per kW of panels).
- An annual offset target and an on-site coverage target.

The city yields are round teaching numbers in the neighborhood of PVWatts for a fixed, equator-facing array. For a real roof, replace the specific yield with a PVWatts result.

## Rates and the bill

The recommendation leads with the annual bill before solar, the bill after the recommended system, and the simple payoff. Import prices start as a rounded 2026 blend of PG&E E-TOU-C, SCE TOU-D-4-9PM, and SDG&E TOU-DR1. Exports are credited at that same retail price. At the end of the year, unused retail credit is not paid out, and kilowatt-hours exported beyond the year's imports are paid at 2.4¢. The grid is painted by dragging a rectangle: a drag that starts on the selected period clears back to the first period. The schedule starts with no tiers. A tier you add replaces the time-of-use price up to its monthly max, and a new tier starts at 15 kWh. Payoff is the installed price minus incentives, divided by the first-year savings. The federal residential credit is left at zero because it ended in 2025.

## Model

The physics and the sizing search live in `js/model.js`, with no DOM and no dependencies. `js/app.js` is the page. `js/charts.js` draws the canvases.

The sun model uses Cooper's declination (day of year), the Duffie and Beckman incidence angle (lat, lng, date/time, surface tilt), a Haurwitz clear-sky shape (zenith), monthly clearness, and the Erbs beam-diffuse split (date/time, zenith, global horizontal irradiance). A fixed weekly weather pattern moves energy between brighter and dimmer days without changing a month's total sun. The geometry is scaled so the reference orientation hits the specific yield you enter.

Self-consumption: solar serves the house, surplus charges the battery, the rest is exported, and shortfalls come from the battery down to its reserve and then from the grid. The battery does not charge from the grid.

## Tests

```bash
node --test tests/model.test.cjs
```

or `npm test`. The tests check the solar geometry, energy balance, battery behavior, the profile parser, and that the page points at the local scripts.
