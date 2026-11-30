// Strategy tests — mirror the Rust tests in tee-contract (same fixtures -> same signals).
import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateStrategy,
  validateConfig,
  fnv1a64Hex,
  type StrategyConfig,
  type Candle,
} from "../src/strategy.ts";
import { DEMO_CONFIG, FIXTURES, fixtureFor } from "../src/fixtures.ts";

const CONFIG: StrategyConfig = { ...DEMO_CONFIG };
const CALLER = { callerKey: "abcd", timestampMs: 1_700_000_000_000 };

function evalFixture(symbol: string, config: StrategyConfig = CONFIG) {
  return evaluateStrategy(config, { symbol, candles: fixtureFor(symbol) }, CALLER);
}

test("fixtures: BTC -> BUY, ETH -> SELL, SOL -> HOLD (60 candles each)", () => {
  for (const [sym, candles] of Object.entries(FIXTURES)) assert.equal(candles.length, 60, sym);
  assert.equal(evalFixture("BTC/USD").signal, "BUY");
  assert.equal(evalFixture("ETH/USD").signal, "SELL");
  assert.equal(evalFixture("SOL/USD").signal, "HOLD");
});

test("fixtures: no vol guard trips, minimized result shape only", () => {
  for (const sym of ["BTC/USD", "ETH/USD", "SOL/USD"]) {
    const r = evalFixture(sym);
    assert.equal(r.vol_guard_triggered, false);
    assert.equal(r.strategy_id, "veil-ma-crossover");
    assert.equal(r.version, "0.1.0");
    assert.equal(r.symbol, sym);
    assert.equal(r.custom.veil_op, "evaluate");
    assert.equal(r.custom.signal, r.signal);
    assert.match(r.execution_id, /^[0-9a-f]{16}$/);
    // No config values leak through the result.
    const s = JSON.stringify(r);
    for (const k of ["fast_period", "slow_period", "vol_threshold_bps", "min_confidence_bps", "max_position_bps"]) {
      assert.ok(!s.includes(k), `${sym} leaked ${k}`);
    }
  }
});

test("high volatility -> HOLD with high_volatility risk class", () => {
  // Flat closes but very wide ranges: ATR ~10% >> 250bps threshold.
  const candles: Candle[] = [];
  let prev = 100;
  for (let i = 0; i < 60; i++) {
    const c = prev;
    candles.push({ o: prev, h: prev * 1.05, l: prev * 0.95, c, v: 100 });
    prev = c;
  }
  const r = evaluateStrategy(CONFIG, { symbol: "BTC/USD", candles }, CALLER);
  assert.equal(r.signal, "HOLD");
  assert.equal(r.risk_class, "high_volatility");
  assert.equal(r.vol_guard_triggered, true);
});

test("low-confidence crossover -> HOLD", () => {
  // Same BUY fixture, but a huge min-confidence requirement downgrades it.
  const strict: StrategyConfig = { ...CONFIG, min_confidence_bps: 5000 };
  const r = evalFixture("BTC/USD", strict);
  assert.equal(r.signal, "HOLD");
  assert.equal(r.confidence_bucket, "low");
});

test("insufficient data: too few candles", () => {
  const candles = fixtureFor("BTC/USD").slice(0, 20);
  assert.throws(
    () => evaluateStrategy(CONFIG, { symbol: "BTC/USD", candles }, CALLER),
    /insufficient data/,
  );
  const belowSlow = fixtureFor("BTC/USD").slice(0, 22); // < slow(21)+2
  assert.throws(
    () => evaluateStrategy(CONFIG, { symbol: "BTC/USD", candles: belowSlow }, CALLER),
    /insufficient data/,
  );
});

test("invalid market data: bad symbol, bad OHLC, non-finite", () => {
  const good = fixtureFor("BTC/USD");
  assert.throws(
    () => evaluateStrategy(CONFIG, { symbol: "DOGE/USD", candles: good }, CALLER),
    /invalid market data/,
  );
  const badH = good.map((c) => ({ ...c }));
  badH[10] = { ...badH[10], h: badH[10].o - 1 }; // h < o
  assert.throws(
    () => evaluateStrategy(CONFIG, { symbol: "BTC/USD", candles: badH }, CALLER),
    /invalid market data/,
  );
  const badV = good.map((c) => ({ ...c }));
  badV[5] = { ...badV[5], v: -1 };
  assert.throws(
    () => evaluateStrategy(CONFIG, { symbol: "BTC/USD", candles: badV }, CALLER),
    /invalid market data/,
  );
  const nan = good.map((c) => ({ ...c }));
  nan[5] = { ...nan[5], c: Number.NaN };
  assert.throws(
    () => evaluateStrategy(CONFIG, { symbol: "BTC/USD", candles: nan }, CALLER),
    /invalid market data/,
  );
});

test("no config -> 'no strategy configured'", () => {
  assert.throws(
    () => evaluateStrategy(null, { symbol: "BTC/USD", candles: fixtureFor("BTC/USD") }, CALLER),
    /no strategy configured/,
  );
});

test("config validation rejects fast>=slow, vol out of range, bad version", () => {
  assert.throws(() => validateConfig({ ...CONFIG, fast_period: 21, slow_period: 21 }), /fast_period/);
  assert.throws(() => validateConfig({ ...CONFIG, fast_period: 1 }), /fast_period/);
  assert.throws(() => validateConfig({ ...CONFIG, slow_period: 201 }), /fast_period/);
  assert.throws(() => validateConfig({ ...CONFIG, vol_threshold_bps: 99 }), /vol_threshold_bps/);
  assert.throws(() => validateConfig({ ...CONFIG, vol_threshold_bps: 20001 }), /vol_threshold_bps/);
  assert.throws(() => validateConfig({ ...CONFIG, min_confidence_bps: 10001 }), /min_confidence_bps/);
  assert.throws(() => validateConfig({ ...CONFIG, max_position_bps: 0 }), /max_position_bps/);
  assert.throws(() => validateConfig({ ...CONFIG, strategy_id: "" }), /strategy_id/);
  assert.throws(() => validateConfig({ ...CONFIG, version: "1.0" }), /version/);
  validateConfig(CONFIG); // valid passes
});

test("execution_id is deterministic for same inputs, changes with timestamp", () => {
  const a = evalFixture("BTC/USD");
  const b = evalFixture("BTC/USD");
  assert.equal(a.execution_id, b.execution_id);
  const c = evaluateStrategy(CONFIG, { symbol: "BTC/USD", candles: fixtureFor("BTC/USD") }, { callerKey: "abcd", timestampMs: 1_700_000_000_001 });
  assert.notEqual(a.execution_id, c.execution_id);
  assert.equal(fnv1a64Hex(""), "cbf29ce484222325"); // FNV-1a 64 offset basis
});
