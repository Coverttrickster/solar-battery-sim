/*
 * Solar Sizing Lab page. Reads the form, calls SolarSim.recommend, draws the answer.
 * Created by James Christian Short
 */
(function () {
  "use strict";

  const fmt = {
    kw: (value) => Number(value).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    kwh: (value) => Math.round(value).toLocaleString("en-US"),
    kwh1: (value) => Number(value).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    pct: (value) => Math.round(value * 100).toLocaleString("en-US") + "%",
    pct1: (value) => (value * 100).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%",
    money: (value) => value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }),
    rate: (value) => value.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  };

  const example = SolarSim.exampleInput();
  let mode = "monthly";
  let presetId = "temperate";
  let lastResult = null;
  let frame = 0;
  let ratePlan = null;
  let brush = 0;
  let cellEls = [];
  let drag = null;
  let previewCells = [];
  let ignoreClickUntil = 0;

  const $ = (id) => document.getElementById(id);

  function fillSelect(id, items) {
    const select = $(id);
    select.replaceChildren();
    items.forEach((item) => {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.name;
      select.appendChild(option);
    });
  }

  function listFromMap(map) {
    return Object.keys(map).map((id) => ({
      id,
      name: map[id].name,
      detail: map[id].detail,
    }));
  }

  function writeDefaults() {
    example.monthlyKwh.forEach((value, index) => {
      $("m" + index).value = String(value);
    });
    $("annualTotal").value = String(Math.round(SolarSim.sumOf(example.monthlyKwh)));
    $("location").value = "atlanta";
    $("lat").value = String(example.lat);
    $("yield").value = String(example.specificYield);
    $("shape").value = example.shape;
    $("lockAim").checked = true;
    $("tilt").value = String(example.tilt);
    $("azimuth").value = String(example.azimuth);
    $("extraLoss").value = "0";
    $("dcAc").value = String(example.dcAcRatio);
    $("weather").checked = true;
    $("offset").value = String(example.offsetTarget * 100);
    $("coverage").value = String(example.coverageTarget * 100);
    $("rte").value = String(example.rte * 100);
    $("reserve").value = String(example.reserve * 100);
    $("cRate").value = String(example.cRate);
    ratePlan = SolarSim.californiaSchedule();
    brush = ratePlan.periods.length - 1;
    $("solarPrice").value = String(example.solarUsdPerW);
    $("batteryPrice").value = String(example.batteryUsdPerKwh);
    $("incentive").value = String(example.incentiveUsd);
    $("fixedMonthly").value = String(ratePlan.fixedMonthly);
    renderRateEditor();
    $("diurnal").value = example.diurnal;
    $("season").value = "mildSummer";
    $("monthView").value = "6";
    $("dayMode").value = "typical";
    syncDerivedLabels();
    syncAimLock();
  }

  function readNumber(id) {
    const raw = $(id).value.trim();
    if (raw === "") return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  function monthValues() {
    const values = [];
    for (let index = 0; index < 12; index++) values.push(readNumber("m" + index));
    return values;
  }

  function setMonths(values) {
    values.forEach((value, index) => {
      $("m" + index).value = String(Math.round(value));
    });
  }

  function distributeRounded(total, weights) {
    const exact = SolarSim.distributeAnnual(total, weights);
    const rounded = exact.map((value) => Math.round(value));
    const drift = Math.round(total) - rounded.reduce((sum, value) => sum + value, 0);
    rounded[11] += drift;
    return rounded;
  }

  function applyAnnual() {
    const total = readNumber("annualTotal");
    const season = SolarSim.SEASONS[$("season").value] || SolarSim.SEASONS.mildSummer;
    if (total == null || total < 0) return;
    setMonths(distributeRounded(total, season.weights));
  }

  function applyAimLock() {
    const lat = readNumber("lat");
    if (lat == null) return;
    const aim = SolarSim.referenceOrientation(lat);
    $("tilt").value = String(Math.round(aim.tilt * 10) / 10);
    $("azimuth").value = String(aim.azimuth);
  }

  function syncAimLock() {
    const locked = $("lockAim").checked;
    $("tilt").disabled = locked;
    $("azimuth").disabled = locked;
    if (locked) applyAimLock();
  }

  function syncDerivedLabels() {
    $("offsetOut").textContent = $("offset").value + "%";
    $("coverageOut").textContent = $("coverage").value + "%";
    $("extraOut").textContent = $("extraLoss").value + "%";
    $("dcAcOut").textContent = Number($("dcAc").value).toFixed(2);
    const shape = SolarSim.CLEARNESS[$("shape").value];
    $("shapeHint").textContent = shape ? shape.detail : "";
    const diurnal = SolarSim.DIURNAL[$("diurnal").value];
    $("diurnalHint").textContent = diurnal ? diurnal.detail : "";
    const months = monthValues();
    if (months.every((value) => value != null)) {
      const total = months.reduce((sum, value) => sum + value, 0);
      $("annualFigure").textContent = fmt.kwh(total) + " kWh across the year · " + fmt.kwh1(total / 365) + " kWh on an average day";
    }
  }

  function showMode(next) {
    mode = next;
    $("modeMonthly").setAttribute("aria-pressed", String(next === "monthly"));
    $("modeAnnual").setAttribute("aria-pressed", String(next === "annual"));
    $("modeCsv").setAttribute("aria-pressed", String(next === "csv"));
    $("monthlyPanel").hidden = next !== "monthly";
    $("annualPanel").hidden = next !== "annual";
    $("csvPanel").hidden = next !== "csv";
    if (next === "annual") {
      const months = monthValues();
      if (months.every((value) => value != null)) {
        $("annualTotal").value = String(Math.round(months.reduce((sum, value) => sum + value, 0)));
      }
      applyAnnual();
    }
  }

  function parsedCsv() {
    const text = $("csvText").value;
    if (!text.trim()) return { error: "Paste a profile, or use the temperate example." };
    return SolarSim.parseProfile(text);
  }

  function gather() {
    const lat = readNumber("lat");
    const specificYield = readNumber("yield");
    const tilt = readNumber("tilt");
    const azimuth = readNumber("azimuth");
    const rte = readNumber("rte");
    const reserve = readNumber("reserve");
    const cRate = readNumber("cRate");
    syncRatePlanFromDom();
    const solarUsdPerW = readNumber("solarPrice");
    const batteryUsdPerKwh = readNumber("batteryPrice");
    const incentiveUsd = readNumber("incentive");
    const fixedMonthly = readNumber("fixedMonthly");
    const numbers = [lat, specificYield, tilt, azimuth, rte, reserve, cRate, solarUsdPerW, batteryUsdPerKwh, incentiveUsd, fixedMonthly];
    if (numbers.some((value) => value == null)) return { error: "Check the numeric inputs. One of them is empty or not a number." };

    let monthlyKwh = monthValues();
    let hourlyKwh = null;
    if (monthlyKwh.some((value) => value == null)) return { error: "Each month needs a number of kilowatt-hours." };

    if (mode === "csv") {
      const parsed = parsedCsv();
      if (parsed.error) return parsed;
      if (parsed.hourlyKwh) {
        hourlyKwh = parsed.hourlyKwh;
        monthlyKwh = null;
      } else {
        monthlyKwh = parsed.monthlyKwh;
      }
    }

    return {
      monthlyKwh,
      hourlyKwh,
      diurnal: $("diurnal").value,
      lat,
      monthlyKt: SolarSim.ktSeries($("shape").value, lat),
      specificYield,
      tilt,
      azimuth,
      extraLoss: Number($("extraLoss").value) / 100,
      dcAcRatio: Number($("dcAc").value),
      offsetTarget: Number($("offset").value) / 100,
      coverageTarget: Number($("coverage").value) / 100,
      reserve: reserve / 100,
      rte: rte / 100,
      cRate,
      schedule: ratePlan,
      solarUsdPerW,
      batteryUsdPerKwh,
      incentiveUsd,
      weather: $("weather").checked,
    };
  }

  function paragraphs(result, contrast) {
    const lines = [];
    const place = $("location");
    const placeName = place.value === "custom" ? "this latitude" : place.selectedOptions[0].textContent;
    lines.push(
      "The profile totals " + fmt.kwh(result.annualLoad) + " kWh a year. At this orientation the model produces " +
      fmt.kwh(result.perKwAtArray) + " kWh a year from each kilowatt of panels, so " + fmt.kw(result.solarKw) +
      " kW meets the " + fmt.pct(result.offsetTarget) + " annual offset."
    );
    if (result.perKwAtArray < result.perKwAtReference * 0.92) {
      lines.push(
        "Aimed at a latitude tilt toward the equator, the same climate would produce about " +
        fmt.kwh(result.perKwAtReference) + " kWh per kW. This roof produces " +
        fmt.kwh(result.perKwAtArray) + ", and the array is sized from that lower yield. " + placeName + " is only the climate anchor."
      );
    }
    if (result.batteryKwh <= 0 && result.coverageTargetMet) {
      lines.push(
        "Solar alone serves " + fmt.pct1(result.solarOnly.coverage) + " of the hourly use, which meets the " +
        fmt.pct(result.coverageTarget) + " coverage target. The model adds no battery."
      );
    } else if (result.batteryKwh <= 0) {
      lines.push(
        "There is no solar energy to shift. On-site coverage stays at " + fmt.pct1(result.solarOnly.coverage) +
        ", short of the " + fmt.pct(result.coverageTarget) + " target."
      );
    } else {
      lines.push(
        "Solar alone serves " + fmt.pct1(result.solarOnly.coverage) +
        " of the hourly use. The battery is " + fmt.kwh1(result.batteryKwh) + " kWh nameplate and " +
        fmt.kwh1(result.battery.usable) + " kWh usable after the reserve, with a power limit of " +
        fmt.kw(result.battery.power) + " kW. On-site coverage reaches " + fmt.pct1(result.totals.coverage) + "."
      );
    }
    if (result.batteryKwh > 0 && result.batteryKneeKwh > result.batteryKwh + 0.5) {
      lines.push(
        "Coverage keeps rising until about " + fmt.kwh1(result.batteryKneeKwh) + " kWh (" +
        fmt.pct(result.kneeCoverage) + "). After that knee, another kilowatt-hour adds less than half a percentage point."
      );
    } else if (result.coverageTargetMet && result.batteryKwh > result.batteryKneeKwh + 1) {
      lines.push(
        "The knee of the curve is near " + fmt.kwh1(result.batteryKneeKwh) + " kWh. The larger pack is what it takes to reach the coverage target after the easy midday surplus is already being stored."
      );
    }
    if (contrast && !contrast.error && Math.abs(contrast.batteryKwh - result.batteryKwh) >= 0.5) {
      if (result.weather) {
        lines.push(
          "The same target with the weekly weather pattern turned off needs " + fmt.kwh1(contrast.batteryKwh) +
          " kWh. The extra capacity is there for the dim day in the pattern, after the softer day that precedes it."
        );
      } else {
        lines.push(
          "Turning the weekly weather pattern on moves the battery to " + fmt.kwh1(contrast.batteryKwh) +
          " kWh. Every day in a month is currently a copy of that month's average day."
        );
      }
    }
    return lines;
  }

  function setStack(id, parts) {
    const bar = $(id);
    bar.replaceChildren();
    const total = parts.reduce((sum, part) => sum + part.value, 0);
    parts.forEach((part) => {
      if (!(total > 0) || part.value <= 0) return;
      const span = document.createElement("span");
      span.className = "part " + part.kind;
      span.style.width = (part.value / total) * 100 + "%";
      span.title = part.label;
      bar.appendChild(span);
    });
  }

  function setLegend(id, parts, total) {
    const list = $(id);
    list.replaceChildren();
    parts.forEach((part) => {
      const item = document.createElement("li");
      const swatch = document.createElement("i");
      swatch.className = "swatch " + part.kind;
      item.appendChild(swatch);
      const share = total > 0 ? part.value / total : 0;
      item.appendChild(document.createTextNode(part.label + " · " + fmt.kwh(part.value) + " kWh · " + fmt.pct(share)));
      list.appendChild(item);
    });
  }

  function stat(label, value) {
    const wrap = document.createElement("div");
    const term = document.createElement("dt");
    term.textContent = label;
    const number = document.createElement("dd");
    number.textContent = value;
    wrap.append(term, number);
    return wrap;
  }

  function renderTable(monthly) {
    const table = $("monthTable");
    table.replaceChildren();
    const head = document.createElement("thead");
    const headRow = document.createElement("tr");
    ["Month", "Load kWh", "Solar kWh", "Used directly", "From battery", "Grid import", "Grid export"].forEach((label) => {
      const cell = document.createElement("th");
      cell.textContent = label;
      headRow.appendChild(cell);
    });
    head.appendChild(headRow);
    const body = document.createElement("tbody");
    monthly.forEach((row, index) => {
      const tr = document.createElement("tr");
      [SolarSim.MONTH_SHORT[index], row.load, row.pv, row.solarToLoad, row.batteryToLoad, row.gridImport, row.gridExport].forEach((value, column) => {
        const cell = document.createElement("td");
        cell.textContent = column === 0 ? value : fmt.kwh(value);
        tr.appendChild(cell);
      });
      body.appendChild(tr);
    });
    table.append(head, body);
  }

  function renderWarnings(warnings) {
    const host = $("warnings");
    host.replaceChildren();
    warnings.forEach((text) => {
      const note = document.createElement("div");
      note.className = "warning";
      const paragraph = document.createElement("p");
      paragraph.textContent = text;
      note.appendChild(paragraph);
      host.appendChild(note);
    });
  }

  function renderStory(lines) {
    const host = $("story");
    host.replaceChildren();
    lines.forEach((text) => {
      const paragraph = document.createElement("p");
      paragraph.textContent = text;
      host.appendChild(paragraph);
    });
  }

  function showError(message) {
    $("result-heading").textContent = "The model needs a usable profile.";
    $("targetLine").textContent = message;
    $("formula").textContent = "";
    $("aimYield").textContent = "";
    renderWarnings([]);
    renderStory([]);
    $("loadStack").replaceChildren();
    $("solarStack").replaceChildren();
    $("loadLegend").replaceChildren();
    $("solarLegend").replaceChildren();
    $("stats").replaceChildren();
    $("billHero").replaceChildren();
    $("sizeHero").replaceChildren();
    $("bill").textContent = "";
    lastResult = null;
  }

  function daySeries(result) {
    const month = Number($("monthView").value);
    const kind = $("dayMode").value;
    if (kind === "average") {
      const load = averageHours(result.series.load, month);
      const pv = averageHours(result.series.pv, month);
      const grid = averageHours(result.series.gridImport, month);
      const soc = averageHours(result.series.soc, month);
      return {
        load, pv, grid, soc,
        batteryKwh: result.batteryKwh,
        caption: "Each hour is the average of every day in " + SolarSim.MONTH_NAMES[month] + ". The state of charge is an average too, so it is smoother than any real day.",
      };
    }
    const picked = pickDay(result.series.pv, month, kind);
    const start = picked.index * 24;
    const slice = (series) => Array.from(series.slice(start, start + 24));
    const dayPv = slice(result.series.pv).reduce((sum, value) => sum + value, 0);
    const monthPv = result.monthly[month].pv / SolarSim.MONTH_DAYS[month];
    const names = { typical: "A typical solar day", bright: "The brightest day", dim: "The dimmest day" };
    return {
      load: slice(result.series.load),
      pv: slice(result.series.pv),
      grid: slice(result.series.gridImport),
      soc: slice(result.series.soc),
      batteryKwh: result.batteryKwh,
      caption: names[kind] + " in " + SolarSim.MONTH_NAMES[month] + " produces " + fmt.kwh1(dayPv) +
        " kWh from the array. An average day in the month produces " + fmt.kwh1(monthPv) +
        " kWh. The battery carries its real state of charge in from the day before.",
    };
  }

  function averageHours(series, month) {
    const totals = new Array(24).fill(0);
    let count = 0;
    let index = 0;
    for (let current = 0; current < 12; current++) {
      for (let day = 0; day < SolarSim.MONTH_DAYS[current]; day++) {
        if (current === month) {
          const start = index * 24;
          for (let hour = 0; hour < 24; hour++) totals[hour] += series[start + hour];
          count += 1;
        }
        index += 1;
      }
    }
    return totals.map((value) => value / count);
  }

  function pickDay(pv, month, kind) {
    const days = [];
    let index = 0;
    for (let current = 0; current < 12; current++) {
      for (let day = 0; day < SolarSim.MONTH_DAYS[current]; day++) {
        if (current === month) {
          const start = index * 24;
          let total = 0;
          for (let hour = 0; hour < 24; hour++) total += pv[start + hour];
          days.push({ index, total });
        }
        index += 1;
      }
    }
    const sorted = days.slice().sort((a, b) => a.total - b.total);
    if (kind === "dim") return sorted[0];
    if (kind === "bright") return sorted[sorted.length - 1];
    return sorted[Math.floor(sorted.length / 2)];
  }

  function render(result) {
    lastResult = result;
    const solarText = fmt.kw(result.solarKw) + " kW";
    const batteryText = fmt.kwh1(result.batteryKwh) + " kWh";
    renderBill(result, solarText, batteryText);
    $("targetLine").textContent = "Sized for a " + fmt.pct(result.offsetTarget) + " annual offset and " + fmt.pct(result.coverageTarget) + " on-site coverage. The simulated offset is " + fmt.pct1(result.totals.offset) + ".";
    $("formula").textContent = solarText + " ≈ " + fmt.kwh(result.annualLoad) + " kWh × " + fmt.pct(result.offsetTarget) + " ÷ " + fmt.kwh(result.perKwAtArray) + " kWh per kW";
    $("aimYield").textContent = "At the current tilt and azimuth, 1 kW produces about " + fmt.kwh(result.perKwAtArray) + " kWh a year. The reference aim produces " + fmt.kwh(result.perKwAtReference) + ".";

    const current = gather();
    const inputHourly = Boolean(current.hourlyKwh);
    const contrast = current.error ? current : SolarSim.recommend(Object.assign({}, current, { weather: !result.weather }));
    renderWarnings(result.warnings);
    renderStory(paragraphs(result, contrast));

    const loadParts = [
      { kind: "solar", value: result.totals.solarToLoad, label: "Solar, used now" },
      { kind: "battery", value: result.totals.batteryToLoad, label: "From the battery" },
      { kind: "grid", value: result.totals.gridImport, label: "Grid import" },
    ];
    const solarParts = [
      { kind: "solar", value: result.totals.solarToLoad, label: "Used now" },
      { kind: "battery", value: result.totals.solarToBattery, label: "Into the battery" },
      { kind: "export", value: result.totals.gridExport, label: "Exported" },
    ];
    setStack("loadStack", loadParts);
    setLegend("loadLegend", loadParts, result.totals.load);
    setStack("solarStack", solarParts);
    setLegend("solarLegend", solarParts, result.totals.pv);
    $("loadBarLabel").textContent = "Of the house's " + fmt.kwh(result.totals.load) + " kWh";
    $("solarBarLabel").textContent = "Of the array's " + fmt.kwh(result.totals.pv) + " kWh, before battery losses of " + fmt.kwh(result.totals.batteryLoss) + " kWh";

    const stats = $("stats");
    stats.replaceChildren(
      stat("Annual use", fmt.kwh(result.totals.load) + " kWh"),
      stat("Solar production", fmt.kwh(result.totals.pv) + " kWh"),
      stat("On-site coverage", fmt.pct1(result.totals.coverage)),
      stat("Solar alone", fmt.pct1(result.solarOnly.coverage)),
      stat("Grid import", fmt.kwh(result.totals.gridImport) + " kWh"),
      stat("Grid export", fmt.kwh(result.totals.gridExport) + " kWh"),
      stat("From the battery", fmt.kwh(result.totals.batteryToLoad) + " kWh"),
      stat("Clipping", fmt.kwh(result.totals.clipped) + " kWh")
    );

    $("diurnal").disabled = Boolean(inputHourly);
    recolor();

    Charts.drawMonthly($("monthChart"), result);
    const day = daySeries(result);
    $("dayCaption").textContent = day.caption;
    Charts.drawDay($("dayChart"), day);
    Charts.drawSizing($("sizeChart"), result);
    renderTable(result.monthly);
    $("monthReadout").textContent = "Hover a month. Annual grid import is " + fmt.kwh(result.totals.gridImport) + " kWh.";
    $("dayReadout").textContent = "Hover an hour.";
    $("sizeReadout").textContent = "Recommended " + fmt.kwh1(result.batteryKwh) + " kWh · knee " + fmt.kwh1(result.batteryKneeKwh) + " kWh · highest coverage in the sweep " + fmt.pct1(result.maxCoverage) + ".";
  }

  function csvStatus() {
    if (mode !== "csv") {
      $("csvStatus").textContent = "";
      return;
    }
    const parsed = parsedCsv();
    if (parsed.error) {
      $("csvStatus").textContent = parsed.error;
      return;
    }
    if (parsed.hourlyKwh) {
      const annual = parsed.hourlyKwh.length === 24
        ? SolarSim.sumOf(parsed.hourlyKwh) * 365
        : SolarSim.sumOf(parsed.hourlyKwh);
      const tail = parsed.note
        ? parsed.note
        : "The daily-shape control is unused because the hours are already specified.";
      $("csvStatus").textContent = parsed.hourlyKwh.length.toLocaleString("en-US") + " hourly values · " + fmt.kwh(annual) + " kWh a year. " + tail;
    } else {
      $("csvStatus").textContent = "12 monthly values · " + fmt.kwh(SolarSim.sumOf(parsed.monthlyKwh)) + " kWh a year. The daily shape still spreads each month across its hours.";
    }
  }

  function simulate() {
    syncDerivedLabels();
    csvStatus();
    const input = gather();
    if (input.error) {
      showError(input.error);
      if (mode === "csv") $("csvStatus").textContent = input.error;
      return;
    }
    const result = SolarSim.recommend(input);
    if (result.error) {
      showError(result.error);
      return;
    }
    render(result);
  }

  function schedule() {
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = 0;
      simulate();
    });
  }

  function bindCharts() {
    Charts.bind($("monthChart"), (hit) => {
      if (!hit || !lastResult) {
        if (lastResult) $("monthReadout").textContent = "Hover a month. Annual grid import is " + fmt.kwh(lastResult.totals.gridImport) + " kWh.";
        return;
      }
      const row = hit.row;
      $("monthReadout").textContent = SolarSim.MONTH_NAMES[hit.month] + ": load " + fmt.kwh(row.load) +
        " kWh, solar " + fmt.kwh(row.pv) + " kWh, grid import " + fmt.kwh(row.gridImport) + " kWh.";
    });
    Charts.bind($("dayChart"), (hit) => {
      if (!hit) {
        $("dayReadout").textContent = "Hover an hour.";
        return;
      }
      const hour = hit.hour;
      const label = (hour % 12 || 12) + (hour < 12 ? " a.m." : " p.m.");
      let text = label + ": load " + fmt.kwh1(hit.load) + " kWh, solar " + fmt.kwh1(hit.pv) + " kWh, grid " + fmt.kwh1(hit.grid) + " kWh";
      if (hit.soc != null) text += ", battery " + fmt.kwh1(hit.soc) + " kWh at the end of the hour";
      $("dayReadout").textContent = text;
    });
    Charts.bind($("sizeChart"), (hit) => {
      if (!hit || !lastResult) return;
      $("sizeReadout").textContent = fmt.kwh1(hit.kwh) + " kWh of battery · " + fmt.pct1(hit.coverage) + " on-site coverage · grid import " + fmt.kwh(hit.gridImport) + " kWh.";
    });
  }

  function formatYears(years) {
    if (years == null || !Number.isFinite(years)) return "No payoff";
    if (years <= 0) return "0 years";
    if (years > 60) return "Over 60 years";
    const rounded = Math.round(years * 10) / 10;
    const digits = Number.isInteger(rounded) ? 0 : 1;
    const text = rounded.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return text + (rounded === 1 ? " year" : " years");
  }

  function surplusRateText() {
    const cents = SolarSim.NET_SURPLUS_RATE * 100;
    return cents.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "¢";
  }

  function payText(value) {
    if (Math.abs(value) < 1) {
      return value.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    return fmt.money(value);
  }

  function billCard(label, value, detail, kind) {
    const card = document.createElement("div");
    card.className = "bill-card" + (kind ? " " + kind : "");
    const title = document.createElement("span");
    title.textContent = label;
    const strong = document.createElement("strong");
    strong.textContent = value;
    const note = document.createElement("em");
    note.textContent = detail;
    card.append(title, strong, note);
    return card;
  }

  function renderBill(result, solarText, batteryText) {
    const savings = result.bill.savings;
    if (savings > 1) $("result-heading").textContent = "Saves " + fmt.money(savings) + " a year.";
    else if (savings < -1) $("result-heading").textContent = "Adds " + fmt.money(-savings) + " a year.";
    else $("result-heading").textContent = "The bill barely changes.";

    const payoff = result.bill.payoff;
    const afterDetail = savings > 1 ? "Down " + fmt.money(savings) : "With the system";
    $("billHero").replaceChildren(
      billCard("Before", fmt.money(result.bill.before.total), "No solar", ""),
      billCard("After", fmt.money(result.bill.after.total), afterDetail, "after"),
      billCard("Payoff", formatYears(payoff.years), "Solar and battery", "")
    );
    let batteryDetail = fmt.pct1(result.totals.coverage) + " on-site";
    if (result.batteryKwh <= 0) {
      batteryDetail = result.coverageTargetMet ? "Not needed" : "Nothing to store";
    }
    $("sizeHero").replaceChildren(
      billCard("Solar", solarText, fmt.pct(result.offsetTarget) + " annual offset", "solar"),
      billCard("Battery", batteryText, batteryDetail, "battery")
    );

    const lines = [];
    lines.push(
      "Solar alone leaves a bill of " + fmt.money(result.bill.solarOnly.total) +
      " and pays off in " + formatYears(payoff.solarOnlyYears) + "."
    );
    if (result.batteryKwh > 0) {
      if (result.bill.batterySavings > 1) {
        lines.push(
          "The battery cuts another " + fmt.money(result.bill.batterySavings) +
          " and pays off in " + formatYears(payoff.batteryYears) + "."
        );
      } else if (result.bill.batterySavings < -1) {
        lines.push(
          "The battery adds " + fmt.money(-result.bill.batterySavings) +
          ". At these rates, storing midday exports and using them later is worth less than sending the power out."
        );
      } else {
        lines.push("The battery does not move the bill. It is there for the coverage target.");
      }
    }
    const after = result.bill.after;
    if (after.surplusKwh > 0.5) {
      lines.push(
        "The year sent out " + fmt.kwh(after.surplusKwh) +
        " kWh more than it took in. Those extra kilowatt-hours are paid at " +
        surplusRateText() + " each, " + payText(after.surplusCredit) + " at the year-end true-up."
      );
    }
    if (after.forfeited > 1) {
      lines.push(payText(after.forfeited) + " of retail credit is left after the charges. It is not paid out.");
    } else if (after.total < -1 && after.surplusCredit < 0.5) {
      lines.push("The energy charge is a credit.");
    }
    lines.push("An export is credited at the same price as an import in that hour. Kilowatt-hours inside a tier use that tier's price. The rest use the time-of-use price. Payoff divides the installed price, minus any incentive, by the first-year savings.");
    if (payoff.incentiveUsd > 0) lines.push("The incentive comes off the solar price first.");
    lines.push("Demand charges, taxes, rate increases, and degradation are left out.");
    $("bill").textContent = lines.join(" ");
  }

  function hourClock(hour) {
    const face = hour % 12 || 12;
    return face + (hour < 12 ? "a" : "p");
  }

  function hourName(hour) {
    const face = hour % 12 || 12;
    return face + (hour < 12 ? " a.m." : " p.m.");
  }

  function heatColor(t) {
    const clamped = Math.min(1, Math.max(0, t));
    const cool = [22, 122, 116];
    const mid = [212, 150, 46];
    const hot = [164, 54, 68];
    const pair = clamped < 0.5 ? [cool, mid, clamped / 0.5] : [mid, hot, (clamped - 0.5) / 0.5];
    const rgb = pair[0].map((channel, index) => Math.round(channel + (pair[1][index] - channel) * pair[2]));
    return "rgb(" + rgb.join(", ") + ")";
  }

  function periodHeat(index) {
    let min = Infinity;
    let max = -Infinity;
    ratePlan.periods.forEach((period) => {
      min = Math.min(min, period.importRate);
      max = Math.max(max, period.importRate);
    });
    const rate = ratePlan.periods[index] ? ratePlan.periods[index].importRate : min;
    const span = max - min;
    return heatColor(span < 0.005 ? 0.45 : (rate - min) / span);
  }

  function colorCell(cell, periodIndex, preview) {
    const period = ratePlan.periods[periodIndex] || ratePlan.periods[0];
    const hour = Number(cell.dataset.hour);
    const col = Number(cell.dataset.col);
    cell.style.background = periodHeat(Math.min(periodIndex, ratePlan.periods.length - 1));
    cell.classList.toggle("is-preview", Boolean(preview));
    const column = SolarSim.RATE_COLUMNS[col];
    cell.setAttribute("aria-label", hourName(hour) + ", " + column.detail + ", " + (period.name || "period") + ", " + fmt.rate(period.importRate));
    cell.title = cell.getAttribute("aria-label");
  }

  function recolor() {
    if (!ratePlan || !cellEls.length || drag) return;
    for (let hour = 0; hour < cellEls.length; hour++) {
      for (let col = 0; col < cellEls[hour].length; col++) {
        colorCell(cellEls[hour][col], ratePlan.grid[hour][col], false);
      }
    }
    document.querySelectorAll(".period-swatch").forEach((swatch) => {
      swatch.style.background = periodHeat(Number(swatch.dataset.index));
    });
  }

  function highlightBrush() {
    const period = ratePlan.periods[brush] || ratePlan.periods[0];
    const name = period.name || "This period";
    Array.from($("periodList").children).forEach((row) => {
      const index = Number(row.dataset.index);
      const on = index === brush;
      row.classList.toggle("is-brush", on);
      const swatch = row.querySelector(".period-swatch");
      if (!swatch) return;
      swatch.setAttribute("aria-pressed", String(on));
      const label = ratePlan.periods[index] && ratePlan.periods[index].name ? ratePlan.periods[index].name : "this period";
      swatch.setAttribute("aria-label", "Paint with " + label);
      swatch.style.background = periodHeat(index);
    });
    const rowAndColumn = " Click an hour to paint that row, or a column heading to paint that kind of day.";
    if (brush === 0 || ratePlan.periods.length < 2) {
      $("brushHint").textContent = name + " is selected. Drag a rectangle to paint it." + rowAndColumn;
    } else {
      const base = ratePlan.periods[0].name || "the first period";
      $("brushHint").textContent = name + " is selected. Drag a rectangle to paint it. Drag a rectangle that starts on " + name + " to clear those hours back to " + base + "." + rowAndColumn;
    }
  }

  function rateField(labelText, className, value) {
    const label = document.createElement("label");
    label.append(document.createTextNode(labelText + " "));
    const input = document.createElement("input");
    input.type = "number";
    input.className = className;
    input.min = "0";
    input.max = "5";
    input.step = "0.01";
    input.inputMode = "decimal";
    input.value = String(value);
    label.appendChild(input);
    return label;
  }

  function renderPeriods() {
    const list = $("periodList");
    list.replaceChildren();
    ratePlan.periods.forEach((period, index) => {
      const row = document.createElement("div");
      row.className = "period";
      row.dataset.index = String(index);

      const swatch = document.createElement("button");
      swatch.type = "button";
      swatch.className = "period-swatch";
      swatch.dataset.index = String(index);

      const name = document.createElement("input");
      name.type = "text";
      name.className = "period-name";
      name.value = period.name;
      name.maxLength = 40;
      name.setAttribute("aria-label", "Name of period " + (index + 1));
      name.spellcheck = false;

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "period-remove";
      remove.dataset.index = String(index);
      remove.textContent = "Remove";
      remove.hidden = ratePlan.periods.length === 1;

      const rates = document.createElement("div");
      rates.className = "period-rates";
      rates.append(rateField("$ per kWh", "period-in", period.importRate));
      row.append(swatch, name, remove, rates);
      list.appendChild(row);
    });
    $("addPeriod").disabled = ratePlan.periods.length >= 8;
    highlightBrush();
  }

  function renderTiers() {
    const list = $("tierList");
    list.replaceChildren();
    ratePlan.tiers.forEach((tier, index) => {
      const row = document.createElement("div");
      row.className = "tier";
      row.dataset.index = String(index);

      const name = document.createElement("span");
      name.className = "tier-label";
      name.textContent = "Tier " + (index + 1);

      const capLabel = document.createElement("label");
      capLabel.append(document.createTextNode("Through "));
      const cap = document.createElement("input");
      cap.type = "number";
      cap.className = "tier-cap";
      cap.min = "0";
      cap.step = "1";
      cap.inputMode = "decimal";
      cap.value = String(tier.upToKwh == null ? 15 : tier.upToKwh);
      cap.setAttribute("aria-label", "Tier " + (index + 1) + " ends at this many kilowatt-hours a month");
      capLabel.append(cap, document.createTextNode(" kWh"));

      const priceLabel = document.createElement("label");
      priceLabel.append(document.createTextNode("Price "));
      const price = document.createElement("input");
      price.type = "number";
      price.className = "tier-price";
      price.min = "0";
      price.max = "5";
      price.step = "0.01";
      price.inputMode = "decimal";
      price.placeholder = "Hour price";
      price.value = tier.price == null ? "" : String(tier.price);
      price.setAttribute("aria-label", "Tier " + (index + 1) + " price per kilowatt-hour. Blank keeps the hour's price.");
      priceLabel.append(price, document.createTextNode(" $/kWh"));
      row.append(name, capLabel, priceLabel);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "tier-remove";
      remove.dataset.index = String(index);
      remove.textContent = "Remove";
      row.appendChild(remove);
      list.appendChild(row);
    });
    $("addTier").disabled = ratePlan.tiers.length >= 6;
  }

  function renderGrid() {
    const grid = $("touGrid");
    grid.replaceChildren();
    cellEls = [];
    const corner = document.createElement("span");
    corner.className = "tou-corner";
    corner.textContent = "Hour";
    grid.appendChild(corner);
    SolarSim.RATE_COLUMNS.forEach((column, col) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tou-col";
      button.dataset.col = String(col);
      button.title = column.detail + ". Click to paint this column.";
      button.append(document.createTextNode(column.season), document.createElement("br"), document.createTextNode(column.days));
      grid.appendChild(button);
    });
    for (let hour = 0; hour < 24; hour++) {
      const label = document.createElement("button");
      label.type = "button";
      label.className = "tou-hour" + (hour >= 16 && hour < 21 ? " is-peak-hour" : "");
      label.dataset.hour = String(hour);
      label.textContent = hourClock(hour);
      label.title = "Paint " + hourName(hour) + " across the year";
      grid.appendChild(label);
      const row = [];
      for (let col = 0; col < 4; col++) {
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "tou-cell";
        cell.dataset.hour = String(hour);
        cell.dataset.col = String(col);
        grid.appendChild(cell);
        row.push(cell);
      }
      cellEls.push(row);
    }
    recolor();
  }

  function renderRateSummary() {
    if (!ratePlan) return;
    $("rateAverage").textContent = fmt.rate(SolarSim.averageImportRate(ratePlan));
  }

  function renderRateEditor() {
    renderPeriods();
    renderTiers();
    renderGrid();
    renderRateSummary();
  }

  function syncRatePlanFromDom() {
    if (!ratePlan) return;
    $("periodList").querySelectorAll(".period").forEach((row) => {
      const period = ratePlan.periods[Number(row.dataset.index)];
      if (!period) return;
      period.name = row.querySelector(".period-name").value.slice(0, 40);
      const imported = Number(row.querySelector(".period-in").value);
      if (Number.isFinite(imported)) period.importRate = imported;
    });
    $("tierList").querySelectorAll(".tier").forEach((row) => {
      const tier = ratePlan.tiers[Number(row.dataset.index)];
      if (!tier) return;
      const priceInput = row.querySelector(".tier-price");
      if (priceInput) {
        const raw = priceInput.value.trim();
        if (raw === "") tier.price = null;
        else {
          const price = Number(raw);
          if (Number.isFinite(price)) tier.price = Math.max(0, price);
        }
      }
      const capInput = row.querySelector(".tier-cap");
      if (capInput) {
        const cap = Number(capInput.value);
        if (Number.isFinite(cap)) tier.upToKwh = Math.max(0, cap);
      }
    });
    const fixed = readNumber("fixedMonthly");
    if (fixed != null) ratePlan.fixedMonthly = fixed;
    renderRateSummary();
  }

  function addPeriod() {
    if (ratePlan.periods.length >= 8) return;
    syncRatePlanFromDom();
    const base = ratePlan.periods[0];
    ratePlan.periods.push({
      id: "p" + ratePlan.periods.length + "-" + Date.now(),
      name: "Period " + (ratePlan.periods.length + 1),
      importRate: base.importRate,
    });
    brush = ratePlan.periods.length - 1;
    renderPeriods();
    schedule();
  }

  function removePeriod(index) {
    if (ratePlan.periods.length <= 1) return;
    syncRatePlanFromDom();
    ratePlan.periods.splice(index, 1);
    SolarSim.reindexGrid(ratePlan.grid, index);
    if (brush === index) brush = 0;
    else if (brush > index) brush -= 1;
    if (brush >= ratePlan.periods.length) brush = 0;
    renderPeriods();
    recolor();
    schedule();
  }

  function addTier() {
    if (ratePlan.tiers.length >= 6) return;
    syncRatePlanFromDom();
    const previous = ratePlan.tiers[ratePlan.tiers.length - 1];
    const floor = previous && Number.isFinite(Number(previous.upToKwh)) ? Number(previous.upToKwh) : 0;
    const base = ratePlan.periods[0];
    const price = previous && Number.isFinite(previous.price) ? previous.price : (base && Number.isFinite(base.importRate) ? base.importRate : 0.38);
    ratePlan.tiers.push({ upToKwh: floor + 15, price: price });
    renderTiers();
    schedule();
  }

  function removeTier(index) {
    if (index < 0 || index >= ratePlan.tiers.length) return;
    syncRatePlanFromDom();
    ratePlan.tiers.splice(index, 1);
    renderTiers();
    schedule();
  }

  function paintModeAt(hour, col) {
    if (brush !== 0 && ratePlan.grid[hour][col] === brush) return "clear";
    return "fill";
  }

  function forRect(rect, fn) {
    const hour0 = Math.min(rect.hour0, rect.hour1);
    const hour1 = Math.max(rect.hour0, rect.hour1);
    const col0 = Math.min(rect.col0, rect.col1);
    const col1 = Math.max(rect.col0, rect.col1);
    for (let hour = hour0; hour <= hour1; hour++) {
      for (let col = col0; col <= col1; col++) fn(hour, col);
    }
  }

  function targetPeriod(mode) {
    return mode === "clear" ? 0 : brush;
  }

  function describePaint(rect, mode) {
    const hour0 = Math.min(rect.hour0, rect.hour1);
    const hour1 = Math.max(rect.hour0, rect.hour1);
    const col0 = Math.min(rect.col0, rect.col1);
    const col1 = Math.max(rect.col0, rect.col1);
    const hours = hour0 === hour1 ? hourName(hour0) : hourName(hour0) + " to " + hourName(hour1);
    const columns = [];
    for (let col = col0; col <= col1; col++) columns.push(SolarSim.RATE_COLUMNS[col].short);
    const period = ratePlan.periods[targetPeriod(mode)];
    const verb = mode === "clear" ? "Cleared " : "Filled ";
    return verb + hours + " on " + columns.join(" and ") + " with " + (period.name || "the base period") + ".";
  }

  function clearPreview() {
    previewCells.forEach((cell) => {
      colorCell(cell, ratePlan.grid[Number(cell.dataset.hour)][Number(cell.dataset.col)], false);
    });
    previewCells = [];
  }

  function showPreview() {
    clearPreview();
    const periodIndex = targetPeriod(drag.mode);
    forRect(drag, (hour, col) => {
      const cell = cellEls[hour][col];
      colorCell(cell, periodIndex, true);
      previewCells.push(cell);
    });
  }

  function commitRect(rect) {
    const periodIndex = targetPeriod(rect.mode);
    forRect(rect, (hour, col) => {
      ratePlan.grid[hour][col] = periodIndex;
    });
    clearPreview();
    recolor();
    $("rateStatus").textContent = describePaint(rect, rect.mode);
  }

  function paintColumn(col) {
    let clearing = brush !== 0;
    for (let hour = 0; hour < 24; hour++) {
      if (ratePlan.grid[hour][col] !== brush) clearing = false;
    }
    commitRect({ hour0: 0, hour1: 23, col0: col, col1: col, mode: clearing ? "clear" : "fill" });
    schedule();
  }

  function paintRow(hour) {
    let clearing = brush !== 0;
    for (let col = 0; col < 4; col++) {
      if (ratePlan.grid[hour][col] !== brush) clearing = false;
    }
    commitRect({ hour0: hour, hour1: hour, col0: 0, col1: 3, mode: clearing ? "clear" : "fill" });
    schedule();
  }

  function cellFromPoint(x, y) {
    const element = document.elementFromPoint(x, y);
    return element && element.closest ? element.closest(".tou-cell") : null;
  }

  function onGridPointerDown(event) {
    if (event.button !== 0) return;
    if (event.target.closest(".tou-col") || event.target.closest(".tou-hour")) return;
    const cell = event.target.closest(".tou-cell");
    if (!cell) return;
    event.preventDefault();
    const hour = Number(cell.dataset.hour);
    const col = Number(cell.dataset.col);
    drag = {
      hour0: hour,
      col0: col,
      hour1: hour,
      col1: col,
      mode: paintModeAt(hour, col),
      pointerId: event.pointerId,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch (error) {
      drag = null;
      return;
    }
    showPreview();
  }

  function onGridPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const cell = cellFromPoint(event.clientX, event.clientY);
    if (!cell) return;
    const hour = Number(cell.dataset.hour);
    const col = Number(cell.dataset.col);
    if (hour === drag.hour1 && col === drag.col1) return;
    drag.hour1 = hour;
    drag.col1 = col;
    showPreview();
  }

  function finishDrag(event) {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return;
    const rect = drag;
    drag = null;
    commitRect(rect);
    ignoreClickUntil = Date.now() + 400;
    schedule();
  }

  function cancelDrag(event) {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return;
    drag = null;
    clearPreview();
  }

  function onGridClick(event) {
    if (Date.now() < ignoreClickUntil) return;
    const column = event.target.closest(".tou-col");
    if (column) {
      paintColumn(Number(column.dataset.col));
      return;
    }
    const hourButton = event.target.closest(".tou-hour");
    if (hourButton) {
      paintRow(Number(hourButton.dataset.hour));
      return;
    }
    const cell = event.target.closest(".tou-cell");
    if (!cell) return;
    const hour = Number(cell.dataset.hour);
    const col = Number(cell.dataset.col);
    commitRect({
      hour0: hour,
      hour1: hour,
      col0: col,
      col1: col,
      mode: paintModeAt(hour, col),
    });
    schedule();
  }

  function bindRateEditor() {
    $("periodList").addEventListener("click", (event) => {
      const remove = event.target.closest(".period-remove");
      if (remove) {
        event.preventDefault();
        removePeriod(Number(remove.dataset.index));
        return;
      }
      if (event.target.closest("input")) return;
      const row = event.target.closest(".period");
      if (!row) return;
      brush = Number(row.dataset.index);
      highlightBrush();
    });
    $("periodList").addEventListener("input", (event) => {
      if (!event.target.classList.contains("period-name")) return;
      const row = event.target.closest(".period");
      const period = ratePlan.periods[Number(row.dataset.index)];
      if (period) period.name = event.target.value.slice(0, 40);
      if (Number(row.dataset.index) === brush) highlightBrush();
    });
    $("tierList").addEventListener("click", (event) => {
      const remove = event.target.closest(".tier-remove");
      if (!remove) return;
      event.preventDefault();
      removeTier(Number(remove.dataset.index));
    });
    $("addPeriod").addEventListener("click", addPeriod);
    $("addTier").addEventListener("click", addTier);
    const grid = $("touGrid");
    grid.addEventListener("pointerdown", onGridPointerDown);
    grid.addEventListener("pointermove", onGridPointerMove);
    grid.addEventListener("pointerup", finishDrag);
    grid.addEventListener("pointercancel", cancelDrag);
    grid.addEventListener("click", onGridClick);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") cancelDrag();
    });
  }

  function init() {
    fillSelect("location", SolarSim.LOCATIONS);
    fillSelect("shape", listFromMap(SolarSim.CLEARNESS));
    fillSelect("diurnal", listFromMap(SolarSim.DIURNAL));
    fillSelect("season", listFromMap(SolarSim.SEASONS));
    const monthView = $("monthView");
    SolarSim.MONTH_NAMES.forEach((name, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = name;
      monthView.appendChild(option);
    });

    const chips = $("loadChips");
    Object.keys(SolarSim.LOAD_PRESETS).forEach((id) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = SolarSim.LOAD_PRESETS[id].name;
      button.setAttribute("aria-pressed", String(id === presetId));
      button.title = SolarSim.LOAD_PRESETS[id].detail;
      button.addEventListener("click", () => {
        presetId = id;
        setMonths(SolarSim.LOAD_PRESETS[id].monthly);
        Array.from(chips.children).forEach((child) => child.setAttribute("aria-pressed", String(child === button)));
        showMode("monthly");
        schedule();
      });
      chips.appendChild(button);
    });

    writeDefaults();
    showMode("monthly");

    $("planner").addEventListener("submit", (event) => event.preventDefault());
    $("modeMonthly").addEventListener("click", () => { showMode("monthly"); schedule(); });
    $("modeAnnual").addEventListener("click", () => { showMode("annual"); schedule(); });
    $("modeCsv").addEventListener("click", () => { showMode("csv"); schedule(); });
    $("pasteExample").addEventListener("click", () => {
      const rows = example.monthlyKwh.map((value, index) => (index + 1) + "," + value);
      $("csvText").value = "month,kwh\n" + rows.join("\n") + "\n";
      schedule();
    });
    $("csvFile").addEventListener("change", () => {
      const file = $("csvFile").files && $("csvFile").files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        $("csvText").value = String(reader.result || "");
        schedule();
      };
      reader.readAsText(file);
    });
    $("location").addEventListener("change", () => {
      const id = $("location").value;
      const loc = SolarSim.LOCATIONS.find((item) => item.id === id);
      if (loc && id !== "custom") {
        $("lat").value = String(loc.lat);
        $("yield").value = String(loc.yield);
        $("shape").value = loc.shape;
        if ($("lockAim").checked) applyAimLock();
      }
      schedule();
    });
    ["lat", "yield", "shape"].forEach((id) => {
      const onEdit = () => {
        $("location").value = "custom";
        if (id === "lat" && $("lockAim").checked) applyAimLock();
        schedule();
      };
      $(id).addEventListener("input", onEdit);
      $(id).addEventListener("change", onEdit);
    });
    $("lockAim").addEventListener("change", () => {
      syncAimLock();
      schedule();
    });
    $("season").addEventListener("change", () => {
      applyAnnual();
      schedule();
    });
    $("annualTotal").addEventListener("input", () => {
      if (mode === "annual") applyAnnual();
      schedule();
    });
    $("reset").addEventListener("click", () => {
      presetId = "temperate";
      Array.from($("loadChips").children).forEach((child) => {
        child.setAttribute("aria-pressed", String(child.textContent === SolarSim.LOAD_PRESETS.temperate.name));
      });
      $("csvText").value = "";
      writeDefaults();
      showMode("monthly");
      schedule();
    });
    ["monthView", "dayMode"].forEach((id) => $(id).addEventListener("change", () => { if (lastResult) render(lastResult); }));

    const live = $("planner");
    live.addEventListener("input", (event) => {
      const id = event.target.id;
      if (id === "annualTotal" || id === "csvFile" || id === "lat" || id === "location" || id === "yield" || id === "shape") return;
      if (/^m\d+$/.test(id)) {
        presetId = null;
        Array.from($("loadChips").children).forEach((child) => child.setAttribute("aria-pressed", "false"));
      }
      schedule();
    });

    bindRateEditor();
    let ratesMotion = 0;
    function setRatesWide(wide) {
      const planner = $("planner");
      const panel = $("ratePanel");
      const result = $("result");
      const button = $("widenRates");
      const desktop = window.matchMedia("(min-width: 980px)").matches;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (wide) panel.scrollIntoView({ block: "nearest", behavior: "auto" });

      const token = ++ratesMotion;
      const listeners = [];
      const release = (element) => {
        if (token !== ratesMotion) return;
        element.style.transition = "";
        element.style.width = "";
        element.style.transform = "";
        element.style.zIndex = "";
      };
      const watch = (element, property) => {
        const onEnd = (event) => {
          if (event.target !== element || event.propertyName !== property || token !== ratesMotion) return;
          element.removeEventListener("transitionend", onEnd);
          element.style[property] = "";
          if (!element.style.width && !element.style.transform) {
            element.style.transition = "";
            element.style.zIndex = "";
          }
        };
        listeners.push([element, onEnd]);
        element.addEventListener("transitionend", onEnd);
      };
      if (!desktop || reduce) {
        release(panel);
        release(result);
        planner.classList.toggle("rates-wide", wide);
        button.setAttribute("aria-expanded", String(wide));
        button.textContent = wide ? "Collapse" : "Edit rates";
        return;
      }

      const firstPanel = panel.getBoundingClientRect();
      const firstResult = result.getBoundingClientRect();
      panel.style.transition = "none";
      result.style.transition = "none";
      panel.style.width = "";
      panel.style.transform = "";
      result.style.transform = "";
      planner.classList.toggle("rates-wide", wide);
      button.setAttribute("aria-expanded", String(wide));
      button.textContent = wide ? "Collapse" : "Edit rates";
      const lastPanel = panel.getBoundingClientRect();
      const lastResult = result.getBoundingClientRect();

      const ease = "0.45s cubic-bezier(0.22, 1, 0.36, 1)";
      const panelMotion = [];
      panel.style.width = firstPanel.width + "px";
      const panelShiftX = firstPanel.left - lastPanel.left;
      const panelShiftY = firstPanel.top - lastPanel.top;
      if (Math.abs(panelShiftX) > 0.5 || Math.abs(panelShiftY) > 0.5) {
        panel.style.transform = "translate(" + panelShiftX + "px, " + panelShiftY + "px)";
        panelMotion.push("transform");
      }
      if (Math.abs(firstPanel.width - lastPanel.width) > 0.5) panelMotion.push("width");
      const resultShiftX = firstResult.left - lastResult.left;
      const resultShiftY = firstResult.top - lastResult.top;
      const resultMoves = Math.abs(resultShiftX) > 0.5 || Math.abs(resultShiftY) > 0.5;
      if (resultMoves) {
        result.style.transform = "translate(" + resultShiftX + "px, " + resultShiftY + "px)";
        result.style.zIndex = "2";
      }
      panel.getBoundingClientRect();
      if (panelMotion.length) {
        panel.style.transition = panelMotion.map((property) => property + " " + ease).join(", ");
        if (panelMotion.indexOf("width") !== -1) panel.style.width = lastPanel.width + "px";
        if (panelMotion.indexOf("transform") !== -1) panel.style.transform = "translate(0, 0)";
        panelMotion.forEach((property) => watch(panel, property));
      } else {
        release(panel);
      }
      if (resultMoves) {
        result.style.transition = "transform " + ease;
        result.style.transform = "translate(0, 0)";
        watch(result, "transform");
      }
      window.setTimeout(() => {
        listeners.forEach(([target, onEnd]) => target.removeEventListener("transitionend", onEnd));
        release(panel);
        release(result);
      }, 700);
    }
    $("widenRates").addEventListener("click", () => {
      setRatesWide(!$("planner").classList.contains("rates-wide"));
    });
    bindCharts();
    window.addEventListener("resize", schedule);
    const theme = window.matchMedia("(prefers-color-scheme: dark)");
    if (theme.addEventListener) theme.addEventListener("change", () => { if (lastResult) render(lastResult); });
    simulate();
  }

  init();
})();
