/* Loads the copied solarsim package into Pyodide and draws one day of the year. */

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const JUNE_21 = 171;

const pvInput = document.getElementById("pv");
const capacityInput = document.getElementById("capacity");
const powerInput = document.getElementById("power");
const loadInput = document.getElementById("load");
const tariffInput = document.getElementById("tariff");
const dayInput = document.getElementById("day");
const runButton = document.getElementById("run");
const statusEl = document.getElementById("status");
const noteEl = document.getElementById("result-note");
const metricsEl = document.getElementById("metrics");
const errorEl = document.getElementById("error");
const chartEmpty = document.getElementById("chart-empty");
const canvas = document.getElementById("day-chart");

let pyodide = null;
let chart = null;
let lastResult = null;

function dateLabel(dayIndex) {
  let rest = dayIndex;
  for (let month = 0; month < 12; month += 1) {
    if (rest < MONTH_DAYS[month]) return `${MONTHS[month]} ${rest + 1}`;
    rest -= MONTH_DAYS[month];
  }
  return "December 31";
}

function hourLabel(hour) {
  if (hour === 0 || hour === 24) return "12a";
  if (hour === 12) return "12p";
  if (hour < 12) return `${hour}a`;
  return `${hour - 12}p`;
}

function money(value) {
  const sign = value < 0 ? "-" : "";
  const body = Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}$${body}`;
}

function kwh(value) {
  return `${value.toLocaleString("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} kWh`;
}

function setStatus(text, loading) {
  statusEl.textContent = text;
  statusEl.classList.toggle("loading", loading);
}

function showError(message) {
  errorEl.hidden = false;
  errorEl.textContent = message;
  metricsEl.hidden = true;
}

function readouts() {
  document.getElementById("pv-out").textContent = `${Number(pvInput.value).toFixed(1)} kW`;
  document.getElementById("capacity-out").textContent = `${Number(capacityInput.value).toFixed(1)} kWh`;
  document.getElementById("power-out").textContent = `${Number(powerInput.value).toFixed(1)} kW`;
  document.getElementById("day-out").textContent = dateLabel(Number(dayInput.value));
}

async function loadText(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not fetch ${url} (${response.status}). Run scripts/prepare_pages.py first.`);
  }
  return response.text();
}

async function boot() {
  readouts();
  if (typeof loadPyodide !== "function") {
    setStatus("Pyodide did not load.", false);
    return;
  }
  try {
    const [runtime, manifestText, driverText] = await Promise.all([
      loadPyodide({ indexURL: "https://cdn.jsdelivr.net/pyodide/v0.29.0/full/" }),
      loadText("pkg/manifest.json"),
      loadText("driver.py"),
    ]);
    pyodide = runtime;
    const manifest = JSON.parse(manifestText);
    pyodide.FS.mkdirTree("/lib/solarsim");
    for (const relative of manifest) {
      const source = await loadText(`pkg/${relative}`);
      pyodide.FS.writeFile(`/lib/${relative}`, source);
    }
    pyodide.FS.writeFile("/lib/driver.py", driverText);
    pyodide.runPython("import sys; sys.path.insert(0, '/lib'); import driver");
    runButton.disabled = false;
    setStatus("Engine ready.", false);
  } catch (err) {
    setStatus("The engine failed to load.", false);
    showError(String(err));
  }
}

function payload() {
  return {
    nameplate_kw: Number(pvInput.value),
    capacity_kwh: Number(capacityInput.value),
    power_kw: Number(powerInput.value),
    annual_kwh: Number(loadInput.value),
    tariff: tariffInput.value,
  };
}

function drawDay() {
  if (!lastResult || typeof Chart !== "function") return;
  const day = Number(dayInput.value);
  const start = day * 24;
  const slice = (series) => series.slice(start, start + 24);
  const labels = Array.from({ length: 24 }, (_, hour) => hourLabel(hour));
  const datasets = [
    { label: "PV", data: slice(lastResult.hours.pv), borderColor: "#b85c12", yAxisID: "kwh" },
    { label: "Load", data: slice(lastResult.hours.load), borderColor: "#3d4a57", yAxisID: "kwh" },
    { label: "Grid import", data: slice(lastResult.hours.grid_import), borderColor: "#8d2b22", yAxisID: "kwh" },
    { label: "Grid export", data: slice(lastResult.hours.grid_export), borderColor: "#0e6b46", yAxisID: "kwh" },
    {
      label: "Battery SOC",
      data: slice(lastResult.hours.soc),
      borderColor: "#3d5a80",
      borderDash: [5, 4],
      yAxisID: "soc",
    },
  ].map((series) => ({
    ...series,
    pointRadius: 0,
    tension: 0.25,
    borderWidth: 2,
  }));

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const options = {
    responsive: true,
    maintainAspectRatio: false,
    animation: reduce ? false : { duration: 300 },
    interaction: { mode: "index", intersect: false },
    scales: {
      kwh: {
        type: "linear",
        position: "left",
        title: { display: true, text: "kWh this hour" },
        beginAtZero: true,
      },
      soc: {
        type: "linear",
        position: "right",
        title: { display: true, text: "SOC kWh" },
        beginAtZero: true,
        grid: { drawOnChartArea: false },
      },
    },
  };

  chartEmpty.hidden = true;
  canvas.hidden = false;
  if (chart) {
    chart.data.labels = labels;
    chart.data.datasets = datasets;
    chart.update();
    return;
  }
  chart = new Chart(canvas, { type: "line", data: { labels, datasets }, options });
}

function showResult(result) {
  lastResult = result;
  errorEl.hidden = true;
  metricsEl.hidden = false;
  dayInput.disabled = false;
  const ratio = (result.self_consumption_ratio * 100).toFixed(1);
  document.getElementById("bill-before").textContent = money(result.bill_before_usd);
  document.getElementById("bill-after").textContent = money(result.bill_after_usd);
  document.getElementById("savings").textContent = money(result.savings_usd);
  document.getElementById("production").textContent = kwh(result.pv_production_kwh);
  document.getElementById("self-use").textContent = `${kwh(result.self_consumption_kwh)} (${ratio}%)`;
  document.getElementById("load-total").textContent = kwh(result.load_kwh);
  document.getElementById("grid-import").textContent = kwh(result.grid_import_kwh);
  document.getElementById("grid-export").textContent = kwh(result.grid_export_kwh);
  noteEl.textContent = `${result.tariff_note}. Dispatch: ${result.dispatch}.`;
  drawDay();
}

async function runYear() {
  if (!pyodide) return;
  runButton.disabled = true;
  setStatus("Running 8,760 hours…", true);
  try {
    pyodide.globals.set("payload_json", JSON.stringify(payload()));
    const raw = pyodide.runPython("driver.run_scenario(payload_json)");
    const result = JSON.parse(raw);
    if (result.error) {
      showError(result.error);
      setStatus("The engine returned an error.", false);
      return;
    }
    showResult(result);
    setStatus("Simulated 8,760 hours.", false);
  } catch (err) {
    showError(String(err));
    setStatus("The run failed.", false);
  } finally {
    runButton.disabled = false;
  }
}

for (const input of [pvInput, capacityInput, powerInput, dayInput]) {
  input.addEventListener("input", () => {
    readouts();
    if (input === dayInput) drawDay();
  });
}
runButton.addEventListener("click", () => { runYear(); });
dayInput.value = String(JUNE_21);
readouts();
boot();
