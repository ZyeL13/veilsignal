//! Pure strategy logic for the VeilSignal TEE contract.
//!
//! No host calls in this file: it is unit-testable natively with
//! `cargo test` and mirrors `src/strategy.ts` exactly (same EMA/ATR math,
//! same buckets, same validation errors). If you change a rule here,
//! change it in `src/strategy.ts` too.
//!
//! Confidentiality: this module never returns a config value, a threshold,
//! or an exact internal score. Callers get a signal, a confidence *bucket*
//! and a risk *class* only.

use serde::{Deserialize, Serialize};

/// A creator's private strategy configuration. Sealed in the tenant map;
/// never returned to any caller.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StrategyConfig {
    pub strategy_id: String,
    pub version: String,
    pub fast_period: u32,
    pub slow_period: u32,
    /// Volatility guard threshold, in basis points of ATR / last close.
    pub vol_threshold_bps: u64,
    /// Minimum |fast EMA - slow EMA| distance, in bps, for a crossover
    /// to count as a real signal.
    pub min_confidence_bps: u64,
    /// Maximum position size, in basis points of cash (paper trading).
    pub max_position_bps: u64,
}

/// One OHLCV candle. Field names are snake_case to match the JSON input
/// (`deny_unknown_fields` on the enclosing input struct).
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Candle {
    pub o: f64,
    pub h: f64,
    pub l: f64,
    pub c: f64,
    pub v: f64,
}

/// Input to `evaluate_strategy` (snake_case, deny_unknown_fields).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvaluateInput {
    pub symbol: String,
    pub candles: Vec<Candle>,
    #[serde(default)]
    pub request_id: Option<String>,
}

/// The only validation failures `evaluate_strategy` can report. Error
/// strings are deliberately generic — they never name a threshold value.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EvalError {
    /// Symbol not in the supported set.
    UnsupportedSymbol,
    /// Fewer candles than required (fewer than 30, or fewer than
    /// slow_period + 2).
    InsufficientData,
    /// A candle is malformed (non-finite, non-positive price, negative
    /// volume, high < max(open, close) or low > min(open, close)).
    InvalidMarketData,
    /// Config fails `validate_config` (message is a static rule name,
    /// never a value).
    InvalidConfig(&'static str),
}

impl EvalError {
    /// Generic error string returned to the caller. Never contains a
    /// config value, a threshold, or a computed number.
    pub fn message(&self) -> &'static str {
        match self {
            EvalError::UnsupportedSymbol => "unsupported symbol",
            EvalError::InsufficientData => "insufficient data",
            EvalError::InvalidMarketData => "invalid market data",
            EvalError::InvalidConfig(_) => "invalid strategy configuration",
        }
    }
}

pub const SUPPORTED_SYMBOLS: [&str; 3] = ["BTC/USD", "ETH/USD", "SOL/USD"];
pub const MIN_CANDLES: usize = 30;
pub const MAX_CANDLES: usize = 200;
pub const ATR_PERIOD: usize = 14;

/// Validate a strategy configuration. Returns the first violated rule as
/// a static string (rule name only — never a value).
pub fn validate_config(cfg: &StrategyConfig) -> Result<(), EvalError> {
    if cfg.strategy_id.is_empty() || cfg.strategy_id.len() > 64 {
        return Err(EvalError::InvalidConfig("strategy_id length"));
    }
    if !is_semver_ish(&cfg.version) {
        return Err(EvalError::InvalidConfig("version format"));
    }
    if !(2..=200).contains(&cfg.fast_period) {
        return Err(EvalError::InvalidConfig("fast_period range"));
    }
    if !(2..=200).contains(&cfg.slow_period) {
        return Err(EvalError::InvalidConfig("slow_period range"));
    }
    if cfg.fast_period >= cfg.slow_period {
        return Err(EvalError::InvalidConfig("fast_period < slow_period"));
    }
    if !(100..=20_000).contains(&cfg.vol_threshold_bps) {
        return Err(EvalError::InvalidConfig("vol_threshold_bps range"));
    }
    if cfg.min_confidence_bps > 10_000 {
        return Err(EvalError::InvalidConfig("min_confidence_bps range"));
    }
    if cfg.max_position_bps == 0 || cfg.max_position_bps > 10_000 {
        return Err(EvalError::InvalidConfig("max_position_bps range"));
    }
    Ok(())
}

/// "Semver-ish": `X`, `X.Y` or `X.Y.Z` of digits, optionally with a
/// `-suffix` / `+suffix` of `[0-9A-Za-z.-]`. No leading/trailing dots,
/// no empty segments.
fn is_semver_ish(v: &str) -> bool {
    if v.is_empty() || v.len() > 32 {
        return false;
    }
    let core = v.split(['-', '+']).next().unwrap_or("");
    if core.is_empty() {
        return false;
    }
    let parts: Vec<&str> = core.split('.').collect();
    if parts.is_empty() || parts.len() > 3 {
        return false;
    }
    if !parts
        .iter()
        .all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
    {
        return false;
    }
    v.chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '+')
}

fn validate_candles(input: &EvaluateInput, slow_period: u32) -> Result<(), EvalError> {
    if !SUPPORTED_SYMBOLS.contains(&input.symbol.as_str()) {
        return Err(EvalError::UnsupportedSymbol);
    }
    let n = input.candles.len();
    if n < MIN_CANDLES || n > MAX_CANDLES || n < (slow_period as usize) + 2 {
        return Err(EvalError::InsufficientData);
    }
    for c in &input.candles {
        if !(c.o.is_finite()
            && c.h.is_finite()
            && c.l.is_finite()
            && c.c.is_finite()
            && c.v.is_finite())
        {
            return Err(EvalError::InvalidMarketData);
        }
        if c.o <= 0.0 || c.h <= 0.0 || c.l <= 0.0 || c.c <= 0.0 || c.v < 0.0 {
            return Err(EvalError::InvalidMarketData);
        }
        if c.h < c.o.max(c.c) || c.l > c.o.min(c.c) {
            return Err(EvalError::InvalidMarketData);
        }
    }
    Ok(())
}

/// EMA series over closes, seeded with the SMA of the first `period`
/// closes. Entry `i` is `None` before the seed is available.
fn ema_series(closes: &[f64], period: u32) -> Vec<Option<f64>> {
    let p = period as usize;
    let k = 2.0 / (period as f64 + 1.0);
    let mut out: Vec<Option<f64>> = vec![None; closes.len()];
    if closes.len() < p {
        return out;
    }
    let seed = closes[..p].iter().sum::<f64>() / p as f64;
    out[p - 1] = Some(seed);
    let mut prev = seed;
    for (i, &c) in closes.iter().enumerate().skip(p) {
        prev = c * k + prev * (1.0 - k);
        out[i] = Some(prev);
    }
    out
}

/// ATR(14): mean of the true ranges of the last 14 candles. True range
/// uses the previous candle's close.
fn atr(candles: &[Candle]) -> f64 {
    let mut trs: Vec<f64> = Vec::with_capacity(ATR_PERIOD);
    for w in candles.windows(2) {
        let prev_close = w[0].c;
        let cur = w[1];
        trs.push(
            (cur.h - cur.l)
                .max((cur.h - prev_close).abs())
                .max((cur.l - prev_close).abs()),
        );
    }
    let tail = &trs[trs.len().saturating_sub(ATR_PERIOD)..];
    tail.iter().sum::<f64>() / tail.len() as f64
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Signal {
    #[serde(rename = "BUY")]
    Buy,
    #[serde(rename = "SELL")]
    Sell,
    #[serde(rename = "HOLD")]
    Hold,
}

impl Signal {
    pub fn as_str(&self) -> &'static str {
        match self {
            Signal::Buy => "BUY",
            Signal::Sell => "SELL",
            Signal::Hold => "HOLD",
        }
    }
}

/// Full internal evaluation. `distance_bps` and `atr_pct_bps` are internal
/// only — `lib.rs` never returns them, only the derived buckets.
#[derive(Debug, Clone)]
pub struct Evaluation {
    pub signal: Signal,
    pub confidence_bucket: &'static str,
    pub risk_class: &'static str,
    pub vol_guard_triggered: bool,
    pub distance_bps: u64,
    pub atr_pct_bps: u64,
}

fn confidence_bucket(distance_bps: u64) -> &'static str {
    if distance_bps < 20 {
        "low"
    } else if distance_bps < 100 {
        "medium"
    } else {
        "high"
    }
}

/// Evaluate one market snapshot against a sealed config.
/// Pure: no I/O, no host calls.
pub fn evaluate(cfg: &StrategyConfig, input: &EvaluateInput) -> Result<Evaluation, EvalError> {
    validate_config(cfg)?;
    validate_candles(input, cfg.slow_period)?;

    let closes: Vec<f64> = input.candles.iter().map(|c| c.c).collect();
    let fast = ema_series(&closes, cfg.fast_period);
    let slow = ema_series(&closes, cfg.slow_period);
    let n = closes.len();
    let last_fast = fast[n - 1].expect("fast EMA seeded: len >= slow+2 > fast");
    let last_slow = slow[n - 1].expect("slow EMA seeded: len >= slow+2");
    let prev_fast = fast[n - 2].expect("fast EMA seeded");
    let prev_slow = slow[n - 2].expect("slow EMA seeded");

    let last_close = closes[n - 1];
    let atr_value = atr(&input.candles);
    let atr_pct_bps = ((atr_value / last_close) * 10_000.0).round() as u64;
    let distance_bps =
        (((last_fast - last_slow).abs() / last_slow) * 10_000.0).round() as u64;

    // Volatility guard first: never signal into a storm.
    if atr_pct_bps > cfg.vol_threshold_bps {
        return Ok(Evaluation {
            signal: Signal::Hold,
            confidence_bucket: confidence_bucket(distance_bps),
            risk_class: "high_volatility",
            vol_guard_triggered: true,
            distance_bps,
            atr_pct_bps,
        });
    }

    let risk_class: &'static str = if atr_pct_bps < cfg.vol_threshold_bps / 2 {
        "low"
    } else {
        "medium"
    };

    // Crossover on the last two candles only.
    let mut signal = Signal::Hold;
    if prev_fast <= prev_slow && last_fast > last_slow {
        signal = Signal::Buy;
    } else if prev_fast >= prev_slow && last_fast < last_slow {
        signal = Signal::Sell;
    }

    // A crossover that is too weak to clear the confidence floor is noise.
    let mut confidence = confidence_bucket(distance_bps);
    if signal != Signal::Hold && distance_bps < cfg.min_confidence_bps {
        signal = Signal::Hold;
        confidence = "low";
    }

    Ok(Evaluation {
        signal,
        confidence_bucket: confidence,
        risk_class,
        vol_guard_triggered: false,
        distance_bps,
        atr_pct_bps,
    })
}

/// FNV-1a 64-bit hex. Used for `execution_id`: binds the result to the
/// caller key, symbol, last close and timestamp without revealing any of
/// them. Deterministic for identical inputs.
pub fn execution_id(caller_key: &str, symbol: &str, last_close: f64, timestamp_ms: u64) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in caller_key
        .as_bytes()
        .iter()
        .chain(symbol.as_bytes().iter())
        .chain(last_close.to_bits().to_be_bytes().iter())
        .chain(timestamp_ms.to_be_bytes().iter())
    {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

/// Per-caller execution summary, stored in the `strategy-state` map.
/// Counts only — no prices, no config, no market data.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExecutionSummary {
    #[serde(default)]
    pub total: u64,
    #[serde(default)]
    pub buys: u64,
    #[serde(default)]
    pub sells: u64,
    #[serde(default)]
    pub holds: u64,
    #[serde(default)]
    pub vol_guard_trips: u64,
    #[serde(default)]
    pub last_signal: Option<String>,
    #[serde(default)]
    pub last_timestamp_ms: Option<u64>,
}

impl ExecutionSummary {
    pub fn record(&mut self, ev: &Evaluation, timestamp_ms: u64) {
        self.total += 1;
        match ev.signal {
            Signal::Buy => self.buys += 1,
            Signal::Sell => self.sells += 1,
            Signal::Hold => self.holds += 1,
        }
        if ev.vol_guard_triggered {
            self.vol_guard_trips += 1;
        }
        self.last_signal = Some(ev.signal.as_str().to_string());
        self.last_timestamp_ms = Some(timestamp_ms);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn demo_config() -> StrategyConfig {
        StrategyConfig {
            strategy_id: "veil-ma-crossover".to_string(),
            version: "0.1.0".to_string(),
            fast_period: 9,
            slow_period: 21,
            vol_threshold_bps: 250,
            min_confidence_bps: 15,
            max_position_bps: 1000,
        }
    }

    fn candle(c: f64) -> Candle {
        Candle {
            o: c,
            h: c + 0.1,
            l: c - 0.1,
            c,
            v: 10.0,
        }
    }

    fn input(symbol: &str, closes: &[f64]) -> EvaluateInput {
        EvaluateInput {
            symbol: symbol.to_string(),
            candles: closes.iter().map(|&c| candle(c)).collect(),
            request_id: None,
        }
    }

    #[test]
    fn demo_config_validates() {
        assert!(validate_config(&demo_config()).is_ok());
    }

    #[test]
    fn flat_market_holds_with_low_confidence() {
        let ev = evaluate(&demo_config(), &input("BTC/USD", &[100.0; 60])).unwrap();
        assert_eq!(ev.signal, Signal::Hold);
        assert_eq!(ev.confidence_bucket, "low");
        assert_eq!(ev.risk_class, "low");
        assert!(!ev.vol_guard_triggered);
    }

    #[test]
    fn execution_id_is_deterministic_and_hex() {
        let a = execution_id("abc123", "BTC/USD", 100.0, 1_700_000_000_000);
        let b = execution_id("abc123", "BTC/USD", 100.0, 1_700_000_000_000);
        assert_eq!(a, b);
        assert_eq!(a.len(), 16);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, execution_id("abc123", "ETH/USD", 100.0, 1_700_000_000_000));
    }
}
