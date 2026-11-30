// VeilSignal — deterministic synthetic OHLCV fixtures (seeded, no network).
// Each symbol has 60 candles. Verified against src/strategy.ts with the demo
// config: BTC/USD -> BUY, ETH/USD -> SELL, SOL/USD -> HOLD.
// Regenerate deterministically: same seed => same candles => same signals.

import type { Candle } from "./strategy.ts";

/** Demo config — public in docs ONLY as "demo values", never returned by the API/contract. */
export const DEMO_CONFIG = {
  strategy_id: "veil-ma-crossover",
  version: "0.1.0",
  fast_period: 9,
  slow_period: 21,
  vol_threshold_bps: 250,
  min_confidence_bps: 15,
  max_position_bps: 1000,
} as const;

export const CONTRACT_VERSION = "0.1.0";
export const CONTRACT_TAIL = "veil-strategy";
export const STRATEGY_ID = "veil-ma-crossover";

export const PUBLIC_METADATA = {
  strategy_id: "veil-ma-crossover",
  name: "Veil MA Crossover",
  description:
    "EMA crossover with ATR volatility guard. Private parameters are sealed in the creator tenant.",
  assets: ["BTC/USD", "ETH/USD", "SOL/USD"],
  risk_category: "medium",
  version: "0.1.0",
  functions: [
    "get-public-metadata",
    "evaluate-strategy",
    "get-execution-summary",
    "validate-subscription",
  ],
} as const;

/** mulberry32 — small deterministic PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildCandles(
  seed: number,
  startPrice: number,
  drifts: Array<{ from: number; driftPct: number; noisePct: number }>,
  baseVolume: number,
): Candle[] {
  const rand = mulberry32(seed);
  const candles: Candle[] = [];
  let prevClose = startPrice;
  for (let i = 0; i < 60; i++) {
    // Last matching phase (highest `from` <= i).
    let active = drifts[0];
    for (const d of drifts) if (i >= d.from) active = d;
    const shock = (rand() * 2 - 1) * active.noisePct;
    const close = prevClose * (1 + active.driftPct + shock);
    const open = prevClose;
    const wick = rand() * 0.0008;
    const high = Math.max(open, close) * (1 + wick);
    const low = Math.min(open, close) * (1 - wick);
    const volume = baseVolume * (0.7 + rand() * 0.6);
    candles.push({ o: open, h: high, l: low, c: close, v: volume });
    prevClose = close;
  }
  return candles;
}

// BTC/USD: gentle decline, then a strong late rally -> fast EMA crosses above slow on the last candles.
const BTC_CANDLES = buildCandles(
  1103515245,
  90000,
  [
    { from: 0, driftPct: -0.0012, noisePct: 0.0012 },
    { from: 56, driftPct: 0.01, noisePct: 0.0015 },
  ],
  1200,
);

// ETH/USD: gentle rise, then a sharp late sell-off -> fast EMA crosses below slow.
const ETH_CANDLES = buildCandles(
  214013,
  3400,
  [
    { from: 0, driftPct: 0.0012, noisePct: 0.0012 },
    { from: 56, driftPct: -0.013, noisePct: 0.0015 },
  ],
  9000,
);

// SOL/USD: flat and choppy, no sustained trend -> EMAs stay tangled, HOLD.
const SOL_CANDLES = buildCandles(
  22695477,
  150,
  [{ from: 0, driftPct: 0.0, noisePct: 0.0015 }],
  45000,
);

export const FIXTURES: Record<string, Candle[]> = {
  "BTC/USD": BTC_CANDLES,
  "ETH/USD": ETH_CANDLES,
  "SOL/USD": SOL_CANDLES,
};

export function fixtureFor(symbol: string): Candle[] {
  const f = FIXTURES[symbol];
  if (!f) throw new Error(`unknown fixture symbol: ${symbol}`);
  // Deep copy so callers cannot mutate the shared fixture.
  return f.map((c) => ({ ...c }));
}
