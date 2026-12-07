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
    $("importRate").value = String(example.importRate);
    $("exportRate").value = String(example.exportRate);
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
    const importRate = readNumber("importRate");
    const exportRate = readNumber("exportRate");
    const numbers = [lat, specificYield, tilt, azimuth, rte, reserve, cRate, importRate, exportRate];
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
      importRate,
      exportRate,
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
    $("result-heading").textContent = "Add " + solarText + " of solar and " + batteryText + " of battery.";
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

    const direction = result.bill.after < 0 ? " The export credit is larger than the remaining import charges." : "";
    $("bill").textContent = "At " + fmt.rate(result.bill.importRate) + "/kWh in and " + fmt.rate(result.bill.exportRate) +
      "/kWh out, the energy portion of the bill moves from " + fmt.money(result.bill.before) + " to " +
      fmt.money(result.bill.after) + "." + direction + " Fixed charges are not included.";

    $("diurnal").disabled = Boolean(inputHourly);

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

    bindCharts();
    window.addEventListener("resize", schedule);
    const theme = window.matchMedia("(prefers-color-scheme: dark)");
    if (theme.addEventListener) theme.addEventListener("change", () => { if (lastResult) render(lastResult); });
    simulate();
  }

  init();
})();
