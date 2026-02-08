const https = require("https");
const { formatDate, parseDate } = require("./utils");

const seriesCache = new Map();
const inflight = new Map();
const failed = new Set();

function fetchCsv(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => resolve(data));
      })
      .on("error", reject);
  });
}

async function ensureSeries(ticker) {
  const key = ticker.toLowerCase();
  if (seriesCache.has(key) || failed.has(key)) return;
  if (inflight.has(key)) return inflight.get(key);

  const url = `https://stooq.com/q/d/l/?s=${key}&i=d`;
  const promise = fetchCsv(url)
    .then((csv) => {
      const lines = csv.trim().split("\n");
      const series = new Map();
      for (let i = 1; i < lines.length; i += 1) {
        const [date, open, high, low, close] = lines[i].split(",");
        if (!date || !close) continue;
        const price = Number(close);
        if (Number.isFinite(price)) {
          series.set(date, price);
        }
      }
      seriesCache.set(key, series);
    })
    .catch(() => {
      failed.add(key);
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, promise);
  return promise;
}

async function getRealPrice(ticker, dateStr) {
  const key = ticker.toLowerCase();
  if (failed.has(key)) return null;
  await ensureSeries(ticker);
  const series = seriesCache.get(key);
  if (!series) return null;
  if (series.has(dateStr)) return series.get(dateStr);

  // If exact date isn't in the series (weekend/holiday), fall back to most recent prior date.
  const date = parseDate(dateStr);
  for (let i = 1; i <= 7; i += 1) {
    const prior = new Date(date);
    prior.setDate(prior.getDate() - i);
    const priorStr = formatDate(prior);
    if (series.has(priorStr)) return series.get(priorStr);
  }
  return null;
}

module.exports = {
  getRealPrice
};
