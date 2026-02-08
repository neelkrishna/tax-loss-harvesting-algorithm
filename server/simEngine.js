const { UNIVERSE, REPLACEMENTS } = require("./universe");
const { addDays, daysBetween, formatDate, parseDate } = require("./utils");
const { getRealPrice } = require("./priceProvider");

const DAY_MS = 86400000;

function hashString(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function toUnitFloat(hash) {
  return (hash % 100000) / 100000;
}

function seedFrom(key) {
  return (hashString(key) + 0x9e3779b9) >>> 0;
}

function nextRandom(sim, key) {
  let state = sim.rngStates[key];
  if (state === undefined) {
    state = seedFrom(`${sim.id}:${key}`);
  }
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  sim.rngStates[key] = state >>> 0;
  return (sim.rngStates[key] >>> 0) / 4294967296;
}

function randomNormal(sim, key) {
  const u1 = Math.max(nextRandom(sim, `${key}:u1`), 1e-12);
  const u2 = nextRandom(sim, `${key}:u2`);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function getMarketParams(profile) {
  switch (profile) {
    case "conservative":
      return { marketMu: 0.0002, marketVol: 0.008, idioVol: 0.007 };
    case "aggressive":
      return { marketMu: 0.00045, marketVol: 0.018, idioVol: 0.02 };
    default:
      return { marketMu: 0.0003, marketVol: 0.012, idioVol: 0.014 };
  }
}

function pickUniverse(maxPositions, seedKey) {
  const shuffled = [...UNIVERSE];
  let seed = seedFrom(seedKey || "universe");
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, maxPositions);
}

function initialPriceFor(ticker) {
  const base = 50 + (hashString(ticker) % 250);
  return Math.round(base * 100) / 100;
}

function getReplacement(ticker, universe, washSales, dateStr) {
  const primary = REPLACEMENTS[ticker];
  if (primary && primary !== ticker) {
    const washWindow = washSales[primary] ? daysBetween(washSales[primary], dateStr) : 999;
    if (washWindow >= 31) return primary;
  }

  const idx = universe.indexOf(ticker);
  const start = idx === -1 ? 0 : idx + 1;
  for (let i = 0; i < universe.length; i += 1) {
    const candidate = universe[(start + i) % universe.length];
    if (candidate === ticker) continue;
    const washWindow = washSales[candidate] ? daysBetween(washSales[candidate], dateStr) : 999;
    if (washWindow >= 31) return candidate;
  }
  return primary || ticker;
}

function createSimulation(config) {
  const now = new Date();
  const startDate = formatDate(now);
  const horizonDays = Math.max(1, Math.round((config.horizonMonths || 6) * 30));
  const endDate = formatDate(new Date(now.getTime() + horizonDays * DAY_MS));
  const id = `sim_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  const sim = {
    id,
    name: config.name || `Simulation ${new Date().toLocaleDateString()}`,
    createdAt: new Date().toISOString(),
    startDate,
    endDate,
    lastSimulatedDate: startDate,
    config: {
      initialCash: config.initialCash || 100000,
      horizonMonths: config.horizonMonths || 6,
      lossThresholdPct: config.lossThresholdPct || 0.05,
      maxPositions: config.maxPositions || 12,
      cashReservePct: config.cashReservePct || 0.02,
      monthlyContribution: config.monthlyContribution || 0,
      volatilityProfile: config.volatilityProfile || "balanced",
      allowFractional: config.allowFractional !== false,
      useRealPrices: Boolean(config.useRealPrices)
    },
    universe: UNIVERSE,
    selectedTickers: [],
    cash: 0,
    lots: [],
    trades: [],
    values: [],
    prices: {},
    indexStartPrice: 4000,
    indexPrice: 4000,
    rngStates: {},
    betas: {},
    washSales: {},
    metrics: {
      realizedLosses: 0,
      realizedGains: 0
    },
    lastContributionDate: null
  };

  for (const ticker of UNIVERSE) {
    sim.betas[ticker] = 0.85 + toUnitFloat(hashString(ticker)) * 0.5;
  }

  return sim;
}

function finalizeSimulation(sim) {
  sim.selectedTickers = pickUniverse(sim.config.maxPositions || 12, sim.id);
}

async function initializePortfolio(sim) {
  if (sim.values.length > 0) return;
  if (!sim.selectedTickers || !sim.selectedTickers.length) {
    finalizeSimulation(sim);
  }
  const investable = sim.config.initialCash * (1 - sim.config.cashReservePct);
  const allocation = investable / sim.selectedTickers.length;

  let cash = sim.config.initialCash;
  for (const ticker of sim.selectedTickers) {
    let price = initialPriceFor(ticker);
    if (sim.config.useRealPrices) {
      const real = await getRealPrice(ticker, sim.startDate);
      if (real) price = real;
    }
    sim.prices[ticker] = price;

    const shares = sim.config.allowFractional ? allocation / price : Math.floor(allocation / price);
    const cost = shares * price;
    if (shares <= 0) continue;

    cash -= cost;
    sim.lots.push({ ticker, shares, costBasis: price, buyDate: sim.startDate });
    sim.trades.push({
      date: sim.startDate,
      action: "BUY",
      ticker,
      shares,
      price,
      proceeds: -cost,
      reason: "Initial allocation"
    });
  }

  sim.cash = Math.round(cash * 100) / 100;

  if (sim.config.useRealPrices) {
    const indexPrice = await getRealPrice("SPY", sim.startDate);
    if (indexPrice) {
      sim.indexStartPrice = indexPrice;
      sim.indexPrice = indexPrice;
    }
  }

  const totalValue = sim.cash + computeHoldingsValue(sim);
  const spValue = sim.config.initialCash * (sim.indexPrice / sim.indexStartPrice);
  sim.values.push({
    date: sim.startDate,
    totalValue: round2(totalValue),
    sp500Value: round2(spValue),
    cash: round2(sim.cash),
    equity: round2(totalValue - sim.cash)
  });
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function computeHoldingsValue(sim) {
  let total = 0;
  for (const lot of sim.lots) {
    const price = sim.prices[lot.ticker] || initialPriceFor(lot.ticker);
    total += price * lot.shares;
  }
  return total;
}

function aggregateHoldings(sim) {
  const holdings = {};
  for (const lot of sim.lots) {
    if (!holdings[lot.ticker]) {
      holdings[lot.ticker] = { shares: 0, cost: 0 };
    }
    holdings[lot.ticker].shares += lot.shares;
    holdings[lot.ticker].cost += lot.shares * lot.costBasis;
  }
  for (const ticker of Object.keys(holdings)) {
    holdings[ticker].avgCost = holdings[ticker].cost / holdings[ticker].shares;
  }
  return holdings;
}

function applyContribution(sim, dateStr) {
  if (!sim.config.monthlyContribution) return;
  if (sim.lastContributionDate === dateStr) return;
  const startDay = parseDate(sim.startDate).getDate();
  const day = parseDate(dateStr).getDate();
  if (day !== startDay) return;

  const contribution = sim.config.monthlyContribution;
  sim.cash += contribution;
  sim.lastContributionDate = dateStr;

  const holdings = aggregateHoldings(sim);
  const tickers = Object.keys(holdings);
  if (!tickers.length) return;
  const allocation = contribution / tickers.length;
  for (const ticker of tickers) {
    const price = sim.prices[ticker] || initialPriceFor(ticker);
    const shares = sim.config.allowFractional ? allocation / price : Math.floor(allocation / price);
    if (shares <= 0) continue;
    const cost = shares * price;
    sim.cash -= cost;
    sim.lots.push({ ticker, shares, costBasis: price, buyDate: dateStr });
    sim.trades.push({
      date: dateStr,
      action: "BUY",
      ticker,
      shares,
      price,
      proceeds: -cost,
      reason: "Monthly contribution"
    });
  }
}

async function updatePrices(sim, dateStr) {
  const params = getMarketParams(sim.config.volatilityProfile);
  const marketShock = randomNormal(sim, `MARKET:${dateStr}`);
  const marketReturn = params.marketMu + params.marketVol * marketShock;

  if (sim.config.useRealPrices) {
    const indexReal = await getRealPrice("SPY", dateStr);
    if (indexReal) {
      sim.indexPrice = indexReal;
    } else {
      sim.indexPrice = Math.max(1, sim.indexPrice * (1 + marketReturn));
    }
  } else {
    sim.indexPrice = Math.max(1, sim.indexPrice * (1 + marketReturn));
  }

  for (const ticker of sim.universe) {
    let price = sim.prices[ticker] || initialPriceFor(ticker);
    if (sim.config.useRealPrices) {
      const real = await getRealPrice(ticker, dateStr);
      if (real) {
        sim.prices[ticker] = real;
        continue;
      }
    }

    const beta = sim.betas[ticker] || 1;
    const idioShock = randomNormal(sim, `${ticker}:${dateStr}`);
    const dailyReturn = marketReturn * beta + params.idioVol * idioShock;
    price = Math.max(1, price * (1 + dailyReturn));
    sim.prices[ticker] = round2(price);
  }
}

function harvestLosses(sim, dateStr) {
  const threshold = sim.config.lossThresholdPct;
  const newLots = [];

  for (const lot of sim.lots) {
    const price = sim.prices[lot.ticker] || initialPriceFor(lot.ticker);
    const lossPct = (price - lot.costBasis) / lot.costBasis;
    const heldDays = daysBetween(lot.buyDate, dateStr);
    const lastSale = sim.washSales[lot.ticker];
    const washWindow = lastSale ? daysBetween(lastSale, dateStr) : 999;

    if (lossPct <= -threshold && heldDays >= 31 && washWindow >= 31) {
      const proceeds = price * lot.shares;
      const pnl = (price - lot.costBasis) * lot.shares;
      sim.cash += proceeds;
      if (pnl < 0) sim.metrics.realizedLosses += Math.abs(pnl);
      if (pnl > 0) sim.metrics.realizedGains += pnl;

      sim.trades.push({
        date: dateStr,
        action: "SELL",
        ticker: lot.ticker,
        shares: lot.shares,
        price,
        proceeds,
        reason: "Harvest loss",
        loss: round2(pnl)
      });

      sim.washSales[lot.ticker] = dateStr;

      const replacement = getReplacement(lot.ticker, sim.universe, sim.washSales, dateStr);
      const replacementPrice = sim.prices[replacement] || initialPriceFor(replacement);
      const shares = sim.config.allowFractional ? proceeds / replacementPrice : Math.floor(proceeds / replacementPrice);
      const cost = shares * replacementPrice;
      if (shares > 0) {
        sim.cash -= cost;
        newLots.push({ ticker: replacement, shares, costBasis: replacementPrice, buyDate: dateStr });
        sim.trades.push({
          date: dateStr,
          action: "BUY",
          ticker: replacement,
          shares,
          price: replacementPrice,
          proceeds: -cost,
          reason: `Replacement for ${lot.ticker}`
        });
      }
    } else {
      newLots.push(lot);
    }
  }

  sim.lots = newLots;
}

async function advanceSimulation(sim, toDateStr) {
  await initializePortfolio(sim);
  let cursor = sim.lastSimulatedDate;
  let days = 0;

  if (daysBetween(cursor, toDateStr) <= 0) {
    return 0;
  }

  while (cursor !== toDateStr) {
    const next = addDays(cursor, 1);
    const endReached = daysBetween(next, sim.endDate) < 0;
    if (endReached) break;

    await updatePrices(sim, next);
    applyContribution(sim, next);
    harvestLosses(sim, next);

    const totalValue = sim.cash + computeHoldingsValue(sim);
    const spValue = sim.config.initialCash * (sim.indexPrice / sim.indexStartPrice);
    sim.values.push({
      date: next,
      totalValue: round2(totalValue),
      sp500Value: round2(spValue),
      cash: round2(sim.cash),
      equity: round2(totalValue - sim.cash)
    });

    sim.lastSimulatedDate = next;
    cursor = next;
    days += 1;

    if (next === toDateStr) break;
  }
  return days;
}

function getSimulationSummary(sim) {
  const holdings = aggregateHoldings(sim);
  const holdingsDetail = Object.keys(holdings).map((ticker) => {
    const price = sim.prices[ticker] || initialPriceFor(ticker);
    const shares = holdings[ticker].shares;
    const avgCost = holdings[ticker].avgCost;
    const value = price * shares;
    const pnl = (price - avgCost) * shares;
    return {
      ticker,
      shares: round2(shares),
      avgCost: round2(avgCost),
      price: round2(price),
      value: round2(value),
      pnl: round2(pnl)
    };
  });

  const totalValue = sim.cash + computeHoldingsValue(sim);
  const spValue = sim.config.initialCash * (sim.indexPrice / sim.indexStartPrice);

  const horizonDays = Math.max(1, sim.config.horizonMonths * 30);
  const progress = Math.min(1, daysBetween(sim.startDate, sim.lastSimulatedDate) / horizonDays);
  const status = daysBetween(sim.lastSimulatedDate, sim.endDate) <= 0 ? "completed" : "running";

  return {
    id: sim.id,
    name: sim.name,
    createdAt: sim.createdAt,
    startDate: sim.startDate,
    endDate: sim.endDate,
    lastSimulatedDate: sim.lastSimulatedDate,
    status,
    progress: round2(progress * 100),
    config: sim.config,
    cash: round2(sim.cash),
    totalValue: round2(totalValue),
    equity: round2(totalValue - sim.cash),
    sp500Value: round2(spValue),
    realizedLosses: round2(sim.metrics.realizedLosses),
    realizedGains: round2(sim.metrics.realizedGains),
    holdings: holdingsDetail.sort((a, b) => b.value - a.value),
    trades: sim.trades.slice(-120).reverse(),
    values: sim.values
  };
}

function getToday() {
  return formatDate(new Date());
}

module.exports = {
  createSimulation,
  advanceSimulation,
  getSimulationSummary,
  getToday
};
