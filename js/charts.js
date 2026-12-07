/*
 * Canvas charts for Solar Sizing Lab. No dependencies.
 * Colors are read from CSS variables so light and dark themes match.
 * Created by James Christian Short
 */
const Charts = (function () {
  "use strict";

  const hitters = new WeakMap();

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function palette() {
    return {
      ink: cssVar("--ink"),
      muted: cssVar("--muted"),
      line: cssVar("--line"),
      solar: cssVar("--solar"),
      battery: cssVar("--battery"),
      load: cssVar("--load"),
      grid: cssVar("--grid"),
      paper: cssVar("--paper"),
      warn: cssVar("--warn"),
      sans: cssVar("--sans") || "sans-serif",
    };
  }

  function setup(canvas) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width < 20 || height < 20) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, width, height };
  }

  function niceMax(value) {
    if (!(value > 0)) return 1;
    const pow = Math.pow(10, Math.floor(Math.log10(value)));
    const candidates = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    for (let i = 0; i < candidates.length; i++) {
      const mark = candidates[i] * pow;
      if (mark >= value * 0.98) return mark;
    }
    return 10 * pow;
  }

  function formatTick(value, max) {
    if (max >= 100) return Math.round(value).toLocaleString("en-US");
    return value.toLocaleString("en-US", { maximumFractionDigits: 1 });
  }

  function gridLines(ctx, colors, pad, plotW, plotH) {
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = 1;
    ctx.font = "12px " + colors.sans;
    for (let tick = 0; tick <= 4; tick++) {
      const y = pad.top + (1 - tick / 4) * plotH;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
    }
  }

  function drawMonthly(canvas, result) {
    const surface = setup(canvas);
    if (!surface || !result) return;
    const { ctx, width, height } = surface;
    const colors = palette();
    const pad = { left: 52, right: 12, top: 12, bottom: 28 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const maxValue = Math.max.apply(null, result.monthly.map((row) => Math.max(row.load, row.pv, row.gridImport)));
    const yMax = niceMax(maxValue);
    ctx.clearRect(0, 0, width, height);
    gridLines(ctx, colors, pad, plotW, plotH);
    ctx.font = "12px " + colors.sans;
    ctx.fillStyle = colors.muted;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let tick = 0; tick <= 4; tick++) {
      const value = (yMax * tick) / 4;
      const y = pad.top + (1 - tick / 4) * plotH;
      ctx.fillText(formatTick(value, yMax), pad.left - 8, y);
    }

    const groupW = plotW / 12;
    const barW = Math.max(2, (groupW - 10) / 3);
    const rects = [];
    const series = [
      { key: "load", color: colors.load },
      { key: "pv", color: colors.solar },
      { key: "gridImport", color: colors.grid },
    ];

    result.monthly.forEach((row, month) => {
      series.forEach((item, seriesIndex) => {
        const value = row[item.key];
        const h = (value / yMax) * plotH;
        const x = pad.left + month * groupW + 4 + seriesIndex * barW;
        const y = pad.top + plotH - h;
        ctx.fillStyle = item.color;
        ctx.fillRect(x, y, Math.max(1, barW - 1), h);
      });
      rects.push({
        x: pad.left + month * groupW,
        w: groupW,
        month,
        row,
      });
      ctx.fillStyle = colors.muted;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const label = groupW < 42 ? SolarSim.MONTH_SHORT[month].slice(0, 1) : SolarSim.MONTH_SHORT[month];
      ctx.fillText(label, pad.left + month * groupW + groupW / 2, pad.top + plotH + 8);
    });

    hitters.set(canvas, function (x) {
      for (let i = 0; i < rects.length; i++) {
        if (x >= rects[i].x && x < rects[i].x + rects[i].w) return rects[i];
      }
      return null;
    });

    canvas.setAttribute("role", "img");
    canvas.setAttribute(
      "aria-label",
      "Monthly load, solar production, and grid import for a " + result.solarKw + " kilowatt array and a " + result.batteryKwh + " kilowatt-hour battery."
    );
  }

  function drawDay(canvas, day) {
    const surface = setup(canvas);
    if (!surface || !day) return;
    const { ctx, width, height } = surface;
    const colors = palette();
    const showSoc = day.soc && day.batteryKwh > 0;
    const pad = { left: 48, right: showSoc ? 48 : 16, top: 12, bottom: 28 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const maxLeft = Math.max.apply(null, day.load.concat(day.pv, day.grid));
    const yMax = niceMax(maxLeft);
    const socMax = Math.max(day.batteryKwh || 0, 1);

    ctx.clearRect(0, 0, width, height);
    gridLines(ctx, colors, pad, plotW, plotH);
    ctx.font = "12px " + colors.sans;
    ctx.fillStyle = colors.muted;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let tick = 0; tick <= 4; tick++) {
      const value = (yMax * tick) / 4;
      const y = pad.top + (1 - tick / 4) * plotH;
      ctx.fillText(formatTick(value, yMax), pad.left - 8, y);
    }
    if (showSoc) {
      ctx.textAlign = "left";
      for (let tick = 0; tick <= 4; tick++) {
        const value = (socMax * tick) / 4;
        const y = pad.top + (1 - tick / 4) * plotH;
        ctx.fillText(formatTick(value, socMax), pad.left + plotW + 8, y);
      }
    }

    function xAt(hour) {
      return pad.left + (hour / 23) * plotW;
    }
    function yLeft(value) {
      return pad.top + (1 - value / yMax) * plotH;
    }

    ctx.beginPath();
    day.load.forEach((value, hour) => {
      const x = xAt(hour);
      const y = yLeft(value);
      if (hour === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineTo(xAt(23), pad.top + plotH);
    ctx.lineTo(xAt(0), pad.top + plotH);
    ctx.closePath();
    ctx.fillStyle = colors.load;
    ctx.globalAlpha = 0.18;
    ctx.fill();
    ctx.globalAlpha = 1;

    function stroke(values, color, dashed) {
      ctx.beginPath();
      values.forEach((value, hour) => {
        const x = xAt(hour);
        const y = yLeft(value);
        if (hour === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash(dashed ? [4, 4] : []);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    stroke(day.load, colors.load, false);
    stroke(day.pv, colors.solar, false);
    stroke(day.grid, colors.grid, false);

    if (showSoc) {
      ctx.beginPath();
      day.soc.forEach((value, hour) => {
        const x = xAt(hour);
        const y = pad.top + (1 - value / socMax) * plotH;
        if (hour === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = colors.battery;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = colors.muted;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ["12a", "6a", "12p", "6p"].forEach((label, index) => {
      const hour = index * 6;
      ctx.fillText(label, xAt(hour), pad.top + plotH + 8);
    });

    hitters.set(canvas, function (x) {
      if (x < pad.left || x > pad.left + plotW) return null;
      const hour = Math.round(((x - pad.left) / plotW) * 23);
      return {
        hour,
        load: day.load[hour],
        pv: day.pv[hour],
        grid: day.grid[hour],
        soc: showSoc ? day.soc[hour] : null,
      };
    });
  }

  function drawSizing(canvas, result) {
    const surface = setup(canvas);
    if (!surface || !result) return;
    const { ctx, width, height } = surface;
    const colors = palette();
    const pad = { left: 44, right: 16, top: 16, bottom: 32 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const xMax = result.batteryCapKwh || result.curve[result.curve.length - 1].kwh || 1;
    ctx.clearRect(0, 0, width, height);
    gridLines(ctx, colors, pad, plotW, plotH);
    ctx.font = "12px " + colors.sans;
    ctx.fillStyle = colors.muted;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let tick = 0; tick <= 4; tick++) {
      const value = 25 * tick;
      const y = pad.top + (1 - tick / 4) * plotH;
      ctx.fillText(String(value), pad.left - 8, y);
    }

    function xAt(kwh) {
      return pad.left + (kwh / xMax) * plotW;
    }
    function yAt(coverage) {
      return pad.top + (1 - coverage) * plotH;
    }

    const targetY = yAt(result.coverageTarget);
    ctx.beginPath();
    ctx.moveTo(pad.left, targetY);
    ctx.lineTo(pad.left + plotW, targetY);
    ctx.strokeStyle = colors.warn;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    result.curve.forEach((point, index) => {
      const x = xAt(point.kwh);
      const y = yAt(point.coverage);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = colors.battery;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    function marker(kwh, filled) {
      const point = nearest(result.curve, kwh);
      ctx.beginPath();
      ctx.arc(xAt(kwh), yAt(point.coverage), 5, 0, Math.PI * 2);
      ctx.fillStyle = filled ? colors.battery : colors.paper;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = colors.battery;
      ctx.stroke();
    }
    marker(result.batteryKwh, true);
    if (Math.abs(result.batteryKneeKwh - result.batteryKwh) >= 1) marker(result.batteryKneeKwh, false);

    ctx.fillStyle = colors.muted;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    [0, xMax / 2, xMax].forEach((kwh) => {
      ctx.fillText(Math.round(kwh) + " kWh", xAt(kwh), pad.top + plotH + 8);
    });

    hitters.set(canvas, function (x) {
      if (x < pad.left || x > pad.left + plotW) return null;
      const kwh = ((x - pad.left) / plotW) * xMax;
      const point = nearest(result.curve, kwh);
      return point;
    });

    canvas.setAttribute("role", "img");
    canvas.setAttribute(
      "aria-label",
      "On-site coverage versus battery size. The recommendation is " + result.batteryKwh + " kilowatt-hours."
    );
  }

  function nearest(points, kwh) {
    let best = points[0];
    let gap = Infinity;
    for (let i = 0; i < points.length; i++) {
      const next = Math.abs(points[i].kwh - kwh);
      if (next < gap) {
        gap = next;
        best = points[i];
      }
    }
    return best;
  }

  function bind(canvas, onHover) {
    function pointer(event) {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const hit = hitters.get(canvas);
      onHover(hit ? hit(x) : null);
    }
    canvas.addEventListener("mousemove", pointer);
    canvas.addEventListener("touchstart", pointer, { passive: true });
    canvas.addEventListener("touchmove", pointer, { passive: true });
    canvas.addEventListener("mouseleave", function () { onHover(null); });
  }

  return { drawMonthly, drawDay, drawSizing, bind };
})();
