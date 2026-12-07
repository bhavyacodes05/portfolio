"use strict";

const $ = id => document.getElementById(id);
const integer = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
let bookBusy = false;
let studyStarted = false;
let curve = [];
let hovered = null;
let geometry;

async function api(path, payload) {
  const options = payload === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  };
  const response = await fetch(path, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Request failed.");
  return result;
}

function feedback(node, message, error = false) {
  node.textContent = message;
  node.classList.toggle("error", error);
}

function row(...values) {
  const tr = document.createElement("tr");
  for (const value of values) {
    const td = tr.insertCell();
    td.textContent = value;
  }
  return tr;
}

function empty(message, columns) {
  const tr = row(message);
  tr.firstChild.colSpan = columns;
  tr.firstChild.className = "empty";
  return tr;
}

function depthRows(levels, max, side) {
  if (!levels.length) return [empty("No orders", 2)];
  return levels.map(([price, quantity]) => {
    const tr = row(integer.format(price), integer.format(quantity));
    tr.className = "depth-row";
    tr.style.setProperty("--fill", (100 * quantity / max) + "%");
    tr.style.setProperty("--shade", side === "bid" ? "#20372f" : "#3b2c29");
    tr.firstChild.className = side;
    return tr;
  });
}

function showBook({ bids, asks, trades, live }) {
  const bid = bids[0]?.[0];
  const ask = asks[0]?.[0];
  $("best-bid").textContent = bid === undefined ? "–" : integer.format(bid);
  $("best-ask").textContent = ask === undefined ? "–" : integer.format(ask);
  $("spread").textContent = bid === undefined || ask === undefined ? "–" : integer.format(ask - bid);
  $("live").textContent = integer.format(live);
  const max = Math.max(1, ...[...bids, ...asks].map(level => level[1]));
  $("bids").replaceChildren(...depthRows(bids, max, "bid"));
  $("asks").replaceChildren(...depthRows(asks, max, "ask"));
  $("trade-count").textContent = trades.length > 20 ? "Latest 20 of " + trades.length : trades.length + " fills";
  const rows = trades.slice(-20).reverse().map(values => row(...values.map(n => integer.format(n))));
  $("trades").replaceChildren(...(rows.length ? rows : [empty("No fills yet", 4)]));
}

async function applyBook(getCommands, message) {
  if (bookBusy) return;
  bookBusy = true;
  const buttons = [...$("order-book").querySelectorAll("button")];
  buttons.forEach(button => button.disabled = true);
  try {
    const commands = await getCommands();
    const state = await api("/api/replay", { commands });
    $("commands").value = commands;
    showBook(state);
    const rejects = state.rejected;
    feedback($("book-feedback"), rejects.length ?
      rejects.length + " rejected · Last: " + rejects.at(-1) : message, rejects.length > 0);
  } catch (error) {
    feedback($("book-feedback"), error.message, true);
  } finally {
    bookBusy = false;
    buttons.forEach(button => button.disabled = false);
  }
}

const demo = () => applyBook(async () => (await api("/api/demo")).commands, "Sample orders loaded.");
const append = command => [$("commands").value.trim(), command].filter(Boolean).join("\n");

$("book-demo").addEventListener("click", demo);
$("book-reset").addEventListener("click", () => applyBook(() => "", "Book cleared."));
$("run-replay").addEventListener("click", () => applyBook(() => $("commands").value, "Replay complete."));
$("order-form").addEventListener("submit", event => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  const maxId = $("commands").value.split("\n").reduce((max, line) => {
    const [type, value] = line.trim().split(/\s+/);
    return type === "ADD" ? Math.max(max, Number(value) || 0) : max;
  }, 0);
  const id = maxId + 1;
  applyBook(() => append(["ADD", id, data.get("side"), Number(data.get("price")), Number(data.get("quantity"))].join(" ")), "Submitted order #" + id + ".");
});
$("cancel-form").addEventListener("submit", event => {
  event.preventDefault();
  const id = Number(new FormData(event.currentTarget).get("orderId"));
  applyBook(() => append("CANCEL " + id), "Cancelled order #" + id + ".");
});

async function runStudy(event) {
  event?.preventDefault();
  const form = $("study-form");
  const button = form.querySelector("button");
  if (button.disabled) return;
  const settings = Object.fromEntries(new FormData(form));
  button.disabled = true;
  feedback($("study-feedback"), "Running backtest. The first run may need to download data.");
  try {
    const result = await api("/api/backtest", settings);
    showStudy(result);
    feedback($("study-feedback"), "Backtest complete. The window was fitted on data before the holdout.");
  } catch (error) {
    feedback($("study-feedback"), error.message, true);
  } finally {
    button.disabled = false;
  }
}

function showStudy(result) {
  const fields = [
    ["Annualized return", "cagr", percent], ["Annualized Sharpe", "sharpe", number],
    ["Maximum drawdown", "max_drawdown", percent], ["Total return", "total_return", percent],
    ["One-way turnover", "turnover", number], ["Average exposure", "exposure", percent],
  ];
  const trend = result.metrics.find(metric => metric.strategy === "trend");
  const benchmark = result.metrics.find(metric => metric.strategy === "buy_and_hold");
  $("study-metrics").replaceChildren(...fields.map(([label, field, format]) =>
    row(label, ...[trend, benchmark].map(record => record[field] === "" ? "–" : format.format(Number(record[field]))))));
  const window = result.notes.find(note => note.startsWith("Selected training window:")).match(/\d+/)[0];
  $("trend-label").textContent = window + "-session trend rule";
  $("study-cost").textContent = number.format(result.cost) + " bps per unit of turnover";
  curve = result.curve;
  $("holdout-period").textContent = curve[0][0] + " to " + curve.at(-1)[0];
  $("study-results").hidden = false;
  hovered = null;
  $("chart-tooltip").hidden = true;
  drawChart();
}

const canvas = $("curve");
const tooltip = $("chart-tooltip");

function drawChart() {
  if (!curve.length || canvas.offsetWidth === 0) return;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  const left = 47, right = width - 15, top = 14, bottom = height - 29;
  const values = curve.flatMap(point => point.slice(1));
  const floor = Math.min(...values);
  const ceiling = Math.max(...values);
  const pad = Math.max((ceiling - floor) * 0.06, 0.01);
  const low = floor - pad, high = ceiling + pad;
  const x = index => left + (right - left) * index / (curve.length - 1);
  const y = value => bottom - (bottom - top) * (value - low) / (high - low);
  geometry = { left, right, width };
  ctx.font = "11px Consolas, monospace";
  ctx.fillStyle = "#a4b3b5";
  ctx.strokeStyle = "#303d40";
  ctx.lineWidth = 1;
  ctx.textBaseline = "middle";
  for (let step = 0; step <= 4; step++) {
    const value = low + (high - low) * step / 4;
    const py = y(value);
    ctx.beginPath();
    ctx.moveTo(left, py);
    ctx.lineTo(right, py);
    ctx.stroke();
    ctx.fillText(value.toFixed(2), 3, py);
  }
  ctx.textBaseline = "alphabetic";
  const labels = width < 450 ? 3 : 5;
  for (let step = 0; step < labels; step++) {
    const index = Math.round(step * (curve.length - 1) / (labels - 1));
    const label = curve[index][0].slice(0, 7);
    ctx.textAlign = step === 0 ? "left" : step === labels - 1 ? "right" : "center";
    ctx.fillText(label, x(index), height - 7);
  }
  for (const [series, color] of [[2, "#a9b9fb"], [1, "#7cdbb7"]]) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    curve.forEach((point, index) => {
      const method = index ? "lineTo" : "moveTo";
      ctx[method](x(index), y(point[series]));
    });
    ctx.stroke();
  }
  if (hovered !== null) {
    ctx.beginPath();
    ctx.strokeStyle = "#8da2a6";
    ctx.lineWidth = 1;
    ctx.moveTo(x(hovered), top);
    ctx.lineTo(x(hovered), bottom);
    ctx.stroke();
  }
}

canvas.addEventListener("pointermove", event => {
  if (!geometry || !curve.length) return;
  const local = event.clientX - canvas.getBoundingClientRect().left;
  const { left, right, width } = geometry;
  hovered = Math.max(0, Math.min(curve.length - 1, Math.round((local - left) / (right - left) * (curve.length - 1))));
  const [day, trend, benchmark] = curve[hovered];
  tooltip.textContent = day + "\nTrend " + trend.toFixed(3) + "\nBuy & hold " + benchmark.toFixed(3);
  tooltip.hidden = false;
  tooltip.style.left = Math.max(0, Math.min(local + 12, width - tooltip.offsetWidth)) + "px";
  drawChart();
});

canvas.addEventListener("pointerleave", () => {
  tooltip.hidden = true;
  hovered = null;
  drawChart();
});

$("study-form").addEventListener("submit", runStudy);
new ResizeObserver(drawChart).observe(canvas.parentElement);

function route() {
  const current = location.hash === "#backtest" ? "backtest" : "order-book";
  document.querySelectorAll(".screen").forEach(screen => screen.hidden = screen.id !== current);
  document.querySelectorAll("[data-route]").forEach(link => {
    if (link.dataset.route === current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (current === "backtest" && !studyStarted) {
    studyStarted = true;
    runStudy();
  } else if (current === "backtest") {
    drawChart();
  }
}

window.addEventListener("hashchange", route);
route();
demo();
