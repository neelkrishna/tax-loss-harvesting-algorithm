# Harvest Lab

A lightweight tax-loss harvesting simulator with a multi-simulation dashboard. It runs locally with a simple Node server and a rich front-end UI.

## Run

```bash
npm start
```

Then open `http://localhost:3000`.

## Notes

- Simulations persist to `data/simulations.json`.
- The engine uses a correlated return model by default.
- Toggle **Use real prices** to attempt fetching public daily prices from Stooq (no API key required).
