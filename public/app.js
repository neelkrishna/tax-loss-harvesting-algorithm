const state = {
  simulations: [],
  selectedId: null,
  detail: null
};

const elements = {
  simList: document.getElementById("simList"),
  newSimBtn: document.getElementById("newSimBtn"),
  emptyCreateBtn: document.getElementById("emptyCreateBtn"),
  createPanel: document.getElementById("createPanel"),
  closeCreateBtn: document.getElementById("closeCreateBtn"),
  createForm: document.getElementById("createForm"),
  emptyState: document.getElementById("emptyState"),
  overviewPanel: document.getElementById("overviewPanel"),
  simTitle: document.getElementById("simTitle"),
  simMeta: document.getElementById("simMeta"),
  statsGrid: document.getElementById("statsGrid"),
  valueChart: document.getElementById("valueChart"),
  holdingsTable: document.getElementById("holdingsTable"),
  tradesTable: document.getElementById("tradesTable"),
  holdingsMeta: document.getElementById("holdingsMeta"),
  runNowBtn: document.getElementById("runNowBtn"),
  fastForwardBtn: document.getElementById("fastForwardBtn"),
  exportBtn: document.getElementById("exportBtn"),
  deleteBtn: document.getElementById("deleteBtn")
};

function formatMoney(value, digits = 0) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: digits
  }).format(value);
}

function formatNumber(value, digits = 2) {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  }).format(value);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: "Request failed" }));
    throw new Error(error.error || "Request failed");
  }
  return res.json();
}

function showCreatePanel(show) {
  elements.createPanel.classList.toggle("hidden", !show);
}

function showOverview(show) {
  elements.overviewPanel.classList.toggle("hidden", !show);
  elements.emptyState.classList.toggle("hidden", show);
}

function renderSimList() {
  elements.simList.innerHTML = "";
  if (!state.simulations.length) {
    elements.simList.innerHTML = "<p class=\"muted\">No simulations yet.</p>";
    return;
  }
  state.simulations.forEach((sim) => {
    const card = document.createElement("div");
    card.className = "sim-card" + (sim.id === state.selectedId ? " active" : "");
    card.innerHTML = `
      <h4>${sim.name}</h4>
      <p>${sim.status} • ${sim.lastSimulatedDate}</p>
      <p>${formatMoney(sim.totalValue)} value</p>
    `;
    card.addEventListener("click", () => {
      state.selectedId = sim.id;
      loadSimulation(sim.id);
      renderSimList();
    });
    elements.simList.appendChild(card);
  });
}

function renderStats(sim) {
  const perfDelta = sim.totalValue - sim.sp500Value;
  const perfPct = sim.sp500Value ? (perfDelta / sim.sp500Value) * 100 : 0;
  const stats = [
    { label: "Total value", value: formatMoney(sim.totalValue) },
    { label: "Cash", value: formatMoney(sim.cash) },
    { label: "Equity", value: formatMoney(sim.equity) },
    { label: "Harvested losses", value: formatMoney(sim.realizedLosses) },
    { label: "S&P 500 value", value: formatMoney(sim.sp500Value) },
    {
      label: "Alpha vs S&P 500",
      value: `${formatMoney(perfDelta)} (${formatNumber(perfPct, 2)}%)`
    }
  ];

  elements.statsGrid.innerHTML = "";
  stats.forEach((stat) => {
    const card = document.createElement("div");
    card.className = "stat-card";
    card.innerHTML = `
      <h4>${stat.label}</h4>
      <div class=\"value\">${stat.value}</div>
    `;
    elements.statsGrid.appendChild(card);
  });
}

function renderHoldings(sim) {
  elements.holdingsTable.innerHTML = "";
  if (!sim.holdings.length) {
    elements.holdingsTable.innerHTML = "<tr><td colspan=\"6\">No holdings yet.</td></tr>";
    return;
  }
  const totalValue = sim.holdings.reduce((sum, item) => sum + item.value, 0);
  elements.holdingsMeta.textContent = `${sim.holdings.length} positions • ${formatMoney(totalValue)} invested`;

  sim.holdings.forEach((item) => {
    const row = document.createElement("tr");
    const pnlClass = item.pnl >= 0 ? "positive" : "negative";
    row.innerHTML = `
      <td>${item.ticker}</td>
      <td>${formatNumber(item.shares)}</td>
      <td>${formatMoney(item.avgCost, 2)}</td>
      <td>${formatMoney(item.price, 2)}</td>
      <td>${formatMoney(item.value)}</td>
      <td class=\"${pnlClass}\">${formatMoney(item.pnl)}</td>
    `;
    elements.holdingsTable.appendChild(row);
  });
}

function renderTrades(sim) {
  elements.tradesTable.innerHTML = "";
  if (!sim.trades.length) {
    elements.tradesTable.innerHTML = "<tr><td colspan=\"6\">No trades yet.</td></tr>";
    return;
  }

  sim.trades.slice(0, 14).forEach((trade) => {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${trade.date}</td>
      <td>${trade.action}</td>
      <td>${trade.ticker}</td>
      <td>${formatNumber(trade.shares)}</td>
      <td>${formatMoney(trade.price, 2)}</td>
      <td>${trade.reason}</td>
    `;
    elements.tradesTable.appendChild(row);
  });
}

function drawChart(series) {
  const canvas = elements.valueChart;
  if (!canvas || !series.length) return;

  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const dpr = window.devicePixelRatio || 1;

  canvas.width = width * dpr;
  canvas.height = height * dpr;

  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const values = series.map((point) => point.totalValue);
  const benchmark = series.map((point) => point.sp500Value);
  const min = Math.min(...values, ...benchmark);
  const max = Math.max(...values, ...benchmark);
  const padding = 24;
  const chartW = width - padding * 2;
  const chartH = height - padding * 2;

  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.15)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i += 1) {
    const y = padding + (chartH / 4) * i;
    ctx.beginPath();
    ctx.moveTo(padding, y);
    ctx.lineTo(width - padding, y);
    ctx.stroke();
  }

  const scaleX = (index) => padding + (index / (series.length - 1 || 1)) * chartW;
  const scaleY = (val) => padding + (1 - (val - min) / (max - min || 1)) * chartH;

  const drawLine = (data, color) => {
    ctx.beginPath();
    data.forEach((val, i) => {
      const x = scaleX(i);
      const y = scaleY(val);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
  };

  drawLine(benchmark, "#ff8a5b");
  drawLine(values, "#3aa9ff");
}

function renderDetail(sim) {
  elements.simTitle.textContent = sim.name;
  elements.simMeta.textContent = `Started ${sim.startDate} • ${sim.status} • ${sim.progress}% complete`;

  renderStats(sim);
  renderHoldings(sim);
  renderTrades(sim);
  drawChart(sim.values);
}

async function loadSimulations() {
  const data = await api("/api/simulations");
  state.simulations = data.simulations;

  if (!state.simulations.length) {
    state.selectedId = null;
    showOverview(false);
  } else {
    state.selectedId = state.selectedId || state.simulations[0].id;
    await loadSimulation(state.selectedId);
  }
  renderSimList();
}

async function loadSimulation(id) {
  const data = await api(`/api/simulations/${id}`);
  state.detail = data.simulation;
  showOverview(true);
  renderDetail(state.detail);
  renderSimList();
}

async function advanceSimulation(days = null) {
  if (!state.selectedId) return;
  const payload = days ? { days } : {};
  const data = await api(`/api/simulations/${state.selectedId}/advance`, {
    method: "POST",
    body: JSON.stringify(payload)
  });
  state.detail = data.simulation;
  renderDetail(state.detail);
  await loadSimulations();
}

async function deleteSimulation() {
  if (!state.selectedId) return;
  await api(`/api/simulations/${state.selectedId}`, { method: "DELETE" });
  state.selectedId = null;
  await loadSimulations();
}

function exportSimulation() {
  if (!state.detail) return;
  const blob = new Blob([JSON.stringify(state.detail, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${state.detail.name.replace(/\s+/g, "-")}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function bindEvents() {
  elements.newSimBtn.addEventListener("click", () => showCreatePanel(true));
  elements.emptyCreateBtn.addEventListener("click", () => showCreatePanel(true));
  elements.closeCreateBtn.addEventListener("click", () => showCreatePanel(false));
  elements.runNowBtn.addEventListener("click", () => advanceSimulation());
  elements.fastForwardBtn.addEventListener("click", () => advanceSimulation(30));
  elements.deleteBtn.addEventListener("click", () => deleteSimulation());
  elements.exportBtn.addEventListener("click", exportSimulation);

  elements.createForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(elements.createForm);
    const payload = {
      name: formData.get("name"),
      initialCash: Number(formData.get("initialCash")),
      horizonMonths: Number(formData.get("horizonMonths")),
      lossThresholdPct: Number(formData.get("lossThresholdPct")) / 100,
      maxPositions: Number(formData.get("maxPositions")),
      cashReservePct: Number(formData.get("cashReservePct")) / 100,
      monthlyContribution: Number(formData.get("monthlyContribution")),
      volatilityProfile: formData.get("volatilityProfile"),
      allowFractional: formData.get("allowFractional") === "on",
      useRealPrices: formData.get("useRealPrices") === "on"
    };

    try {
      const data = await api("/api/simulations", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      showCreatePanel(false);
      state.selectedId = data.simulation.id;
      await loadSimulations();
      await loadSimulation(state.selectedId);
      elements.createForm.reset();
    } catch (err) {
      alert(err.message);
    }
  });

  window.addEventListener("resize", () => {
    if (state.detail) drawChart(state.detail.values);
  });
}

bindEvents();
loadSimulations();
