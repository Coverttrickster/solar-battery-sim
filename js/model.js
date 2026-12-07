/*
 * Solar Sizing Lab — hourly model.
 * Created by James Christian Short
 *
 * Pipeline:
 *   1. Spread a utility profile across 8,760 hours.
 *      An interval export is binned onto clock hours first.
 *   2. Place the sun (Cooper declination, solar noon at 12:00).
 *      A Haurwitz clear-sky shape sets the hourly peaks. Monthly
 *      clearness sets the monthly total. The weekly weather pattern
 *      moves that total between brighter and dimmer days. Erbs splits
 *      each hour into beam and diffuse, then an isotropic sky and a
 *      ground reflection land on the array.
 *   3. Scale that geometry so a latitude-tilt, equator-facing 1 kW
 *      array at a DC/AC ratio of 1.15 produces the specific yield.
 *   4. Size solar from annual energy. A battery does not create kWh.
 *   5. Dispatch self-consumption and size the battery from on-site coverage.
 *   6. Price the year on a time-of-use grid. Imports and exports use the same
 *      retail price. A year-end true-up pays net surplus kilowatt-hours and
 *      does not pay out leftover retail credit. Then monthly tiers and a fixed charge.
 *
 * No network, no build step. The browser and the Node tests both load this file.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SolarSim = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DEG = Math.PI / 180;
  const GSC = 1367;
  const ALBEDO = 0.2;
  const REF_DC_AC = 1.15;
  const HOURS = 8760;
  const KNEE_SLOPE = 0.004;
  // 1 January 2026 is a Thursday. Sunday is 0. The year has no leap day.
  const YEAR_START_WEEKDAY = 4;

  const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
  ];
  const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  const HOUR_META = [];
  {
    let index = 0;
    for (let month = 0; month < 12; month++) {
      for (let day = 0; day < MONTH_DAYS[month]; day++) {
        let n = day + 1;
        for (let earlier = 0; earlier < month; earlier++) n += MONTH_DAYS[earlier];
        for (let hour = 0; hour < 24; hour++) {
          HOUR_META.push({
            month,
            day,
            hour,
            n,
            index,
            weekday: (YEAR_START_WEEKDAY + (n - 1)) % 7,
          });
          index += 1;
        }
      }
    }
  }

  // Relative daily multipliers. Normalized to a mean of 1, then rescaled
  // again inside each month so weather changes the shape of the month
  // without changing its total solar resource.
  const WEATHER_RAW = [1.15, 1.08, 1.0, 0.95, 0.78, 0.55, 1.12];
  const WEATHER_MEAN = WEATHER_RAW.reduce((sum, value) => sum + value, 0) / WEATHER_RAW.length;
  const WEATHER = WEATHER_RAW.map((value) => value / WEATHER_MEAN);

  const CLEARNESS = {
    balanced: {
      name: "Balanced year",
      detail: "A moderate seasonal swing, typical of a humid mid-latitude city.",
      kt: [0.45, 0.48, 0.51, 0.53, 0.55, 0.56, 0.57, 0.56, 0.54, 0.50, 0.46, 0.43],
    },
    clear: {
      name: "Clear winters",
      detail: "High clearness most of the year, as in the sunny interior West.",
      kt: [0.62, 0.64, 0.67, 0.70, 0.73, 0.75, 0.72, 0.70, 0.72, 0.70, 0.66, 0.62],
    },
    darkWinter: {
      name: "Dark winters",
      detail: "Short, cloudy winters. Geometry and cloud both cut winter sun.",
      kt: [0.32, 0.36, 0.42, 0.48, 0.52, 0.54, 0.56, 0.54, 0.48, 0.40, 0.32, 0.28],
    },
    summerClouds: {
      name: "Cloudy summers",
      detail: "A wet-season dip in summer clearness, with brighter winters.",
      kt: [0.58, 0.60, 0.60, 0.58, 0.52, 0.46, 0.46, 0.48, 0.50, 0.55, 0.56, 0.56],
    },
  };

  const LOCATIONS = [
    { id: "phoenix", name: "Phoenix", lat: 33.4, yield: 1800, shape: "clear" },
    { id: "los-angeles", name: "Los Angeles", lat: 34.1, yield: 1650, shape: "clear" },
    { id: "denver", name: "Denver", lat: 39.7, yield: 1600, shape: "clear" },
    { id: "atlanta", name: "Atlanta", lat: 33.8, yield: 1450, shape: "balanced" },
    { id: "miami", name: "Miami", lat: 25.8, yield: 1500, shape: "summerClouds" },
    { id: "chicago", name: "Chicago", lat: 41.9, yield: 1300, shape: "balanced" },
    { id: "boston", name: "Boston", lat: 42.4, yield: 1350, shape: "balanced" },
    { id: "seattle", name: "Seattle", lat: 47.6, yield: 1150, shape: "darkWinter" },
    { id: "london", name: "London", lat: 51.5, yield: 980, shape: "darkWinter" },
    { id: "sydney", name: "Sydney", lat: -33.9, yield: 1500, shape: "balanced" },
    { id: "custom", name: "Custom", lat: 38, yield: 1450, shape: "balanced" },
  ];

  const LOAD_PRESETS = {
    temperate: {
      name: "Temperate home",
      detail: "About 11,000 kWh with a summer air-conditioning bump.",
      monthly: [950, 840, 800, 720, 800, 1050, 1200, 1150, 900, 740, 820, 980],
    },
    hot: {
      name: "Hot-summer home",
      detail: "Cooling dominates. Winter bills are the small ones.",
      monthly: [700, 650, 750, 900, 1200, 1600, 1850, 1800, 1400, 1000, 720, 680],
    },
    cold: {
      name: "Cold-winter home",
      detail: "Electric heat. The array is weakest when the house needs it most.",
      monthly: [1800, 1600, 1400, 1000, 700, 600, 620, 640, 750, 1100, 1500, 1900],
    },
    apartment: {
      name: "Small apartment",
      detail: "A smaller bill with the same summer shape.",
      monthly: [420, 380, 360, 340, 380, 460, 520, 500, 400, 350, 370, 420],
    },
  };

  const DIURNAL = {
    residential: {
      name: "Evening peak",
      detail: "Modest use at midday and a peak after 5 p.m.",
      weights: [0.028, 0.024, 0.022, 0.021, 0.021, 0.024, 0.032, 0.042, 0.046, 0.044, 0.042, 0.041, 0.040, 0.040, 0.041, 0.044, 0.052, 0.064, 0.074, 0.072, 0.062, 0.050, 0.040, 0.034],
    },
    evening: {
      name: "Late evening",
      detail: "The house is quiet while the sun is up. Storage does more of the work.",
      weights: [0.030, 0.026, 0.022, 0.020, 0.020, 0.022, 0.026, 0.030, 0.032, 0.030, 0.028, 0.028, 0.028, 0.028, 0.030, 0.034, 0.044, 0.060, 0.080, 0.086, 0.080, 0.070, 0.056, 0.040],
    },
    midday: {
      name: "Midday peak",
      detail: "Someone is home during the day, so more of the bill lands on the solar hours.",
      weights: [0.022, 0.020, 0.018, 0.018, 0.018, 0.022, 0.030, 0.040, 0.050, 0.058, 0.068, 0.070, 0.070, 0.066, 0.058, 0.054, 0.048, 0.044, 0.040, 0.038, 0.034, 0.030, 0.026, 0.024],
    },
    flat: {
      name: "Flat",
      detail: "The same load every hour. A reference shape, not a house.",
      weights: new Array(24).fill(1),
    },
  };

  const SEASONS = {
    mildSummer: {
      name: "Mild summer peak",
      weights: LOAD_PRESETS.temperate.monthly.slice(),
    },
    summer: {
      name: "Strong summer peak",
      weights: LOAD_PRESETS.hot.monthly.slice(),
    },
    winter: {
      name: "Winter peak",
      weights: LOAD_PRESETS.cold.monthly.slice(),
    },
    even: {
      name: "Even across months",
      weights: new Array(12).fill(1),
    },
  };

  function sumOf(values) {
    let total = 0;
    for (let i = 0; i < values.length; i++) total += values[i];
    return total;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function normalized(weights) {
    const total = sumOf(weights);
    if (!(total > 0)) throw new Error("A shape needs positive weight.");
    return weights.map((value) => value / total);
  }

  function ktSeries(shapeId, lat) {
    const shape = CLEARNESS[shapeId] || CLEARNESS.balanced;
    const kt = shape.kt.slice();
    if (lat < 0) return kt.slice(6).concat(kt.slice(0, 6));
    return kt;
  }

  function referenceOrientation(lat) {
    return {
      tilt: Math.min(Math.abs(lat), 60),
      azimuth: lat >= 0 ? 180 : 0,
    };
  }

  function distributeAnnual(total, weights) {
    const shares = normalized(weights);
    return shares.map((share) => total * share);
  }

  function declinationRad(dayOfYear) {
    return 23.45 * DEG * Math.sin((2 * Math.PI * (284 + dayOfYear)) / 365);
  }

  function hourAngleRad(hourIndex) {
    return (hourIndex + 0.5 - 12) * 15 * DEG;
  }

  function cosZenith(latRad, dec, omega) {
    return Math.sin(latRad) * Math.sin(dec) + Math.cos(latRad) * Math.cos(dec) * Math.cos(omega);
  }

  // Duffie & Beckman incidence angle.
  // gamma is radians from due south, east negative, west positive.
  function cosIncidence(latRad, dec, omega, tiltRad, gammaRad) {
    const sinDec = Math.sin(dec);
    const cosDec = Math.cos(dec);
    const sinLat = Math.sin(latRad);
    const cosLat = Math.cos(latRad);
    const sinTilt = Math.sin(tiltRad);
    const cosTilt = Math.cos(tiltRad);
    const sinGamma = Math.sin(gammaRad);
    const cosGamma = Math.cos(gammaRad);
    const cosOmega = Math.cos(omega);
    const sinOmega = Math.sin(omega);
    return (
      sinDec * sinLat * cosTilt -
      sinDec * cosLat * sinTilt * cosGamma +
      cosDec * cosLat * cosTilt * cosOmega +
      cosDec * sinLat * sinTilt * cosGamma * cosOmega +
      cosDec * sinTilt * sinGamma * sinOmega
    );
  }

  function erbsDiffuseFraction(kt) {
    if (kt <= 0.22) return clamp(1 - 0.09 * kt, 0, 1);
    if (kt <= 0.8) {
      const kt2 = kt * kt;
      const kd = 0.9511 - 0.1604 * kt + 4.388 * kt2 - 16.638 * kt2 * kt + 12.336 * kt2 * kt2;
      return clamp(kd, 0, 1);
    }
    return 0.165;
  }

  function compassToGamma(azimuthCompass) {
    return ((azimuthCompass - 180) * Math.PI) / 180;
  }

  // Haurwitz clear-sky global horizontal irradiance, W/m².
  // cosZ is the cosine of the zenith angle (sin of the solar altitude).
  function haurwitz(cosZ) {
    if (cosZ <= 0.02) return 0;
    return 1098 * cosZ * Math.exp(-0.057 / cosZ);
  }

  function poaWatts(latDeg, tiltDeg, azimuthCompass, monthlyKt, weather) {
    const lat = latDeg * DEG;
    const tilt = tiltDeg * DEG;
    const gamma = compassToGamma(azimuthCompass);
    const cosTilt = Math.cos(tilt);
    const skyView = (1 + cosTilt) / 2;
    const groundView = (1 - cosTilt) / 2;
    const cosZ = new Float64Array(HOURS);
    const extraterrestrial = new Float64Array(HOURS);
    const provisional = new Float64Array(HOURS);
    const target = new Array(12).fill(0);
    const weightSum = new Array(12).fill(0);

    for (let i = 0; i < HOURS; i++) {
      const meta = HOUR_META[i];
      const dec = declinationRad(meta.n);
      const omega = hourAngleRad(meta.hour);
      const zenith = cosZenith(lat, dec, omega);
      if (zenith <= 0) continue;
      cosZ[i] = zenith;
      const gon = GSC * (1 + 0.033 * Math.cos((2 * Math.PI * meta.n) / 365));
      const horizontal = gon * zenith;
      extraterrestrial[i] = horizontal;
      const dayFactor = weather ? WEATHER[(meta.n - 1) % 7] : 1;
      provisional[i] = haurwitz(zenith) * dayFactor;
      target[meta.month] += clamp(monthlyKt[meta.month], 0.05, 0.85) * horizontal;
      weightSum[meta.month] += provisional[i];
    }

    const out = new Float64Array(HOURS);
    for (let i = 0; i < HOURS; i++) {
      if (cosZ[i] <= 0 || extraterrestrial[i] <= 0) continue;
      const meta = HOUR_META[i];
      const scale = weightSum[meta.month] > 0 ? target[meta.month] / weightSum[meta.month] : 0;
      const ghi = provisional[i] * scale;
      const ktHour = clamp(ghi / extraterrestrial[i], 0, 1);
      let beam = 0;
      let diffuse;

      if (cosZ[i] < 0.1) {
        // The direct-beam split is unstable when the sun is on the horizon.
        diffuse = ghi;
      } else {
        const dhi = ghi * erbsDiffuseFraction(ktHour);
        const dni = (ghi - dhi) / cosZ[i];
        const dec = declinationRad(meta.n);
        const omega = hourAngleRad(meta.hour);
        beam = dni * Math.max(0, cosIncidence(lat, dec, omega, tilt, gamma));
        diffuse = dhi;
      }

      out[i] = beam + diffuse * skyView + ALBEDO * ghi * groundView;
    }
    return out;
  }

  function preparePoa(lat, tilt, azimuth, monthlyKt, weather) {
    return poaWatts(lat, tilt, azimuth, monthlyKt, Boolean(weather));
  }

  function annualPerKw(poa, dcAcRatio, climateScale, extraLoss) {
    const scale = climateScale * (1 - extraLoss);
    const clip = 1 / dcAcRatio;
    let energy = 0;
    let clipped = 0;
    for (let i = 0; i < poa.length; i++) {
      const dc = (poa[i] / 1000) * scale;
      const ac = dc > clip ? clip : dc;
      energy += ac;
      if (dc > clip) clipped += dc - clip;
    }
    return { kwhPerKw: energy, clippedPerKw: clipped };
  }

  function calibrateClimate(poaRef, specificYield) {
    let low = 0.05;
    let high = 4;
    let scale = 1;
    for (let step = 0; step < 28; step++) {
      scale = (low + high) / 2;
      const produced = annualPerKw(poaRef, REF_DC_AC, scale, 0).kwhPerKw;
      if (produced < specificYield) low = scale;
      else high = scale;
    }
    return (low + high) / 2;
  }

  function pvSeriesFromPoa(poa, dcKw, dcAcRatio, climateScale, extraLoss) {
    const ac = new Float64Array(poa.length);
    const perKw = dcKw;
    const scale = climateScale * (1 - extraLoss);
    const clip = perKw / dcAcRatio;
    let clipped = 0;
    for (let i = 0; i < poa.length; i++) {
      const dc = perKw * (poa[i] / 1000) * scale;
      if (dc > clip) {
        ac[i] = clip;
        clipped += dc - clip;
      } else {
        ac[i] = dc;
      }
    }
    return { ac, clippedKwh: clipped };
  }

  function buildLoad(input) {
    if (input.hourlyKwh && input.hourlyKwh.length) {
      const hourly = input.hourlyKwh;
      if (hourly.length !== 24 && hourly.length !== HOURS) {
        throw new Error("An hourly profile needs 24 values or 8,760 values.");
      }
      const load = new Float64Array(HOURS);
      if (hourly.length === HOURS) {
        for (let i = 0; i < HOURS; i++) load[i] = hourly[i];
      } else {
        for (let i = 0; i < HOURS; i++) load[i] = hourly[i % 24];
      }
      return load;
    }

    const monthly = input.monthlyKwh;
    if (!monthly || monthly.length !== 12) throw new Error("A monthly profile needs 12 values.");
    const shape = normalized(input.diurnalWeights || DIURNAL.residential.weights);
    const load = new Float64Array(HOURS);
    let index = 0;
    for (let month = 0; month < 12; month++) {
      const perDay = monthly[month] / MONTH_DAYS[month];
      for (let day = 0; day < MONTH_DAYS[month]; day++) {
        for (let hour = 0; hour < 24; hour++) load[index++] = perDay * shape[hour];
      }
    }
    return load;
  }

  function emptyTotals() {
    return {
      load: 0,
      pv: 0,
      solarToLoad: 0,
      batteryToLoad: 0,
      solarToBattery: 0,
      gridImport: 0,
      gridExport: 0,
      coverage: 0,
      offset: 0,
      socStart: 0,
      socEnd: 0,
    };
  }

  function batteryLimits(battery) {
    const nameplate = Math.max(0, battery.kwh || 0);
    const reserve = clamp(battery.reserve == null ? 0.1 : battery.reserve, 0, 0.8);
    const rte = clamp(battery.rte == null ? 0.9 : battery.rte, 0.5, 1);
    const cRate = Math.max(0, battery.cRate == null ? 0.5 : battery.cRate);
    return {
      nameplate,
      reserve,
      rte,
      cRate,
      minSoc: nameplate * reserve,
      maxSoc: nameplate,
      power: nameplate * cRate,
      etaC: Math.sqrt(rte),
      etaD: Math.sqrt(rte),
    };
  }

  function dispatch(load, pv, battery, trace) {
    const limits = batteryLimits(battery);
    const totals = emptyTotals();
    let soc = limits.nameplate === 0 ? 0 : (limits.minSoc + limits.maxSoc) / 2;
    totals.socStart = soc;

    const series = trace
      ? {
          gridImport: new Float64Array(load.length),
          gridExport: new Float64Array(load.length),
          solarToLoad: new Float64Array(load.length),
          batteryToLoad: new Float64Array(load.length),
          solarToBattery: new Float64Array(load.length),
          soc: new Float64Array(load.length),
        }
      : null;

    for (let i = 0; i < load.length; i++) {
      const solar = pv[i];
      const demand = load[i];
      const direct = solar < demand ? solar : demand;
      let surplus = solar - direct;
      let deficit = demand - direct;
      let charged = 0;
      let discharged = 0;

      if (limits.nameplate > 0 && surplus > 0 && limits.power > 0 && soc < limits.maxSoc) {
        const room = (limits.maxSoc - soc) / limits.etaC;
        charged = Math.min(surplus, limits.power, room);
        soc += charged * limits.etaC;
        surplus -= charged;
      }

      if (limits.nameplate > 0 && deficit > 0 && limits.power > 0 && soc > limits.minSoc) {
        const available = (soc - limits.minSoc) * limits.etaD;
        discharged = Math.min(deficit, limits.power, available);
        soc -= discharged / limits.etaD;
        deficit -= discharged;
      }

      totals.load += demand;
      totals.pv += solar;
      totals.solarToLoad += direct;
      totals.batteryToLoad += discharged;
      totals.solarToBattery += charged;
      totals.gridImport += deficit;
      totals.gridExport += surplus;

      if (series) {
        series.solarToLoad[i] = direct;
        series.solarToBattery[i] = charged;
        series.batteryToLoad[i] = discharged;
        series.gridImport[i] = deficit;
        series.gridExport[i] = surplus;
        series.soc[i] = soc;
      }
    }

    totals.socEnd = soc;
    totals.coverage = totals.load > 0 ? (totals.solarToLoad + totals.batteryToLoad) / totals.load : 0;
    totals.offset = totals.load > 0 ? totals.pv / totals.load : 0;
    totals.batteryLoss =
      totals.solarToBattery - totals.batteryToLoad - (totals.socEnd - totals.socStart);
    return { totals, series };
  }

  function rollMonths(series) {
    const months = new Array(12).fill(0);
    for (let i = 0; i < series.length; i++) months[HOUR_META[i].month] += series[i];
    return months;
  }

  function dailyEnergy(series) {
    const days = new Float64Array(365);
    for (let day = 0; day < 365; day++) {
      const start = day * 24;
      let total = 0;
      for (let hour = 0; hour < 24; hour++) total += series[start + hour];
      days[day] = total;
    }
    return days;
  }

  function weatherMultiplier(dayOfYear, enabled) {
    if (!enabled) return 1;
    return WEATHER[(dayOfYear - 1) % 7];
  }

  function roundSolarKw(exact) {
    if (!(exact > 0)) return 0;
    const rounded = Math.round(exact * 10) / 10;
    return rounded > 0 ? rounded : 0.1;
  }

  function roundUpHalf(value) {
    if (!(value > 0)) return 0;
    return Math.ceil(value * 2 - 1e-9) / 2;
  }

  function roundHalf(value) {
    return Math.round(value * 2) / 2;
  }

  function batterySweep(load, pv, battery, capKwh) {
    const points = [];
    const step = capKwh > 50 ? 2 : 1;
    for (let kwh = 0; kwh <= capKwh + 1e-9; kwh += step) {
      const { totals } = dispatch(load, pv, Object.assign({}, battery, { kwh }), false);
      points.push({
        kwh,
        coverage: totals.coverage,
        gridImport: totals.gridImport,
        gridExport: totals.gridExport,
      });
    }
    if (points[points.length - 1].kwh < capKwh) {
      const { totals } = dispatch(load, pv, Object.assign({}, battery, { kwh: capKwh }), false);
      points.push({
        kwh: capKwh,
        coverage: totals.coverage,
        gridImport: totals.gridImport,
        gridExport: totals.gridExport,
      });
    }
    return points;
  }

  function sizeForCoverage(points, target) {
    if (points[0].coverage >= target - 1e-6) return 0;
    for (let i = 1; i < points.length; i++) {
      if (points[i].coverage >= target - 1e-6) {
        const left = points[i - 1];
        const right = points[i];
        const span = right.coverage - left.coverage;
        const fraction = span <= 1e-9 ? 1 : (target - left.coverage) / span;
        return left.kwh + fraction * (right.kwh - left.kwh);
      }
    }
    return null;
  }

  function findKnee(points) {
    let knee = points[0];
    let climbing = false;
    for (let i = 1; i < points.length; i++) {
      const dk = points[i].kwh - points[i - 1].kwh;
      if (dk <= 0) continue;
      const slope = (points[i].coverage - points[i - 1].coverage) / dk;
      if (slope >= KNEE_SLOPE) {
        knee = points[i];
        climbing = true;
      } else {
        climbing = false;
        break;
      }
    }
    if (climbing) knee = points[points.length - 1];
    const last = points[points.length - 1];
    const prev = points[Math.max(0, points.length - 2)];
    const endSlope = last.kwh === prev.kwh ? 0 : (last.coverage - prev.coverage) / (last.kwh - prev.kwh);
    return { knee, stillClimbing: endSlope >= KNEE_SLOPE && knee.kwh === last.kwh };
  }

  function monthlyBreakdown(load, pv, traced) {
    const rows = [];
    for (let month = 0; month < 12; month++) {
      rows.push({
        load: 0,
        pv: 0,
        solarToLoad: 0,
        batteryToLoad: 0,
        solarToBattery: 0,
        gridImport: 0,
        gridExport: 0,
      });
    }
    for (let i = 0; i < load.length; i++) {
      const row = rows[HOUR_META[i].month];
      row.load += load[i];
      row.pv += pv[i];
      row.solarToLoad += traced.series.solarToLoad[i];
      row.batteryToLoad += traced.series.batteryToLoad[i];
      row.solarToBattery += traced.series.solarToBattery[i];
      row.gridImport += traced.series.gridImport[i];
      row.gridExport += traced.series.gridExport[i];
    }
    return rows;
  }

  // Four columns: summer weekday, summer weekend, winter weekday, winter weekend.
  // Summer is June through September, the season the big California utilities use.
  const RATE_COLUMNS = [
    { id: "summerWeekday", season: "Jun–Sep", days: "weekdays", short: "summer weekdays", detail: "June through September, Monday through Friday" },
    { id: "summerWeekend", season: "Jun–Sep", days: "weekends", short: "summer weekends", detail: "June through September, Saturday and Sunday" },
    { id: "winterWeekday", season: "Oct–May", days: "weekdays", short: "winter weekdays", detail: "October through May, Monday through Friday" },
    { id: "winterWeekend", season: "Oct–May", days: "weekends", short: "winter weekends", detail: "October through May, Saturday and Sunday" },
  ];

  function rateColumn(meta) {
    const summer = meta.month >= 5 && meta.month <= 8;
    const weekend = meta.weekday === 0 || meta.weekday === 6;
    return (summer ? 0 : 2) + (weekend ? 1 : 0);
  }

  function emptyGrid(periodIndex) {
    const grid = [];
    for (let hour = 0; hour < 24; hour++) {
      grid.push([periodIndex, periodIndex, periodIndex, periodIndex]);
    }
    return grid;
  }

  function flatSchedule(importRate) {
    return {
      periods: [{ id: "flat", name: "Flat", importRate: importRate }],
      grid: emptyGrid(0),
      tiers: [],
      fixedMonthly: 0,
    };
  }

  // Import prices are a customer-weighted blend of the 2026 residential schedules
  // PG&E E-TOU-C (June 2026), SCE TOU-D-4-9PM (October 2026), and SDG&E TOU-DR1
  // (September 2026), rounded to the cent. Weights are about 5.5, 5.1, and 1.5
  // million customers. Exports are credited at that same retail price, as under
  // NEM 2. The fixed charge is the common base services charge.
  //
  // Net surplus compensation for a relevant period ending in December 2026,
  // rounded to the tenth of a cent: PG&E $0.02804, SCE $0.01943, SDG&E $0.02403,
  // weighted by those same customer counts.
  const NET_SURPLUS_RATE = 0.024;

  function californiaSchedule() {
    const periods = [
      { id: "off", name: "Off-peak", importRate: 0.38 },
      { id: "winter-peak", name: "Winter peak", importRate: 0.47 },
      { id: "summer-weekend", name: "Summer weekend", importRate: 0.51 },
      { id: "summer-peak", name: "Summer peak", importRate: 0.57 },
    ];
    const grid = [];
    for (let hour = 0; hour < 24; hour++) {
      const peak = hour >= 16 && hour < 21;
      grid.push(peak ? [3, 2, 1, 1] : [0, 0, 0, 0]);
    }
    return {
      periods,
      grid,
      tiers: [],
      fixedMonthly: 24,
    };
  }

  function clampRate(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    return clamp(number, 0, 5);
  }

  function normalizeSchedule(schedule) {
    const source = schedule && schedule.periods && schedule.periods.length ? schedule : flatSchedule(0);
    const periods = source.periods.slice(0, 8).map((period, index) => ({
      id: period && period.id ? String(period.id) : "p" + index,
      name: period && period.name ? String(period.name).slice(0, 40) : "Period " + (index + 1),
      importRate: clampRate(period && period.importRate),
    }));
    if (!periods.length) periods.push({ id: "flat", name: "Flat", importRate: 0 });

    const grid = [];
    for (let hour = 0; hour < 24; hour++) {
      const row = source.grid && source.grid[hour];
      const next = [];
      for (let col = 0; col < 4; col++) {
        const raw = row ? Number(row[col]) : 0;
        next.push(Number.isInteger(raw) && raw >= 0 && raw < periods.length ? raw : 0);
      }
      grid.push(next);
    }

    const sourceTiers = source.tiers && source.tiers.length ? source.tiers : [];
    const tiers = sourceTiers.slice(0, 6).map((tier) => {
      const cap = tier && tier.upToKwh != null ? Number(tier.upToKwh) : null;
      const raw = tier && tier.price != null ? Number(tier.price) : null;
      return {
        upToKwh: cap != null && Number.isFinite(cap) ? Math.max(0, cap) : null,
        price: raw != null && Number.isFinite(raw) ? clampRate(raw) : null,
      };
    });

    const fixed = Number(source.fixedMonthly);
    return {
      periods,
      grid,
      tiers,
      fixedMonthly: Number.isFinite(fixed) ? clamp(fixed, 0, 500) : 0,
    };
  }

  function reindexGrid(grid, removedIndex) {
    for (let hour = 0; hour < grid.length; hour++) {
      for (let col = 0; col < grid[hour].length; col++) {
        const value = grid[hour][col];
        if (value === removedIndex) grid[hour][col] = 0;
        else if (value > removedIndex) grid[hour][col] = value - 1;
      }
    }
    return grid;
  }

  function resolveSchedule(input) {
    if (input && input.schedule && input.schedule.periods && input.schedule.periods.length) {
      return normalizeSchedule(input.schedule);
    }
    const importRate = input && Number.isFinite(input.importRate) ? input.importRate : 0;
    return flatSchedule(importRate);
  }

  // Price one hour's imports against the month's tiers. A tier price replaces
  // the hour's rate for those kilowatt-hours. A blank price keeps the hour's rate.
  // Kilowatt-hours past the last tier also keep the hour's rate.
  function priceTierSlice(usedKwh, kwh, tiers, hourRate) {
    let tierDollars = 0;
    let hourDollars = 0;
    let left = kwh;
    let cursor = usedKwh;
    for (let i = 0; i < tiers.length && left > 1e-12; i++) {
      const cap = tiers[i].upToKwh;
      const open = cap == null || !Number.isFinite(cap);
      if (!open && cursor >= cap - 1e-9) continue;
      const room = open ? left : cap - cursor;
      const take = Math.min(left, room);
      if (take <= 0) continue;
      if (tiers[i].price == null) hourDollars += take * hourRate;
      else tierDollars += take * tiers[i].price;
      cursor += take;
      left -= take;
    }
    if (left > 1e-12) hourDollars += left * hourRate;
    return { tierDollars, hourDollars };
  }

  function priceYear(importKwh, exportKwh, schedule) {
    const priced = normalizeSchedule(schedule);
    const count = Math.min(HOURS, importKwh ? importKwh.length : 0);
    let energyImport = 0;
    let exportCredit = 0;
    let importedKwh = 0;
    let exportedKwh = 0;
    const monthlyUsed = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    let tiers = 0;
    for (let i = 0; i < count; i++) {
      const meta = HOUR_META[i];
      const period = priced.periods[priced.grid[meta.hour][rateColumn(meta)]];
      const imported = importKwh[i] || 0;
      const exported = exportKwh ? exportKwh[i] || 0 : 0;
      const slice = priceTierSlice(monthlyUsed[meta.month], imported, priced.tiers, period.importRate);
      energyImport += slice.hourDollars;
      tiers += slice.tierDollars;
      exportCredit += exported * period.importRate;
      importedKwh += imported;
      exportedKwh += exported;
      monthlyUsed[meta.month] += imported;
    }
    const fixed = priced.fixedMonthly * 12;
    const surplusKwh = Math.max(0, exportedKwh - importedKwh);
    const surplusCredit = surplusKwh * NET_SURPLUS_RATE;
    let energyBill = energyImport + tiers;
    let unusedCredit = exportCredit;
    if (energyBill > 0 && unusedCredit > 0) {
      const used = Math.min(energyBill, unusedCredit);
      energyBill -= used;
      unusedCredit -= used;
    }
    const forfeited = Math.max(0, unusedCredit - surplusCredit);
    energyBill -= surplusCredit;
    return {
      total: energyBill + fixed,
      energyImport,
      exportCredit,
      importedKwh,
      exportedKwh,
      surplusKwh,
      surplusCredit,
      forfeited,
      tiers,
      fixed,
    };
  }

  // Time-weighted mean of the import price. Each hour of the year counts once,
  // so summer is four months and weekends are two days in seven. Tiers and the
  // fixed charge are not included.
  function averageImportRate(schedule) {
    const priced = normalizeSchedule(schedule);
    let total = 0;
    for (let i = 0; i < HOURS; i++) {
      const meta = HOUR_META[i];
      total += priced.periods[priced.grid[meta.hour][rateColumn(meta)]].importRate;
    }
    return total / HOURS;
  }

  function payoffYears(cost, savings) {
    if (!(savings > 1)) return null;
    if (!(cost > 0)) return 0;
    return cost / savings;
  }

  function moneyInput(value, fallback, min, max) {
    const number = Number.isFinite(value) ? value : fallback;
    return clamp(number, min, max);
  }

  function validate(input) {
    if (!input) return "Nothing to simulate.";
    if (!Number.isFinite(input.lat) || input.lat < -65 || input.lat > 65) {
      return "Latitude needs to be between −65° and 65°.";
    }
    if (!Number.isFinite(input.specificYield) || input.specificYield < 400 || input.specificYield > 2200) {
      return "Specific yield needs to be between 400 and 2,200 kWh per kW.";
    }
    if (!Number.isFinite(input.tilt) || input.tilt < 0 || input.tilt > 90) {
      return "Tilt needs to be between 0° and 90°.";
    }
    if (!Number.isFinite(input.azimuth)) return "Azimuth needs to be a number of degrees.";
    if (!Number.isFinite(input.extraLoss) || input.extraLoss < 0 || input.extraLoss > 0.6) {
      return "Extra losses need to be between 0% and 60%.";
    }
    if (!Number.isFinite(input.dcAcRatio) || input.dcAcRatio < 0.8 || input.dcAcRatio > 2) {
      return "The DC-to-AC ratio needs to be between 0.8 and 2.";
    }
    if (!Number.isFinite(input.offsetTarget) || input.offsetTarget < 0 || input.offsetTarget > 1.5) {
      return "The annual offset target needs to be between 0% and 150%.";
    }
    if (!Number.isFinite(input.coverageTarget) || input.coverageTarget < 0 || input.coverageTarget > 1) {
      return "The on-site coverage target needs to be between 0% and 100%.";
    }
    if (!Number.isFinite(input.rte) || input.rte < 0.7 || input.rte > 1) {
      return "Round-trip efficiency needs to be between 70% and 100%.";
    }
    if (!Number.isFinite(input.reserve) || input.reserve < 0 || input.reserve > 0.5) {
      return "The reserve needs to be between 0% and 50%.";
    }
    if (!Number.isFinite(input.cRate) || input.cRate < 0 || input.cRate > 2) {
      return "The power limit needs to be between 0C and 2C.";
    }
    const hourly = input.hourlyKwh;
    const monthly = input.monthlyKwh;
    if (hourly && hourly.length) {
      if (hourly.length !== 24 && hourly.length !== HOURS) {
        return "An hourly profile needs 24 values or 8,760 values.";
      }
      for (let i = 0; i < hourly.length; i++) {
        if (!Number.isFinite(hourly[i]) || hourly[i] < 0) return "Hourly consumption cannot be negative.";
      }
    } else {
      if (!monthly || monthly.length !== 12) return "Enter 12 monthly kWh values.";
      for (let i = 0; i < 12; i++) {
        if (!Number.isFinite(monthly[i]) || monthly[i] < 0) return "Monthly consumption cannot be negative.";
      }
    }
    return null;
  }

  function recommend(input) {
    const problem = validate(input);
    if (problem) return { error: problem };

    const load = buildLoad({
      hourlyKwh: input.hourlyKwh,
      monthlyKwh: input.monthlyKwh,
      diurnalWeights: (DIURNAL[input.diurnal] || DIURNAL.residential).weights,
    });
    const annualLoad = sumOf(load);
    if (!(annualLoad > 0)) return { error: "Enter a consumption profile that is greater than zero." };

    const weather = Boolean(input.weather);
    const monthlyKt = input.monthlyKt && input.monthlyKt.length === 12 ? input.monthlyKt : ktSeries(input.shape || "balanced", input.lat);
    const reference = referenceOrientation(input.lat);
    const poaRef = preparePoa(input.lat, reference.tilt, reference.azimuth, monthlyKt, weather);
    const climateScale = calibrateClimate(poaRef, input.specificYield);
    const anchored = annualPerKw(poaRef, REF_DC_AC, climateScale, 0).kwhPerKw;
    if (Math.abs(anchored - input.specificYield) / input.specificYield > 0.02) {
      return { error: "Could not anchor this latitude to that specific yield. Try a value between 700 and 2,000." };
    }

    const sameAim = Math.abs(input.tilt - reference.tilt) < 0.05 && angularDifference(input.azimuth, reference.azimuth) < 0.05;
    const poa = sameAim ? poaRef : preparePoa(input.lat, input.tilt, input.azimuth, monthlyKt, weather);

    const perKwAtReference = annualPerKw(poaRef, input.dcAcRatio, climateScale, input.extraLoss).kwhPerKw;
    const perKwAtArray = annualPerKw(poa, input.dcAcRatio, climateScale, input.extraLoss).kwhPerKw;
    if (!(perKwAtArray > 1)) {
      return { error: "This orientation produces almost no energy. Aim the array toward the equator." };
    }

    const solarKwExact = (annualLoad * input.offsetTarget) / perKwAtArray;
    const solarKw = roundSolarKw(solarKwExact);
    const produced = pvSeriesFromPoa(poa, solarKw, input.dcAcRatio, climateScale, input.extraLoss);
    const batteryBase = {
      reserve: input.reserve,
      rte: input.rte,
      cRate: input.cRate,
    };

    const solarOnlyRun = dispatch(load, produced.ac, Object.assign({ kwh: 0 }, batteryBase), true);
    const solarOnly = solarOnlyRun.totals;
    const dailyAvg = annualLoad / 365;
    const capKwh = clamp(Math.ceil(dailyAvg * 2), 24, 80);
    const curve = batterySweep(load, produced.ac, batteryBase, capKwh);
    const kneeInfo = findKnee(curve);
    const maxCoverage = curve[curve.length - 1].coverage;
    let coverageTargetMet = false;
    let batteryKwh = 0;

    if (solarKw <= 0 || input.coverageTarget <= solarOnly.coverage + 1e-6) {
      batteryKwh = 0;
      coverageTargetMet = input.coverageTarget <= solarOnly.coverage + 1e-4;
    } else {
      const needed = sizeForCoverage(curve, input.coverageTarget);
      if (needed == null) {
        batteryKwh = kneeInfo.stillClimbing ? capKwh : roundHalf(kneeInfo.knee.kwh);
        coverageTargetMet = false;
      } else {
        batteryKwh = Math.min(capKwh, roundUpHalf(needed));
        coverageTargetMet = true;
      }
    }

    const traced = dispatch(load, produced.ac, Object.assign({ kwh: batteryKwh }, batteryBase), true);
    const totals = traced.totals;
    totals.clipped = produced.clippedKwh;
    const limits = batteryLimits(Object.assign({ kwh: batteryKwh }, batteryBase));
    const warnings = [];

    if (solarKw > 0 && !coverageTargetMet && input.coverageTarget > solarOnly.coverage) {
      if (kneeInfo.stillClimbing) {
        warnings.push(
          "Coverage is still rising at " + capKwh + " kWh. Closing the rest of the gap takes seasonal storage or a larger array. This tool stops at about two average days of use."
        );
      } else {
        warnings.push(
          "A home battery charged by this array tops out near " +
            Math.round(maxCoverage * 100) +
            "% on-site coverage. The size shown is the knee of the curve, where another kilowatt-hour adds little."
        );
      }
    }
    if (solarKw > 40) {
      warnings.push(
        "This array is larger than a typical home roof. The offset target, the losses, or the aiming is asking for a lot of energy."
      );
    }
    const dcEnergy = totals.pv + produced.clippedKwh;
    if (dcEnergy > 0 && produced.clippedKwh / dcEnergy > 0.04) {
      warnings.push(
        "The inverter clips about " +
          Math.round((produced.clippedKwh / dcEnergy) * 100) +
          "% of the array's DC energy. A lower DC-to-AC ratio clips less and costs a larger inverter."
      );
    }
    if (solarKw <= 0 && input.coverageTarget > solarOnly.coverage + 1e-6) {
      warnings.push("This offset target produces no solar energy, so the battery has nothing to store. On-site coverage stays at the solar-only share.");
    }

    const schedule = resolveSchedule(input);
    const pricedBefore = priceYear(load, null, schedule);
    const pricedSolar = priceYear(solarOnlyRun.series.gridImport, solarOnlyRun.series.gridExport, schedule);
    const pricedAfter = priceYear(traced.series.gridImport, traced.series.gridExport, schedule);
    const savings = pricedBefore.total - pricedAfter.total;
    const solarOnlySavings = pricedBefore.total - pricedSolar.total;
    const batterySavings = pricedSolar.total - pricedAfter.total;
    const solarUsdPerW = moneyInput(input.solarUsdPerW, 2.8, 0, 20);
    const batteryUsdPerKwh = moneyInput(input.batteryUsdPerKwh, 1000, 0, 10000);
    const incentiveUsd = moneyInput(input.incentiveUsd, 0, 0, 10000000);
    const solarCost = solarKw * 1000 * solarUsdPerW;
    const batteryCost = batteryKwh * batteryUsdPerKwh;
    const solarNet = Math.max(0, solarCost - incentiveUsd);
    const netCost = Math.max(0, solarCost + batteryCost - incentiveUsd);
    const batteryNet = Math.max(0, netCost - solarNet);

    return {
      solarKw,
      solarKwExact,
      batteryKwh,
      batteryKneeKwh: roundHalf(kneeInfo.knee.kwh),
      batteryCapKwh: capKwh,
      stillClimbing: kneeInfo.stillClimbing,
      coverageTarget: input.coverageTarget,
      offsetTarget: input.offsetTarget,
      coverageTargetMet,
      maxCoverage,
      kneeCoverage: kneeInfo.knee.coverage,
      perKwAtArray,
      perKwAtReference,
      referenceTilt: reference.tilt,
      referenceAzimuth: reference.azimuth,
      climateScale,
      warnings,
      totals,
      solarOnly: {
        coverage: solarOnly.coverage,
        gridImport: solarOnly.gridImport,
        gridExport: solarOnly.gridExport,
        solarToLoad: solarOnly.solarToLoad,
        pv: solarOnly.pv,
      },
      monthly: monthlyBreakdown(load, produced.ac, traced),
      curve,
      bill: {
        before: pricedBefore,
        after: pricedAfter,
        solarOnly: pricedSolar,
        savings,
        solarOnlySavings,
        batterySavings,
        payoff: {
          solarUsdPerW,
          batteryUsdPerKwh,
          incentiveUsd,
          solarCost,
          batteryCost,
          netCost,
          solarNet,
          batteryNet,
          years: payoffYears(netCost, savings),
          solarOnlyYears: payoffYears(solarNet, solarOnlySavings),
          batteryYears: payoffYears(batteryNet, batterySavings),
        },
      },
      battery: {
        nameplate: batteryKwh,
        usable: limits.maxSoc - limits.minSoc,
        power: limits.power,
        reserve: limits.reserve,
        rte: limits.rte,
        cRate: limits.cRate,
      },
      series: {
        load,
        pv: produced.ac,
        gridImport: traced.series.gridImport,
        gridExport: traced.series.gridExport,
        solarToLoad: traced.series.solarToLoad,
        batteryToLoad: traced.series.batteryToLoad,
        solarToBattery: traced.series.solarToBattery,
        soc: traced.series.soc,
      },
      weather,
      annualLoad,
    };
  }

  function angularDifference(a, b) {
    const left = ((a % 360) + 360) % 360;
    const right = ((b % 360) + 360) % 360;
    const gap = Math.abs(left - right) % 360;
    return Math.min(gap, 360 - gap);
  }

  function normHeader(value) {
    return String(value || "").toLowerCase().replace(/[_/]+/g, " ").replace(/[()[\]]/g, " ").replace(/\s+/g, " ").trim();
  }

  function splitFields(line) {
    if (line.indexOf(",") !== -1) {
      const fields = [];
      let current = "";
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQuotes) {
          if (ch === '"') {
            if (line[i + 1] === '"') {
              current += '"';
              i += 1;
            } else {
              inQuotes = false;
            }
          } else {
            current += ch;
          }
        } else if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          fields.push(current.trim());
          current = "";
        } else {
          current += ch;
        }
      }
      fields.push(current.trim());
      return fields;
    }
    if (line.indexOf(";") !== -1) return line.split(";").map((part) => part.trim());
    if (line.indexOf("\t") !== -1) return line.split("\t").map((part) => part.trim());
    return [line.trim()];
  }

  function isCostHeader(name) {
    return /\bcost\b|\bprice\b|\bdollar\b|\$/.test(name);
  }

  function isStrongDatetime(name) {
    if (/\bduration\b|\bunit\b|\bcost\b/.test(name)) return false;
    if (/datetime|timestamp/.test(name)) return true;
    if (/\bdate\b/.test(name) && /\btime\b/.test(name)) return true;
    if (/\binterval\b/.test(name) && /\bstart\b/.test(name)) return true;
    return name === "start time" || name === "time start" || name === "start";
  }

  function isWeakDatetime(name) {
    return name === "date" || name === "time" || name === "interval" || name === "reading time" || name === "end time";
  }

  // Incoming (grid import) wins, then a plain usage column, then net usage.
  // Export and money columns are never the house load.
  function usageRank(name) {
    if (!name || isCostHeader(name)) return 0;
    if (/\boutgoing\b|\bexport\b|\bgeneration\b|\bproduced\b|\bsent\b/.test(name)) return 0;
    if (/\bincoming\b|\bimport\b|\bdelivered\b|\breceived\b/.test(name)) return 3;
    if (/\bnet\b/.test(name)) {
      return /\busage\b|\bkwh\b|\bmwh\b|\bwh\b|\benergy\b|\bconsumption\b|\bload\b/.test(name) ? 1 : 0;
    }
    if (/\bconsumption\b|\busage\b|\bkwh\b|\bmwh\b|\bload\b|\benergy\b/.test(name)) return 2;
    return 0;
  }

  function isOutgoingHeader(name) {
    if (!name || isCostHeader(name)) return false;
    return /\boutgoing\b|\bexport\b|\bgeneration\b|\bproduced\b/.test(name);
  }

  function isUnitHeader(name) {
    return name === "unit" || name === "units" || name === "uom" || name === "measure" || name === "usage unit";
  }

  function isDurationHeader(name) {
    return /\bduration\b|\binterval length\b/.test(name) || name === "seconds";
  }

  function unitInName(name) {
    if (/\bmwh\b/.test(name)) return "mwh";
    if (/\bkwh\b/.test(name)) return "kwh";
    if (/\bwh\b/.test(name)) return "wh";
    if (/\bkw\b/.test(name)) return "kw";
    if (/\bw\b/.test(name)) return "w";
    return "";
  }

  function parseTimestamp(text) {
    let raw = String(text || "").trim();
    if (!raw) return null;
    raw = raw.replace(/(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i, "").trim();
    let match = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (match) return stampParts(+match[1], +match[2], +match[3], +match[4], +match[5], +(match[6] || 0));
    match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/);
    if (!match) return null;
    let hour = +match[4];
    if (match[7]) {
      const pm = match[7].toLowerCase() === "pm";
      if (hour === 12) hour = pm ? 12 : 0;
      else if (pm) hour += 12;
    }
    return stampParts(+match[3], +match[1], +match[2], hour, +match[5], +(match[6] || 0));
  }

  function stampParts(year, month, day, hour, minute, second) {
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
    const ms = Date.UTC(year, month - 1, day, hour, minute, second);
    if (!Number.isFinite(ms)) return null;
    const check = new Date(ms);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
    return { year, month, day, hour, minute, second, ms };
  }

  function formatStamp(parts) {
    const pad = (value) => String(value).padStart(2, "0");
    return parts.year + "-" + pad(parts.month) + "-" + pad(parts.day) + " " + pad(parts.hour) + ":" + pad(parts.minute) + ":" + pad(parts.second);
  }

  // A bare number is seconds, matching a 3600-second utility interval.
  // 1:00 is one hour, and 1:00:00 is one hour.
  function parseDurationSeconds(text) {
    if (text == null) return null;
    const raw = String(text).trim();
    if (!raw) return null;
    if (/^\d+(\.\d+)?$/.test(raw)) return Number(raw);
    const match = raw.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
    if (!match) return null;
    if (match[3] != null) return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    return Number(match[1]) * 3600 + Number(match[2]) * 60;
  }

  function normalizeUnit(text) {
    return String(text || "").toLowerCase().replace(/[\s.·•_-]+/g, "");
  }

  function unitToKwh(value, unit, durationSeconds) {
    const name = normalizeUnit(unit);
    if (name === "kwh" || name === "kwhr" || name === "kwhours") return value;
    if (name === "wh" || name === "watthour" || name === "watthours") return value / 1000;
    if (name === "mwh" || name === "mwhr") return value * 1000;
    if (name === "kw" || name === "kilowatt" || name === "kilowatts") return value * (durationSeconds / 3600);
    if (name === "w" || name === "watt" || name === "watts") return (value / 1000) * (durationSeconds / 3600);
    return null;
  }

  function formatQuantity(value) {
    const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
    return String(Object.is(rounded, -0) ? 0 : rounded);
  }

  function joinList(items) {
    if (items.length <= 1) return items.join("");
    if (items.length === 2) return items[0] + " and " + items[1];
    return items.slice(0, -1).join(", ") + ", and " + items[items.length - 1];
  }

  // One pass through a clock hour keeps the kilowatt-hours that fell in it:
  // sub-hourly pieces sum, and a leap day piled onto Feb 28 is kept whole.
  // More than 3,600 seconds means that clock hour was observed again, so the
  // observations are averaged by energy per hour.
  function bucketKwh(bucket) {
    if (!bucket) return null;
    if (bucket.seconds <= 1e-9 && bucket.energy <= 0) return null;
    if (bucket.seconds > 3600 + 1e-6) return bucket.energy / (bucket.seconds / 3600);
    return bucket.energy;
  }

  // Wall-clock fields are read as written. Date.UTC walks month lengths
  // without shifting them into the machine's time zone. Feb 29 adds its
  // energy to Feb 28 and does not add seconds, so the leap day is kept
  // on the non-leap calendar instead of being averaged away.
  function addInterval(buckets, startMs, durationSeconds, energyKwh) {
    let cursor = startMs;
    let leftMs = durationSeconds * 1000;
    let energyLeft = energyKwh;
    const totalMs = leftMs;
    while (leftMs > 0.5) {
      const date = new Date(Math.round(cursor));
      const intoMs = (date.getUTCMinutes() * 60 + date.getUTCSeconds()) * 1000 + date.getUTCMilliseconds();
      let roomMs = 3600000 - intoMs;
      if (roomMs < 1) roomMs = 3600000;
      const stepMs = Math.min(leftMs, roomMs);
      const share = stepMs >= leftMs - 0.5 ? energyLeft : energyKwh * (stepMs / totalMs);
      const month = date.getUTCMonth();
      let day = date.getUTCDate();
      const hour = date.getUTCHours();
      const leap = month === 1 && day === 29;
      if (leap) day = 28;
      const key = month + ":" + day + ":" + hour;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { month, day, hour, energy: 0, seconds: 0 };
        buckets.set(key, bucket);
      }
      bucket.energy += share;
      if (!leap) bucket.seconds += stepMs / 1000;
      energyLeft -= share;
      leftMs -= stepMs;
      cursor += stepMs;
    }
  }

  function nearestPresentMonth(month, present) {
    let best = present[0];
    let bestDist = 99;
    let bestBack = 99;
    for (let i = 0; i < present.length; i++) {
      const candidate = present[i];
      const raw = Math.abs(candidate - month);
      const dist = Math.min(raw, 12 - raw);
      const back = (month - candidate + 12) % 12;
      if (dist < bestDist || (dist === bestDist && back < bestBack)) {
        best = candidate;
        bestDist = dist;
        bestBack = back;
      }
    }
    return best;
  }

  // A named start column plus a usage column selects this path.
  // Returns null when the text is an ordinary numeric profile.
  function parseIntervalProfile(text) {
    const content = [];
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith("#")) continue;
      content.push(line);
    }
    if (!content.length) return null;

    const headerCells = splitFields(content[0]);
    const names = headerCells.map(normHeader);
    let datetimeIndex = -1;
    for (let i = 0; i < names.length; i++) {
      if (!isStrongDatetime(names[i]) && !isWeakDatetime(names[i])) continue;
      if (datetimeIndex === -1) {
        datetimeIndex = i;
        continue;
      }
      const currentStrong = isStrongDatetime(names[datetimeIndex]);
      const nextStrong = isStrongDatetime(names[i]);
      if (nextStrong && !currentStrong) datetimeIndex = i;
      else if (nextStrong === currentStrong && /\bstart\b/.test(names[i]) && !/\bstart\b/.test(names[datetimeIndex])) datetimeIndex = i;
    }

    let usageIndex = -1;
    let usageScore = 0;
    let outgoingIndex = -1;
    let unitIndex = -1;
    let durationIndex = -1;
    for (let i = 0; i < names.length; i++) {
      const score = usageRank(names[i]);
      if (score > usageScore) {
        usageScore = score;
        usageIndex = i;
      }
      if (outgoingIndex === -1 && isOutgoingHeader(names[i])) outgoingIndex = i;
      if (unitIndex === -1 && isUnitHeader(names[i])) unitIndex = i;
      if (durationIndex === -1 && isDurationHeader(names[i])) durationIndex = i;
    }

    const datetimeStrong = datetimeIndex >= 0 && isStrongDatetime(names[datetimeIndex]);
    if (datetimeIndex === -1) {
      const firstCell = splitFields(content[0])[0];
      if (parseTimestamp(firstCell)) {
        return { error: "This looks like a utility interval file. Add a header row with the start time and the incoming usage column." };
      }
      return null;
    }
    if (!datetimeStrong) {
      const sample = content[1] ? splitFields(content[1])[datetimeIndex] : "";
      if (!parseTimestamp(sample)) return null;
    }
    if (usageIndex === -1) {
      return { error: "This interval file has a start time but no incoming, usage, or net-usage column." };
    }

    const columnName = headerCells[usageIndex];
    const headerUnit = unitInName(names[usageIndex]);
    const records = [];
    for (let i = 1; i < content.length; i++) {
      const cells = splitFields(content[i]);
      const stamp = parseTimestamp(cells[datetimeIndex]);
      if (!stamp) return { error: "Could not read the start time on this line: " + content[i] };
      const rawUsage = cells[usageIndex];
      if (rawUsage == null || String(rawUsage).trim() === "" || !Number.isFinite(Number(rawUsage))) {
        return { error: "Could not read " + columnName + " on this line: " + content[i] };
      }
      const usage = Number(rawUsage);
      if (usage < 0) return { error: "Consumption cannot be negative." };
      let duration = null;
      if (durationIndex >= 0) {
        const rawDuration = cells[durationIndex] == null ? "" : String(cells[durationIndex]);
        if (rawDuration.trim() !== "") {
          duration = parseDurationSeconds(rawDuration);
          if (duration == null) return { error: "Could not read the duration on this line: " + content[i] };
          if (duration <= 0) return { error: "Duration must be greater than zero on this line: " + content[i] };
        }
      }
      let unit = headerUnit;
      if (unitIndex >= 0 && cells[unitIndex] != null && String(cells[unitIndex]).trim() !== "") unit = cells[unitIndex];
      if (!unit) return { error: "This interval file has no unit. Add a unit column, or name the usage column with kWh, Wh, or kW." };
      let outgoing = null;
      if (outgoingIndex >= 0 && cells[outgoingIndex] != null && String(cells[outgoingIndex]).trim() !== "") {
        if (!Number.isFinite(Number(cells[outgoingIndex]))) {
          return { error: "Could not read " + headerCells[outgoingIndex] + " on this line: " + content[i] };
        }
        outgoing = Number(cells[outgoingIndex]);
      }
      records.push({ stamp, usage, duration, unit, outgoing, line: content[i] });
    }
    if (!records.length) return { error: "No interval rows found." };

    records.sort((a, b) => a.stamp.ms - b.stamp.ms);
    for (let i = 0; i < records.length; i++) {
      if (records[i].duration != null) continue;
      const next = records[i + 1];
      if (!next) {
        return { error: "The last row has no duration, so the interval length cannot be inferred: " + records[i].line };
      }
      const gap = (next.stamp.ms - records[i].stamp.ms) / 1000;
      if (gap <= 0) return { error: "The next timestamp is not later, so add a duration on this line: " + records[i].line };
      if (gap > 86400) return { error: "The gap after this timestamp is longer than a day. Add a duration: " + records[i].line };
      records[i].duration = gap;
    }

    let incomingKwh = 0;
    let outgoingKwh = 0;
    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      const energy = unitToKwh(record.usage, record.unit, record.duration);
      if (energy == null) return { error: "Unknown unit \"" + record.unit + "\" on this line: " + record.line };
      record.energy = energy;
      incomingKwh += energy;
      if (record.outgoing != null && record.outgoing > 0) {
        const exported = unitToKwh(record.outgoing, record.unit, record.duration);
        if (exported == null) return { error: "Unknown unit \"" + record.unit + "\" on this line: " + record.line };
        outgoingKwh += exported;
      }
    }

    const buckets = new Map();
    for (let i = 0; i < records.length; i++) {
      addInterval(buckets, records[i].stamp.ms, records[i].duration, records[i].energy);
    }

    const hoursSeen = new Set();
    const daysInMonth = Array.from({ length: 12 }, () => new Set());
    buckets.forEach((bucket) => {
      if (bucketKwh(bucket) == null) return;
      hoursSeen.add(bucket.hour);
      daysInMonth[bucket.month].add(bucket.day);
    });
    if (hoursSeen.size < 24) {
      const noun = hoursSeen.size === 1 ? "clock hour" : "clock hours";
      return {
        error: "This file is a utility interval export (" + headerCells[datetimeIndex] + ", " + columnName + "). It includes " +
          hoursSeen.size + " distinct " + noun + ". Paste at least one full day of 24 hours.",
      };
    }

    const present = [];
    for (let month = 0; month < 12; month++) {
      if (daysInMonth[month].size >= 14) present.push(month);
    }

    const noteParts = [
      "Load is the " + columnName + " column, from " + formatStamp(records[0].stamp) + " through " + formatStamp(records[records.length - 1].stamp) + ".",
    ];
    if (outgoingKwh > incomingKwh * 0.01) {
      noteParts.push("Outgoing usage (" + formatQuantity(outgoingKwh) + " kWh) was not added.");
    }

    const interval = {
      column: columnName,
      rows: records.length,
      start: formatStamp(records[0].stamp),
      end: formatStamp(records[records.length - 1].stamp),
      outgoingKwh,
      filledMonths: [],
    };

    if (!present.length) {
      const hourlyKwh = [];
      for (let hour = 0; hour < 24; hour++) {
        let total = 0;
        let count = 0;
        buckets.forEach((bucket) => {
          if (bucket.hour !== hour) return;
          const value = bucketKwh(bucket);
          if (value == null) return;
          total += value;
          count += 1;
        });
        hourlyKwh.push(count ? total / count : 0);
      }
      noteParts.push("No month has 14 or more days, so the year repeats the average day from these intervals.");
      return { hourlyKwh, note: noteParts.join(" "), interval };
    }

    const means = Array.from({ length: 12 }, () => Array(24).fill(null));
    for (let p = 0; p < present.length; p++) {
      const month = present[p];
      for (let hour = 0; hour < 24; hour++) {
        let total = 0;
        let count = 0;
        for (let day = 1; day <= MONTH_DAYS[month]; day++) {
          const value = bucketKwh(buckets.get(month + ":" + day + ":" + hour));
          if (value == null) continue;
          total += value;
          count += 1;
        }
        if (count) means[month][hour] = total / count;
      }
      const known = means[month].filter((value) => value != null);
      const fallback = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : 0;
      for (let hour = 0; hour < 24; hour++) {
        if (means[month][hour] == null) means[month][hour] = fallback;
      }
    }

    const copies = new Map();
    const hourlyKwh = new Array(HOURS);
    let cursor = 0;
    let filledHour = false;
    for (let month = 0; month < 12; month++) {
      const source = present.indexOf(month) === -1 ? nearestPresentMonth(month, present) : month;
      if (source !== month) {
        interval.filledMonths.push(MONTH_NAMES[month]);
        if (!copies.has(source)) copies.set(source, []);
        copies.get(source).push(MONTH_NAMES[month]);
      }
      for (let day = 1; day <= MONTH_DAYS[month]; day++) {
        for (let hour = 0; hour < 24; hour++) {
          let value;
          if (source === month) {
            const observed = bucketKwh(buckets.get(month + ":" + day + ":" + hour));
            if (observed == null) {
              value = means[month][hour];
              filledHour = true;
            } else {
              value = observed;
            }
          } else {
            value = means[source][hour];
          }
          hourlyKwh[cursor] = value;
          cursor += 1;
        }
      }
    }

    copies.forEach((months, source) => {
      noteParts.push(joinList(months) + " use " + MONTH_NAMES[source] + "'s average day.");
    });
    if (filledHour) noteParts.push("Missing hours use that month's average for the same hour of day.");
    return { hourlyKwh, note: noteParts.join(" "), interval };
  }

  function parseProfile(text) {
    if (typeof text !== "string" || !text.trim()) {
      return { error: "Paste monthly kWh, 24 or 8,760 hourly kWh, or a utility interval file." };
    }
    const cleaned = String(text).replace(/^\uFEFF/, "");
    const interval = parseIntervalProfile(cleaned);
    if (interval) return interval;
    text = cleaned;

    let header = "";
    const rows = [];
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith("#")) continue;
      const parts = line.split(/[,;\t]/).map((part) => part.trim()).filter(Boolean);
      const numeric = parts.every((part) => Number.isFinite(Number(part)));
      if (!numeric) {
        if (header || rows.length) return { error: "Could not read a number on this line: " + line };
        header = parts.join(" ").toLowerCase();
        continue;
      }
      rows.push(parts.map(Number));
    }
    if (!rows.length) return { error: "No numbers found." };

    const headerIsMonth = /month/.test(header);
    const headerIsHour = /hour/.test(header);

    function rejectNegative(values) {
      if (values.some((value) => value < 0)) return { error: "Consumption cannot be negative." };
      return null;
    }

    if (rows.every((row) => row.length === 1)) {
      const values = rows.map((row) => row[0]);
      if (headerIsMonth || (!header && values.length === 12)) {
        if (values.length !== 12) return { error: "A monthly profile needs 12 values." };
        return rejectNegative(values) || { monthlyKwh: values };
      }
      if (headerIsHour || values.length === 24 || values.length === HOURS) {
        if (values.length !== 24 && values.length !== HOURS) {
          return { error: "An hourly profile needs 24 or 8,760 values." };
        }
        return rejectNegative(values) || { hourlyKwh: values };
      }
      return { error: "Use 12 monthly values, 24 hours of a typical day, or 8,760 hourly values." };
    }

    if (rows.every((row) => row.length >= 2)) {
      const keys = rows.map((row) => row[0]);
      const values = rows.map((row) => row[1]);
      const monthKeys = values.length === 12 && keys.every((key, index) => key === index + 1);
      if (headerIsMonth || (!headerIsHour && monthKeys)) {
        if (values.length !== 12) return { error: "A monthly profile needs 12 rows." };
        return rejectNegative(values) || { monthlyKwh: values };
      }
      if (headerIsHour || values.length === 24 || values.length === HOURS) {
        if (values.length !== 24 && values.length !== HOURS) {
          return { error: "An hourly profile needs 24 or 8,760 rows." };
        }
        return rejectNegative(values) || { hourlyKwh: values };
      }
      return { error: "Use 12 monthly rows, or 24 / 8,760 hourly rows." };
    }

    return { error: "Use one number per line, or comma-separated pairs." };
  }

  function exampleInput() {
    const location = LOCATIONS.find((item) => item.id === "atlanta");
    const aim = referenceOrientation(location.lat);
    return {
      monthlyKwh: LOAD_PRESETS.temperate.monthly.slice(),
      hourlyKwh: null,
      diurnal: "residential",
      lat: location.lat,
      shape: location.shape,
      monthlyKt: ktSeries(location.shape, location.lat),
      specificYield: location.yield,
      tilt: aim.tilt,
      azimuth: aim.azimuth,
      extraLoss: 0,
      dcAcRatio: REF_DC_AC,
      offsetTarget: 1,
      coverageTarget: 0.7,
      reserve: 0.1,
      rte: 0.9,
      cRate: 0.5,
      schedule: californiaSchedule(),
      solarUsdPerW: 2.8,
      batteryUsdPerKwh: 1000,
      incentiveUsd: 0,
      weather: true,
    };
  }

  return {
    HOURS,
    YEAR_START_WEEKDAY,
    HOUR_META,
    MONTH_DAYS,
    MONTH_NAMES,
    MONTH_SHORT,
    REF_DC_AC,
    ALBEDO,
    WEATHER,
    CLEARNESS,
    LOCATIONS,
    LOAD_PRESETS,
    DIURNAL,
    SEASONS,
    RATE_COLUMNS,
    NET_SURPLUS_RATE,
    californiaSchedule,
    flatSchedule,
    normalizeSchedule,
    reindexGrid,
    priceYear,
    averageImportRate,
    ktSeries,
    referenceOrientation,
    distributeAnnual,
    declinationRad,
    cosIncidence,
    hourAngleRad,
    compassToGamma,
    poaWatts,
    preparePoa,
    buildLoad,
    rollMonths,
    dailyEnergy,
    weatherMultiplier,
    dispatch,
    recommend,
    parseProfile,
    exampleInput,
    sumOf,
  };
});
