//! Native tests for the strategy logic (run with `cargo test`).
//! These mirror the TS strategy tests — the same cases, the same
//! expectations. Fixture series were verified numerically (EMA/ATR in
//! Python) before being frozen here: each crossover lands on the last
//! two candles with the stated distance/volatility properties.
//!
//! Demo config (same as SPEC.md): fast 9, slow 21, vol guard 250 bps,
//! min confidence 15 bps, max position 1000 bps.

use veil_strategy::logic::{
    evaluate, validate_config, Candle, EvalError, EvaluateInput, Signal, StrategyConfig,
};

fn demo_config() -> StrategyConfig {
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

/// 58 candles declining 0.1/day from 100, then +2.0, +4.0.
/// Fast EMA crosses above slow EMA on the last candle only
/// (distance ~25 bps, ATR ~61 bps — clear of both guards).
fn buy_closes() -> Vec<f64> {
    let mut v: Vec<f64> = (0..58).map(|i| 100.0 - 0.1 * i as f64).collect();
    v.push(96.3);
    v.push(100.3);
    v
}

/// Mirror image: 58 candles rising 0.1/day from 100, then -2.0, -4.0.
/// Fast EMA crosses below slow EMA on the last candle only
/// (distance ~23 bps, ATR ~62 bps).
fn sell_closes() -> Vec<f64> {
    let mut v: Vec<f64> = (0..58).map(|i| 100.0 + 0.1 * i as f64).collect();
    v.push(103.7);
    v.push(99.7);
    v
}

/// 58 candles declining 0.01/day, then +0.3, +0.5: the fast EMA does
/// cross above the slow EMA on the last candle, but the distance is
/// ~5 bps — below the 15 bps confidence floor, so it must demote to HOLD.
fn low_confidence_closes() -> Vec<f64> {
    let mut v: Vec<f64> = (0..58).map(|i| 100.0 - 0.01 * i as f64).collect();
    v.push(99.73);
    v.push(100.23);
    v
}

/// 46 flat candles, then 14 candles alternating 95 / 105: ATR ~928 bps,
/// far above the 250 bps guard — must HOLD with high_volatility.
fn high_vol_closes() -> Vec<f64> {
    let mut v: Vec<f64> = vec![100.0; 46];
    for i in 0..14 {
        v.push(if i % 2 == 0 { 95.0 } else { 105.0 });
    }
    v
}

#[test]
fn buy_crossover() {
    let ev = evaluate(&demo_config(), &input("BTC/USD", &buy_closes())).unwrap();
    assert_eq!(ev.signal, Signal::Buy);
    assert_eq!(ev.confidence_bucket, "medium");
    assert_eq!(ev.risk_class, "low");
    assert!(!ev.vol_guard_triggered);
    assert!(ev.distance_bps >= 15, "distance {} < 15", ev.distance_bps);
}

#[test]
fn sell_crossover() {
    let ev = evaluate(&demo_config(), &input("ETH/USD", &sell_closes())).unwrap();
    assert_eq!(ev.signal, Signal::Sell);
    assert_eq!(ev.confidence_bucket, "medium");
    assert_eq!(ev.risk_class, "low");
    assert!(!ev.vol_guard_triggered);
}

#[test]
fn hold_no_cross() {
    let ev = evaluate(&demo_config(), &input("SOL/USD", &[100.0; 60])).unwrap();
    assert_eq!(ev.signal, Signal::Hold);
    assert_eq!(ev.confidence_bucket, "low");
    assert_eq!(ev.risk_class, "low");
    assert!(!ev.vol_guard_triggered);
}

#[test]
fn insufficient_data() {
    // Fewer than the 30-candle minimum.
    let err = evaluate(&demo_config(), &input("BTC/USD", &[100.0; 25])).unwrap_err();
    assert_eq!(err, EvalError::InsufficientData);
    assert_eq!(err.message(), "insufficient data");
    // Enough candles for the minimum, but fewer than slow_period + 2.
    let mut cfg = demo_config();
    cfg.slow_period = 40;
    let err = evaluate(&cfg, &input("BTC/USD", &[100.0; 35])).unwrap_err();
    assert_eq!(err, EvalError::InsufficientData);
}

#[test]
fn invalid_ohlc_high_below_open() {
    let mut candles: Vec<Candle> = (0..60).map(|_| candle(100.0)).collect();
    // One candle whose high is below its open — impossible market data.
    candles[30] = Candle {
        o: 100.0,
        h: 99.0,
        l: 99.0,
        c: 100.0,
        v: 10.0,
    };
    let req = EvaluateInput {
        symbol: "BTC/USD".to_string(),
        candles,
        request_id: None,
    };
    let err = evaluate(&demo_config(), &req).unwrap_err();
    assert_eq!(err, EvalError::InvalidMarketData);
    assert_eq!(err.message(), "invalid market data");
}

#[test]
fn high_volatility_holds() {
    let ev = evaluate(&demo_config(), &input("BTC/USD", &high_vol_closes())).unwrap();
    assert_eq!(ev.signal, Signal::Hold);
    assert_eq!(ev.risk_class, "high_volatility");
    assert!(ev.vol_guard_triggered);
    assert!(ev.atr_pct_bps > 250, "atr {} <= 250", ev.atr_pct_bps);
}

#[test]
fn low_confidence_crossover_holds() {
    let ev = evaluate(&demo_config(), &input("BTC/USD", &low_confidence_closes())).unwrap();
    assert_eq!(ev.signal, Signal::Hold);
    assert_eq!(ev.confidence_bucket, "low");
    assert!(!ev.vol_guard_triggered);
    assert!(ev.distance_bps < 15, "distance {} >= 15", ev.distance_bps);
}

#[test]
fn unsupported_symbol_rejected() {
    let err = evaluate(&demo_config(), &input("DOGE/USD", &[100.0; 60])).unwrap_err();
    assert_eq!(err, EvalError::UnsupportedSymbol);
    assert_eq!(err.message(), "unsupported symbol");
}

#[test]
fn config_rejects_fast_gte_slow() {
    let mut cfg = demo_config();
    cfg.fast_period = 21;
    assert!(matches!(
        validate_config(&cfg),
        Err(EvalError::InvalidConfig(_))
    ));
    cfg.fast_period = 30;
    assert!(matches!(
        validate_config(&cfg),
        Err(EvalError::InvalidConfig(_))
    ));
}

#[test]
fn config_rejects_vol_out_of_range() {
    let mut cfg = demo_config();
    cfg.vol_threshold_bps = 50; // below the 100 bps floor
    assert!(matches!(
        validate_config(&cfg),
        Err(EvalError::InvalidConfig(_))
    ));
    cfg.vol_threshold_bps = 25_000; // above the 20,000 bps ceiling
    assert!(matches!(
        validate_config(&cfg),
        Err(EvalError::InvalidConfig(_))
    ));
}

#[test]
fn config_rejects_bad_id_and_version() {
    let mut cfg = demo_config();
    cfg.strategy_id = String::new();
    assert!(matches!(
        validate_config(&cfg),
        Err(EvalError::InvalidConfig(_))
    ));
    let mut cfg = demo_config();
    cfg.version = "not-a-version".to_string();
    assert!(matches!(
        validate_config(&cfg),
        Err(EvalError::InvalidConfig(_))
    ));
}
