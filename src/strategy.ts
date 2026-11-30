// VeilSignal — pure TS port of the Rust strategy logic in tee-contract/src/logic.rs.
// Same EMA/ATR/crossover rules, same validation errors. This module is pure:
// no I/O, no secrets, no config leakage — it only returns minimized results.
//
// EMA convention (must match the Rust side): seed with the SMA of the first
// `period` closes, then iterate with k = 2 / (period + 1).
// ATR(14): mean true range over the last 14 candles; the first TR in the
// window uses the close of the candle before the window.

export interface Candle {
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface StrategyConfig {
  strategy_id: string;
  version: string;
  fast_period: number;
  slow_period: number;
  vol_threshold_bps: number;
  min_confidence_bps: number;
  max_position_bps: number;
}

export type Signal = "BUY" | "SELL" | "HOLD";
export type ConfidenceBucket = "low" | "medium" | "high";
export type RiskClass = "low" | "medium" | "high_volatility";

export interface EvaluateInput {
  symbol: string;
  candles: Candle[];
  request_id?: string;
}

export interface EvaluateResult {
  signal: Signal;
  symbol: string;
  confidence_bucket: ConfidenceBucket;
  risk_class: RiskClass;
  vol_guard_triggered: boolean;
  strategy_id: string;
  version: string;
  execution_id: string;
  timestamp_ms: number;
  custom: { veil_op: "evaluate"; signal: Signal };
}

export const SUPPORTED_SYMBOLS = ["BTC/USD", "ETH/USD", "SOL/USD"] as const;
export type SupportedSymbol = (typeof SUPPORTED_SYMBOLS)[number];

export const ATR_PERIOD = 14;

/** Exact error strings the contract also uses — do not reword. */
export const ERR_NO_CONFIG = "no strategy configured";
export const ERR_INVALID_DATA = "invalid market data";
export const ERR_INSUFFICIENT_DATA = "insufficient data";

function isFiniteNumber(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/** Validate a strategy config. Throws `Error("invalid strategy config: ...")`. */
export function validateConfig(config: unknown): asserts config is StrategyConfig {
  const fail = (msg: string): never => {
    throw new Error(`invalid strategy config: ${msg}`);
  };
  if (!config || typeof config !== "object") fail("config must be an object");
  const c = config as Record<string, unknown>;
  if (typeof c.strategy_id !== "string" || c.strategy_id.length === 0 || c.strategy_id.length > 64) {
    fail("strategy_id must be a non-empty string of at most 64 chars");
  }
  if (typeof c.version !== "string" || !/^\d+\.\d+\.\d+$/.test(c.version)) {
    fail("version must be semver-like (x.y.z)");
  }
  for (const k of ["fast_period", "slow_period", "vol_threshold_bps", "min_confidence_bps", "max_position_bps"] as const) {
    if (!Number.isInteger(c[k])) fail(`${k} must be an integer`);
  }
  const fast = c.fast_period as number;
  const slow = c.slow_period as number;
  if (fast < 2 || fast >= slow || slow > 200) {
    fail("require 2 <= fast_period < slow_period <= 200");
  }
  const vol = c.vol_threshold_bps as number;
  if (vol < 100 || vol > 20000) fail("vol_threshold_bps must be in [100, 20000]");
  const minConf = c.min_confidence_bps as number;
  if (minConf < 0 || minConf > 10000) fail("min_confidence_bps must be in [0, 10000]");
  const maxPos = c.max_position_bps as number;
  if (maxPos <= 0 || maxPos > 10000) fail("max_position_bps must be in (0, 10000]");
}

/** Validate evaluate input against the config. Throws ERR_INVALID_DATA / ERR_INSUFFICIENT_DATA. */
export function validateEvaluateInput(input: unknown, config: StrategyConfig): asserts input is EvaluateInput {
  if (!input || typeof input !== "object") throw new Error(ERR_INVALID_DATA);
  const inp = input as Record<string, unknown>;
  if (typeof inp.symbol !== "string" || !(SUPPORTED_SYMBOLS as readonly string[]).includes(inp.symbol)) {
    throw new Error(ERR_INVALID_DATA);
  }
  if (inp.request_id !== undefined && typeof inp.request_id !== "string") {
    throw new Error(ERR_INVALID_DATA);
  }
  if (!Array.isArray(inp.candles)) throw new Error(ERR_INVALID_DATA);
  const candles = inp.candles as unknown[];
  if (candles.length < 30 || candles.length > 200 || candles.length < config.slow_period + 2) {
    throw new Error(ERR_INSUFFICIENT_DATA);
  }
  for (const raw of candles) {
    if (!raw || typeof raw !== "object") throw new Error(ERR_INVALID_DATA);
    const cd = raw as Record<string, unknown>;
    for (const k of ["o", "h", "l", "c", "v"] as const) {
      if (!isFiniteNumber(cd[k])) throw new Error(ERR_INVALID_DATA);
    }
    const o = cd.o as number;
    const h = cd.h as number;
    const l = cd.l as number;
    const c = cd.c as number;
    const v = cd.v as number;
    if (o <= 0 || h <= 0 || l <= 0 || c <= 0 || v < 0) throw new Error(ERR_INVALID_DATA);
    if (h < Math.max(o, c) || l > Math.min(o, c)) throw new Error(ERR_INVALID_DATA);
  }
}

function emaSeries(closes: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = new Array(closes.length);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += closes[i];
  let prev = seed / period;
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) {
      out[i] = prev; // not yet seeded; value unused by crossover (only last two matter)
    } else if (i === period - 1) {
      out[i] = prev;
    } else {
      prev = closes[i] * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

function atr14(candles: Candle[]): number {
  const n = candles.length;
  let sum = 0;
  for (let i = n - ATR_PERIOD; i < n; i++) {
    const prevClose = candles[i - 1].c;
    const cd = candles[i];
    const tr = Math.max(cd.h - cd.l, Math.abs(cd.h - prevClose), Math.abs(cd.l - prevClose));
    sum += tr;
  }
  return sum / ATR_PERIOD;
}

/** FNV-1a 64-bit, hex-padded to 16 chars. */
export function fnv1a64Hex(input: string): string {
  let hash = 14695981039346656037n;
  const prime = 1099511628211n;
  const mask = (1n << 64n) - 1n;
  const bytes = new TextEncoder().encode(input);
  for (const b of bytes) {
    hash ^= BigInt(b);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}

function lastCloseBitsHex(close: number): string {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setFloat64(0, close, false);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface EvaluateOptions {
  /** Hex key of the caller (hex(calling_user_did)) — feeds the execution id only. */
  callerKey: string;
  /** ms epoch; defaults to Date.now(). */
  timestampMs?: number;
}

/**
 * Evaluate the MA-crossover + ATR-volatility-guard strategy.
 * Returns ONLY the minimized result — never config values, thresholds, or exact scores.
 */
export function evaluateStrategy(
  config: StrategyConfig | null | undefined,
  input: EvaluateInput,
  opts: EvaluateOptions,
): EvaluateResult {
  if (!config) throw new Error(ERR_NO_CONFIG);
  validateConfig(config);
  validateEvaluateInput(input, config);

  const candles = input.candles;
  const closes = candles.map((c) => c.c);
  const fast = emaSeries(closes, config.fast_period);
  const slow = emaSeries(closes, config.slow_period);
  const n = candles.length;
  const lastClose = closes[n - 1];
  const atr = atr14(candles);
  const atrPctBps = (atr / lastClose) * 10000;

  const lastFast = fast[n - 1];
  const lastSlow = slow[n - 1];
  const prevFast = fast[n - 2];
  const prevSlow = slow[n - 2];
  const distanceBps = (Math.abs(lastFast - lastSlow) / lastSlow) * 10000;

  const confidence_bucket: ConfidenceBucket =
    distanceBps < 20 ? "low" : distanceBps < 100 ? "medium" : "high";

  const timestampMs = opts.timestampMs ?? Date.now();
  const executionId = fnv1a64Hex(
    `${opts.callerKey}:${input.symbol}:${lastCloseBitsHex(lastClose)}:${timestampMs}`,
  );

  const base = {
    symbol: input.symbol,
    strategy_id: config.strategy_id,
    version: config.version,
    execution_id: executionId,
    timestamp_ms: timestampMs,
    custom: { veil_op: "evaluate" as const, signal: "HOLD" as Signal },
  };

  if (atrPctBps > config.vol_threshold_bps) {
    return {
      ...base,
      signal: "HOLD",
      confidence_bucket,
      risk_class: "high_volatility",
      vol_guard_triggered: true,
      custom: { veil_op: "evaluate", signal: "HOLD" },
    };
  }

  let signal: Signal = "HOLD";
  if (prevFast <= prevSlow && lastFast > lastSlow) signal = "BUY";
  else if (prevFast >= prevSlow && lastFast < lastSlow) signal = "SELL";

  if (signal !== "HOLD" && distanceBps < config.min_confidence_bps) {
    signal = "HOLD";
  }

  const risk_class: RiskClass = atrPctBps < config.vol_threshold_bps / 2 ? "low" : "medium";

  return {
    ...base,
    signal,
    // A low-confidence HOLD still reports its bucket honestly (distance-based).
    confidence_bucket: signal === "HOLD" && distanceBps < config.min_confidence_bps ? "low" : confidence_bucket,
    risk_class,
    vol_guard_triggered: false,
    custom: { veil_op: "evaluate", signal },
  };
}
