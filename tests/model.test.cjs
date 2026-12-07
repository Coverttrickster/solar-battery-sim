const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const SolarSim = require("../js/model.js");

const DEG = Math.PI / 180;

function near(actual, expected, tolerance, label) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    (label || "value") + " " + actual + " is not within " + tolerance + " of " + expected
  );
}

test("declination is summer-positive and about zero at the March equinox", () => {
  const june = SolarSim.declinationRad(172) / DEG;
  const march = SolarSim.declinationRad(81) / DEG;
  assert.ok(june > 23 && june < 23.5, "June declination " + june);
  near(march, 0, 0.2, "March equinox declination");
});

test("a latitude-tilt array faces the sun at solar noon on the equinox", () => {
  const dec = SolarSim.declinationRad(81);
  const omega = 0;
  for (const lat of [38, -34]) {
    const tilt = Math.abs(lat) * DEG;
    const gamma = SolarSim.compassToGamma(lat >= 0 ? 180 : 0);
    const cosTheta = SolarSim.cosIncidence(lat * DEG, dec, omega, tilt, gamma);
    near(cosTheta, 1, 0.01, "incidence at latitude " + lat);
  }
});

test("the array is dark at midnight and brighter in the local summer", () => {
  const kt = SolarSim.ktSeries("balanced", 40);
  const north = SolarSim.poaWatts(40, 40, 180, kt);
  assert.equal(north[0], 0);
  assert.equal(north[23], 0);

  const months = SolarSim.rollMonths(north);
  assert.ok(months[5] > months[11] * 1.8, "June/December " + months[5] / months[11]);

  const southKt = SolarSim.ktSeries("balanced", -34);
  const south = SolarSim.poaWatts(-34, 34, 0, southKt);
  const southMonths = SolarSim.rollMonths(south);
  assert.ok(southMonths[11] > southMonths[5], "southern December should beat June");
});

test("seasonal clearness flips south of the equator", () => {
  const north = SolarSim.ktSeries("darkWinter", 47);
  const south = SolarSim.ktSeries("darkWinter", -34);
  assert.ok(north[0] < north[6]);
  assert.ok(south[0] > south[6]);
  assert.equal(south[0], north[6]);
  assert.equal(south[5], north[11]);
});

test("west-facing arrays favor the afternoon", () => {
  const kt = new Array(12).fill(0.6);
  const west = SolarSim.poaWatts(38, 30, 270, kt);
  const east = SolarSim.poaWatts(38, 30, 90, kt);
  // Day of year 81 starts at hour (81 - 1) * 24.
  const start = 80 * 24;
  let westMorning = 0;
  let westAfternoon = 0;
  let eastMorning = 0;
  let eastAfternoon = 0;
  for (let hour = 8; hour <= 10; hour++) {
    westMorning += west[start + hour];
    eastMorning += east[start + hour];
  }
  for (let hour = 14; hour <= 16; hour++) {
    westAfternoon += west[start + hour];
    eastAfternoon += east[start + hour];
  }
  assert.ok(westAfternoon > westMorning, "west afternoon " + westAfternoon + " morning " + westMorning);
  assert.ok(eastMorning > eastAfternoon, "east morning " + eastMorning + " afternoon " + eastAfternoon);
});

test("plane-of-array irradiance stays in a physical range", () => {
  const poa = SolarSim.poaWatts(33.8, 33.8, 180, SolarSim.ktSeries("balanced", 33.8));
  let max = 0;
  for (let i = 0; i < poa.length; i++) if (poa[i] > max) max = poa[i];
  assert.ok(max > 500 && max < 1400, "max POA " + max);
});

test("specific yield is recovered at the reference orientation", () => {
  const input = SolarSim.exampleInput();
  const result = SolarSim.recommend(input);
  assert.equal(result.error, undefined);
  near(result.perKwAtReference, input.specificYield, input.specificYield * 0.01, "anchored yield");
  near(result.perKwAtArray, input.specificYield, input.specificYield * 0.01, "array yield");
  near(result.totals.offset, 1, 0.02, "offset");
  near(result.solarKw, result.annualLoad / input.specificYield, 0.15, "closed-form solar size");
});

test("monthly bills are preserved exactly and hourly days repeat", () => {
  const monthly = SolarSim.LOAD_PRESETS.temperate.monthly;
  const load = SolarSim.buildLoad({
    monthlyKwh: monthly,
    diurnalWeights: SolarSim.DIURNAL.residential.weights,
  });
  const rolled = SolarSim.rollMonths(load);
  monthly.forEach((kwh, month) => near(rolled[month], kwh, 1e-6, SolarSim.MONTH_NAMES[month]));

  const day = [0.4, 0.3, 0.2, 0.2, 0.2, 0.3, 0.5, 0.7, 0.8, 0.7, 0.6, 0.6, 0.6, 0.6, 0.7, 0.8, 1.0, 1.3, 1.5, 1.4, 1.1, 0.8, 0.6, 0.5];
  const hourly = SolarSim.buildLoad({ hourlyKwh: day });
  assert.equal(hourly.length, 8760);
  near(SolarSim.sumOf(hourly), SolarSim.sumOf(day) * 365, 1e-6, "repeated day");
  assert.equal(hourly[24], day[0]);
});

test("dispatch conserves energy and keeps the battery inside its window", () => {
  const input = SolarSim.exampleInput();
  const result = SolarSim.recommend(input);
  const totals = result.totals;
  near(totals.solarToLoad + totals.batteryToLoad + totals.gridImport, totals.load, 1e-6, "load balance");
  near(totals.solarToLoad + totals.solarToBattery + totals.gridExport, totals.pv, 1e-6, "solar balance");
  const limits = result.battery;
  const soc = result.series.soc;
  for (let i = 0; i < soc.length; i++) {
    assert.ok(soc[i] >= limits.nameplate * limits.reserve - 1e-6, "soc low " + soc[i]);
    assert.ok(soc[i] <= limits.nameplate + 1e-6, "soc high " + soc[i]);
  }
  const expectedEnd = totals.socStart + totals.solarToBattery * Math.sqrt(limits.rte) - totals.batteryToLoad / Math.sqrt(limits.rte);
  near(totals.socEnd, expectedEnd, 1e-4, "state of charge balance");
  assert.ok(totals.batteryLoss >= -1e-6, "losses " + totals.batteryLoss);
});

test("a battery does not create energy, and zero solar leaves it idle", () => {
  const input = SolarSim.exampleInput();
  input.offsetTarget = 0;
  input.coverageTarget = 0.5;
  const result = SolarSim.recommend(input);
  assert.equal(result.solarKw, 0);
  assert.equal(result.batteryKwh, 0);
  assert.equal(result.coverageTargetMet, false);
  near(result.totals.coverage, 0, 1e-9, "coverage");
  near(result.totals.batteryToLoad, 0, 1e-9, "discharge");
  assert.ok(result.warnings.some((warning) => /nothing to store/.test(warning)));
  assert.ok(!result.warnings.some((warning) => /knee/.test(warning)));
});

test("storage raises on-site coverage and the curve does not go backwards", () => {
  const input = SolarSim.exampleInput();
  const result = SolarSim.recommend(input);
  assert.ok(result.totals.coverage + 1e-6 >= result.solarOnly.coverage);
  assert.ok(result.solarOnly.coverage > 0.2 && result.solarOnly.coverage < 0.85, "solar-only " + result.solarOnly.coverage);
  for (let i = 1; i < result.curve.length; i++) {
    assert.ok(result.curve[i].coverage + 1e-9 >= result.curve[i - 1].coverage);
  }
});

test("weekly weather keeps the monthly resource and lowers a fixed battery's coverage", () => {
  const kt = SolarSim.ktSeries("balanced", 33.8);
  // A flat plate sees global horizontal, which the weather pattern rescales
  // to the same monthly total. A tilted plate then turns clear hours into
  // more beam, so its monthly total is allowed to move.
  const smooth = SolarSim.preparePoa(33.8, 0, 180, kt, false);
  const varied = SolarSim.preparePoa(33.8, 0, 180, kt, true);
  const smoothMonths = SolarSim.rollMonths(smooth);
  const variedMonths = SolarSim.rollMonths(varied);
  for (let month = 0; month < 12; month++) {
    near(variedMonths[month], smoothMonths[month], Math.max(1, smoothMonths[month] * 0.002), "month " + month);
  }
  const days = SolarSim.dailyEnergy(varied);
  let min = Infinity;
  let max = 0;
  for (let i = 0; i < days.length; i++) {
    if (days[i] > 0 && days[i] < min) min = days[i];
    if (days[i] > max) max = days[i];
  }
  assert.ok(max / min > 1.4, "day ratio " + max / min);

  const quiet = SolarSim.recommend(Object.assign(SolarSim.exampleInput(), { weather: false, coverageTarget: 0.8 }));
  const noisy = SolarSim.recommend(Object.assign(SolarSim.exampleInput(), { weather: true, coverageTarget: 0.8 }));
  assert.ok(noisy.solarOnly.coverage <= quiet.solarOnly.coverage + 0.005);
});

test("a north-facing roof in the northern hemisphere needs a larger array", () => {
  const aimed = SolarSim.recommend(SolarSim.exampleInput());
  const backward = SolarSim.recommend(Object.assign(SolarSim.exampleInput(), { tilt: 40, azimuth: 0 }));
  assert.ok(
    backward.perKwAtArray < aimed.perKwAtArray * 0.8,
    backward.perKwAtArray + " vs " + aimed.perKwAtArray
  );
  assert.ok(backward.solarKw > aimed.solarKw);
});

test("extra loss increases the array, and a coverage target below solar-only needs no battery", () => {
  const base = SolarSim.recommend(SolarSim.exampleInput());
  const shaded = SolarSim.recommend(Object.assign(SolarSim.exampleInput(), { extraLoss: 0.2 }));
  assert.ok(shaded.solarKw > base.solarKw * 1.15);

  const easy = SolarSim.recommend(Object.assign(SolarSim.exampleInput(), { coverageTarget: 0.05 }));
  assert.equal(easy.batteryKwh, 0);
  assert.equal(easy.coverageTargetMet, true);
});

test("winter load at high latitude cannot be fully covered by a daily battery", () => {
  const location = SolarSim.LOCATIONS.find((item) => item.id === "london");
  const aim = SolarSim.referenceOrientation(location.lat);
  const result = SolarSim.recommend({
    monthlyKwh: SolarSim.LOAD_PRESETS.cold.monthly.slice(),
    diurnal: "residential",
    lat: location.lat,
    monthlyKt: SolarSim.ktSeries(location.shape, location.lat),
    specificYield: location.yield,
    tilt: aim.tilt,
    azimuth: aim.azimuth,
    extraLoss: 0,
    dcAcRatio: 1.15,
    offsetTarget: 1,
    coverageTarget: 0.98,
    reserve: 0.1,
    rte: 0.9,
    cRate: 0.5,
    weather: true,
    importRate: 0.18,
  });
  assert.equal(result.coverageTargetMet, false);
  assert.ok(result.maxCoverage < 0.98, "max coverage " + result.maxCoverage);
  assert.ok(result.warnings.length > 0);
});

test("exports match the import price, and only surplus kilowatt-hours are paid at year end", () => {
  assert.equal(SolarSim.NET_SURPLUS_RATE, 0.024);

  const base = SolarSim.exampleInput();
  delete base.schedule;
  const rated = SolarSim.recommend(Object.assign({}, base, { importRate: 0.2 }));
  const ignored = SolarSim.recommend(Object.assign({}, base, { importRate: 0.2, exportRate: 0 }));
  assert.ok(rated.totals.gridExport > 0);
  near(rated.bill.before.total, rated.annualLoad * 0.2, 1e-4, "flat before");
  assert.ok(rated.bill.after.total < rated.bill.before.total);
  near(ignored.bill.after.total, rated.bill.after.total, 1e-6, "a separate export price is ignored");

  const flat = SolarSim.flatSchedule(0.5);
  const imports = new Float64Array(SolarSim.HOURS);
  const exports = new Float64Array(SolarSim.HOURS);
  imports[0] = 10;
  exports[1] = 4;
  const matched = SolarSim.priceYear(imports, exports, flat);
  near(matched.total, 3, 1e-9, "matched export offsets at retail");
  near(matched.forfeited, 0, 1e-9, "no leftover credit");
  near(matched.surplusKwh, 0, 1e-9, "no surplus kilowatt-hours");

  exports[1] = 16;
  const surplus = SolarSim.priceYear(imports, exports, flat);
  const nsc = 6 * SolarSim.NET_SURPLUS_RATE;
  near(surplus.surplusKwh, 6, 1e-9, "six surplus kilowatt-hours");
  near(surplus.surplusCredit, nsc, 1e-9, "surplus paid at the net surplus rate");
  near(surplus.total, -nsc, 1e-9, "only the surplus rate is paid");
  near(surplus.forfeited, 3 - nsc, 1e-9, "leftover retail credit is not paid");

  const tou = SolarSim.flatSchedule(0.1);
  tou.periods.push({ id: "peak", name: "Peak", importRate: 0.5 });
  for (let col = 0; col < 4; col++) tou.grid[1][col] = 1;
  const touImports = new Float64Array(SolarSim.HOURS);
  const touExports = new Float64Array(SolarSim.HOURS);
  touImports[0] = 10;
  touExports[1] = 4;
  const arbitrage = SolarSim.priceYear(touImports, touExports, tou);
  near(arbitrage.exportCredit, 2, 1e-9, "the four kilowatt-hours are credited at $0.50");
  near(arbitrage.surplusKwh, 0, 1e-9, "still a net importer");
  near(arbitrage.total, 0, 1e-9, "retail credit covers the import");
  near(arbitrage.forfeited, 1, 1e-9, "the extra dollar of retail credit expires");
});

test("the California schedule prices peak above noon and starts with no tiers", () => {
  const schedule = SolarSim.californiaSchedule();
  assert.equal(schedule.grid[16][0], 3);
  assert.equal(schedule.grid[16][1], 2);
  assert.equal(schedule.grid[16][2], 1);
  assert.equal(schedule.grid[12][0], 0);
  assert.equal(SolarSim.HOUR_META[0].weekday, SolarSim.YEAR_START_WEEKDAY);

  const imports = new Float64Array(SolarSim.HOURS);
  const exports = new Float64Array(SolarSim.HOURS);
  let peak = -1;
  let noon = -1;
  let weekendPeak = -1;
  for (let i = 0; i < SolarSim.HOURS; i++) {
    const meta = SolarSim.HOUR_META[i];
    if (meta.month !== 6) continue;
    if (meta.weekday >= 1 && meta.weekday <= 5 && meta.hour === 16 && peak < 0) peak = i;
    if (meta.weekday >= 1 && meta.weekday <= 5 && meta.hour === 12 && noon < 0) noon = i;
    if ((meta.weekday === 0 || meta.weekday === 6) && meta.hour === 16 && weekendPeak < 0) weekendPeak = i;
  }
  assert.ok(peak > 0 && noon > 0 && weekendPeak > 0);
  assert.equal(schedule.tiers.length, 0);
  imports[peak] = 10;
  imports[noon] = 10;
  const priced = SolarSim.priceYear(imports, exports, schedule);
  const energy = 10 * 0.57 + 10 * 0.38;
  near(priced.tiers, 0, 1e-9, "no tier charge");
  near(priced.energyImport, energy, 1e-9, "peak and noon use their hour prices");
  near(priced.total, energy + schedule.fixedMonthly * 12, 1e-6, "two summer hours");

  const above = new Float64Array(SolarSim.HOURS);
  above[0] = 500;
  const plain = SolarSim.priceYear(above, exports, schedule);
  near(plain.tiers, 0, 1e-9, "still no tier");
  near(plain.energyImport, 500 * 0.38, 1e-6, "January midnight is winter off-peak");

  let expected = 0;
  for (let i = 0; i < SolarSim.HOURS; i++) {
    const meta = SolarSim.HOUR_META[i];
    const column = (meta.month >= 5 && meta.month <= 8 ? 0 : 2) + (meta.weekday === 0 || meta.weekday === 6 ? 1 : 0);
    expected += schedule.periods[schedule.grid[meta.hour][column]].importRate;
  }
  expected /= SolarSim.HOURS;
  near(SolarSim.averageImportRate(schedule), expected, 1e-12, "year average");
  near(SolarSim.averageImportRate(SolarSim.flatSchedule(0.2)), 0.2, 1e-12, "flat average");
  assert.ok(expected > 0.38 && expected < 0.45, "mostly off-peak, got " + expected);

  imports[weekendPeak] = 5;
  const withExport = SolarSim.priceYear(imports, exports, schedule);
  exports[peak] = 4;
  const credited = SolarSim.priceYear(imports, exports, schedule);
  near(credited.exportCredit - withExport.exportCredit, 4 * 0.57, 1e-9, "summer peak export credited at the import price");
  assert.ok(credited.total < withExport.total);
});

test("a tier price replaces the hour price until its max, in import order", () => {
  const schedule = SolarSim.flatSchedule(0.9);
  schedule.periods.push({ id: "cheap", name: "Cheap", importRate: 0.1 });
  schedule.grid[0] = [1, 1, 1, 1];
  schedule.tiers = [
    { upToKwh: 100, price: 0.3 },
    { upToKwh: null, price: null },
  ];
  const imports = new Float64Array(SolarSim.HOURS);
  const exports = new Float64Array(SolarSim.HOURS);
  imports[0] = 80;
  imports[1] = 50;
  const priced = SolarSim.priceYear(imports, exports, schedule);
  near(priced.tiers, 100 * 0.3, 1e-9, "one hundred kilowatt-hours at the tier price");
  near(priced.energyImport, 30 * 0.9, 1e-9, "the later kilowatt-hours keep the hour price");
});

test("removing a period remaps the grid back onto the base period", () => {
  const grid = [
    [0, 1, 2, 3],
    [3, 2, 1, 0],
  ];
  SolarSim.reindexGrid(grid, 1);
  assert.deepEqual(grid, [
    [0, 0, 1, 2],
    [2, 1, 0, 0],
  ]);
});

test("payoff is the net installed price divided by first-year savings", () => {
  const result = SolarSim.recommend(SolarSim.exampleInput());
  assert.equal(result.error, undefined);
  assert.ok(result.bill.before.total > result.bill.after.total);
  assert.ok(result.bill.savings > 1);
  const payoff = result.bill.payoff;
  near(payoff.years, payoff.netCost / result.bill.savings, 1e-6, "system payoff");
  near(payoff.solarOnlyYears, payoff.solarNet / result.bill.solarOnlySavings, 1e-6, "solar payoff");
  near(payoff.netCost, payoff.solarCost + payoff.batteryCost, 1e-6, "no incentive by default");

  const paid = SolarSim.recommend(Object.assign(SolarSim.exampleInput(), { incentiveUsd: 5000 }));
  near(paid.bill.payoff.netCost, paid.bill.payoff.solarCost + paid.bill.payoff.batteryCost - 5000, 1e-6, "incentive");
  near(paid.bill.payoff.years, paid.bill.payoff.netCost / paid.bill.savings, 1e-6, "incentive payoff");
});

test("profile text accepts monthly bills, a header, and rejects negatives", () => {
  const csv = fs.readFileSync(path.join(__dirname, "..", "scenarios", "temperate-home.csv"), "utf8");
  const parsed = SolarSim.parseProfile(csv);
  assert.deepEqual(parsed.monthlyKwh, SolarSim.LOAD_PRESETS.temperate.monthly);

  const hours = SolarSim.parseProfile(["hour,kwh"].concat(new Array(24).fill(0).map((_, hour) => hour + ",0.5")).join("\n"));
  assert.equal(hours.hourlyKwh.length, 24);

  const bad = SolarSim.parseProfile("1,2,3\n-4");
  assert.ok(bad.error);

  const twelve = SolarSim.parseProfile("100\n100\n100\n100\n100\n100\n100\n100\n100\n100\n100\n100");
  assert.equal(twelve.monthlyKwh.length, 12);
});

function pad2(value) {
  return String(value).padStart(2, "0");
}

function intervalStamp(year, month, day, hour, minute) {
  return year + "-" + pad2(month) + "-" + pad2(day) + " " + pad2(hour) + ":" + pad2(minute || 0) + ":00";
}

function hourIndex(month, day, hour) {
  let index = 0;
  for (let earlier = 0; earlier < month; earlier++) index += SolarSim.MONTH_DAYS[earlier] * 24;
  return index + (day - 1) * 24 + hour;
}

function fullDayRows(year, month, day, value, unit) {
  const rows = [];
  for (let hour = 0; hour < 24; hour++) {
    rows.push(intervalStamp(year, month, day, hour) + ",3600," + value + "," + (unit || "kWh"));
  }
  return rows;
}

test("a short utility interval export asks for a full day", () => {
  const sample = [
    "\uFEFFStart Datetime,Duration,Incoming Usage,Outgoing Usage,Net Usage,Unit,Net Cost",
    "2025-12-01 00:00:00,3600,0.43,0.0,0.43,kWh,0.14",
    "2025-12-01 01:00:00,3600,0.53,0.0,0.53,kWh,0.17",
  ].join("\n");
  const parsed = SolarSim.parseProfile(sample);
  assert.ok(parsed.error);
  assert.doesNotMatch(parsed.error, /Could not read a number/);
  assert.match(parsed.error, /Incoming Usage/);
  assert.match(parsed.error, /full day/i);
});

test("a utility day uses incoming usage and repeats that average day", () => {
  const rows = [];
  for (let hour = 0; hour < 24; hour++) {
    rows.push(intervalStamp(2025, 12, 1, hour) + ",3600,0.5,0.1,0.4,kWh,0.1");
  }
  const parsed = SolarSim.parseProfile(
    ["Start Datetime,Duration,Incoming Usage,Outgoing Usage,Net Usage,Unit,Net Cost"].concat(rows).join("\n")
  );
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.hourlyKwh.length, 24);
  parsed.hourlyKwh.forEach((value) => near(value, 0.5, 1e-9, "incoming hour"));
  assert.equal(parsed.interval.column, "Incoming Usage");
  near(parsed.interval.outgoingKwh, 2.4, 1e-9, "outgoing");
  assert.match(parsed.note, /not added/);
  assert.match(parsed.note, /average day/);

  const file = SolarSim.parseProfile(fs.readFileSync(path.join(__dirname, "..", "scenarios", "utility-interval-day.csv"), "utf8"));
  assert.equal(file.hourlyKwh.length, 24);
  near(file.hourlyKwh[10], 0.45, 1e-9, "scenario incoming");
  assert.match(file.note, /not added/);
});

test("sub-hourly intervals sum into the clock hour, including a split hour", () => {
  const rows = [];
  for (let hour = 0; hour < 24; hour++) {
    if (hour === 0 || hour === 1 || hour === 3) continue;
    rows.push(intervalStamp(2025, 6, 2, hour) + ",3600,0.25,kWh");
  }
  for (let step = 0; step < 4; step++) {
    const minute = step * 15;
    rows.push("2025-06-02 03:" + pad2(minute) + ":00,900,0.1,kWh");
  }
  rows.push("2025-06-02 00:30:00,3600,1,kWh");
  const parsed = SolarSim.parseProfile(
    ["Start Datetime,Duration,Incoming Usage,Unit"].concat(rows).join("\n")
  );
  assert.equal(parsed.hourlyKwh.length, 24);
  near(parsed.hourlyKwh[3], 0.4, 1e-9, "fifteen minute sum");
  near(parsed.hourlyKwh[0], 0.5, 1e-9, "hour before the boundary");
  near(parsed.hourlyKwh[1], 0.5, 1e-9, "hour after the boundary");
  near(parsed.hourlyKwh[2], 0.25, 1e-9, "unchanged hour");
});

test("watt-hours, kilowatts, and a duration written as H:M:S convert to kWh", () => {
  const wh = SolarSim.parseProfile(
    ["Start Datetime,Duration,Incoming Usage,Unit"].concat(fullDayRows(2025, 4, 3, 430, "Wh")).join("\n")
  );
  assert.equal(wh.hourlyKwh.length, 24);
  wh.hourlyKwh.forEach((value) => near(value, 0.43, 1e-12, "Wh hour"));

  const rows = fullDayRows(2025, 4, 4, 2, "kW");
  rows[0] = "2025-04-04 00:00:00,1:00:00,2,kW";
  const power = SolarSim.parseProfile(["Start Datetime,Duration,Incoming Usage,Unit"].concat(rows).join("\n"));
  assert.equal(power.hourlyKwh.length, 24);
  power.hourlyKwh.forEach((value) => near(value, 2, 1e-9, "kW hour"));
});

test("fourteen days in one month build a year and copy the other months", () => {
  const rows = [];
  for (let day = 1; day <= 14; day++) {
    for (let hour = 0; hour < 24; hour++) {
      if (day === 14 && hour === 5) continue;
      const value = hour === 5 ? 2 : 1;
      rows.push(intervalStamp(2025, 1, day, hour) + ",3600," + value + ",0," + value + ",kWh,0");
    }
  }
  const parsed = SolarSim.parseProfile(
    ["Start Datetime,Duration,Incoming Usage,Outgoing Usage,Net Usage,Unit,Net Cost"].concat(rows).join("\n")
  );
  assert.equal(parsed.hourlyKwh.length, 8760);
  near(parsed.hourlyKwh[hourIndex(0, 14, 5)], 2, 1e-9, "missing hour uses the hour-of-day mean");
  near(parsed.hourlyKwh[hourIndex(0, 14, 0)], 1, 1e-9, "observed January hour");
  near(parsed.hourlyKwh[hourIndex(0, 20, 5)], 2, 1e-9, "later January day");
  near(parsed.hourlyKwh[hourIndex(1, 1, 5)], 2, 1e-9, "February copied hour");
  near(parsed.hourlyKwh[hourIndex(5, 1, 0)], 1, 1e-9, "June copied hour");
  assert.ok(parsed.interval.filledMonths.includes("February"));
  assert.ok(!parsed.interval.filledMonths.includes("January"));
  assert.match(parsed.note, /February/);
  assert.match(parsed.note, /January's average day/);
  assert.match(parsed.note, /Missing hours/);
});

test("Feb 29 keeps its energy on Feb 28", () => {
  const rows = [];
  for (let day = 1; day <= 28; day++) {
    for (let hour = 0; hour < 24; hour++) {
      rows.push(intervalStamp(2024, 2, day, hour) + ",3600,1,kWh");
    }
  }
  rows.push("2024-02-29 00:00:00,3600,3,kWh");
  const parsed = SolarSim.parseProfile(["Start Datetime,Duration,Usage kWh"].concat(rows).join("\n"));
  assert.equal(parsed.hourlyKwh.length, 8760);
  near(parsed.hourlyKwh[hourIndex(1, 28, 0)], 4, 1e-9, "Feb 28 hour 0");
  near(parsed.hourlyKwh[hourIndex(1, 28, 1)], 1, 1e-9, "Feb 28 hour 1");
  near(parsed.hourlyKwh[hourIndex(1, 27, 0)], 1, 1e-9, "Feb 27");
  assert.match(parsed.note, /January/);
  assert.match(parsed.note, /February's average day/);
});

test("the same clock hour in two years is averaged, and a missing duration can be inferred", () => {
  const header = "Start Datetime,Duration,Incoming Usage,Unit";
  const rows = [];
  for (const year of [2024, 2025]) {
    for (let hour = 0; hour < 24; hour++) {
      const value = year === 2024 ? 1 : 3;
      rows.push(intervalStamp(year, 8, 1, hour) + ",3600," + value + ",kWh");
    }
  }
  const averaged = SolarSim.parseProfile([header].concat(rows).join("\n"));
  assert.equal(averaged.hourlyKwh.length, 24);
  averaged.hourlyKwh.forEach((value) => near(value, 2, 1e-9, "two-year hour"));

  const inferred = ["Start Datetime,Duration,Incoming Usage,Unit"];
  for (let hour = 0; hour < 24; hour++) {
    const duration = hour === 23 ? "3600" : "";
    inferred.push(intervalStamp(2025, 5, 1, hour) + "," + duration + ",0.2,kWh");
  }
  const parsed = SolarSim.parseProfile(inferred.join("\n"));
  assert.equal(parsed.hourlyKwh.length, 24);
  parsed.hourlyKwh.forEach((value) => near(value, 0.2, 1e-9, "inferred hour"));

  const openEnded = SolarSim.parseProfile("Start Datetime,Incoming Usage,Unit\n2025-05-01 00:00:00,0.2,kWh\n");
  assert.match(openEnded.error, /duration/i);
  assert.doesNotMatch(openEnded.error, /Could not read a number/);
});

test("the page is wired to the model without a build step", () => {
  const root = path.join(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(html, /js\/model\.js/);
  assert.match(html, /js\/charts\.js/);
  assert.match(html, /js\/app\.js/);
  assert.match(html, /css\/styles\.css/);
  assert.match(html, /id="touGrid"/);
  assert.match(html, /id="billHero"/);
  assert.match(html, /id="sizeHero"/);
  assert.doesNotMatch(html, /cdn\.|unpkg|googleapis|jsdelivr/i);
  assert.equal(fs.existsSync(path.join(root, ".nojekyll")), true);
  assert.equal(fs.existsSync(path.join(root, "favicon.svg")), true);
});
