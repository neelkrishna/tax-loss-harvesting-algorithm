const fs = require("fs");
const path = require("path");

const DATA_PATH = path.join(__dirname, "..", "data", "simulations.json");

function loadStore() {
  if (!fs.existsSync(DATA_PATH)) {
    return { sims: {} };
  }
  const raw = fs.readFileSync(DATA_PATH, "utf8");
  try {
    return JSON.parse(raw);
  } catch (err) {
    return { sims: {} };
  }
}

let store = loadStore();

function saveStore() {
  const tmpPath = `${DATA_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2));
  fs.renameSync(tmpPath, DATA_PATH);
}

function listSimulations() {
  return Object.values(store.sims || {});
}

function getSimulation(id) {
  return store.sims ? store.sims[id] : undefined;
}

function upsertSimulation(simulation) {
  if (!store.sims) store.sims = {};
  store.sims[simulation.id] = simulation;
  saveStore();
}

function deleteSimulation(id) {
  if (store.sims && store.sims[id]) {
    delete store.sims[id];
    saveStore();
    return true;
  }
  return false;
}

module.exports = {
  listSimulations,
  getSimulation,
  upsertSimulation,
  deleteSimulation
};
