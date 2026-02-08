const http = require("http");
const path = require("path");
const { parseJsonBody, sendJson, sendText, serveStatic, addDays } = require("./utils");
const store = require("./store");
const { createSimulation, advanceSimulation, getSimulationSummary, getToday } = require("./simEngine");

const publicDir = path.join(__dirname, "..", "public");
const PORT = process.env.PORT || 3000;

function matchRoute(url) {
  const [pathname] = url.split("?");
  return pathname;
}

async function handleApi(req, res) {
  const pathname = matchRoute(req.url);

  if (req.method === "GET" && pathname === "/api/health") {
    sendJson(res, 200, { ok: true, time: new Date().toISOString() });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/simulations") {
    const sims = store.listSimulations();
    const summaries = [];
    for (const sim of sims) {
      await advanceSimulation(sim, getToday());
      store.upsertSimulation(sim);
      const summary = getSimulationSummary(sim);
      summaries.push({
        id: summary.id,
        name: summary.name,
        createdAt: summary.createdAt,
        status: summary.status,
        totalValue: summary.totalValue,
        realizedLosses: summary.realizedLosses,
        lastSimulatedDate: summary.lastSimulatedDate,
        progress: summary.progress,
        horizonEnd: summary.endDate
      });
    }
    summaries.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    sendJson(res, 200, { simulations: summaries });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/simulations") {
    try {
      const body = await parseJsonBody(req);
      const sim = createSimulation(body);
      await advanceSimulation(sim, sim.startDate);
      store.upsertSimulation(sim);
      sendJson(res, 201, { simulation: getSimulationSummary(sim) });
      return true;
    } catch (err) {
      sendJson(res, 400, { error: "Invalid request", detail: err.message });
      return true;
    }
  }

  const simMatch = pathname.match(/^\/api\/simulations\/([^/]+)(?:\/(advance))?$/);
  if (simMatch) {
    const simId = decodeURIComponent(simMatch[1]);
    const action = simMatch[2];
    const sim = store.getSimulation(simId);
    if (!sim) {
      sendJson(res, 404, { error: "Simulation not found" });
      return true;
    }

    if (!action && req.method === "GET") {
      await advanceSimulation(sim, getToday());
      store.upsertSimulation(sim);
      sendJson(res, 200, { simulation: getSimulationSummary(sim) });
      return true;
    }

    if (action === "advance" && req.method === "POST") {
      const body = await parseJsonBody(req);
      let target = getToday();
      if (body && body.days) {
        target = addDays(sim.lastSimulatedDate, Math.max(1, Number(body.days)));
      }
      if (body && body.toDate) {
        target = body.toDate;
      }

      await advanceSimulation(sim, target);
      store.upsertSimulation(sim);
      sendJson(res, 200, { simulation: getSimulationSummary(sim) });
      return true;
    }

    if (!action && req.method === "DELETE") {
      store.deleteSimulation(simId);
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.url.startsWith("/api/")) {
      const handled = await handleApi(req, res);
      if (!handled) sendJson(res, 404, { error: "Not found" });
      return;
    }

    const served = serveStatic(req, res, publicDir);
    if (!served) {
      sendText(res, 404, "Not Found");
    }
  } catch (err) {
    sendJson(res, 500, { error: "Server error", detail: err.message });
  }
});

server.listen(PORT, () => {
  console.log(`TLH simulator running at http://localhost:${PORT}`);
});
