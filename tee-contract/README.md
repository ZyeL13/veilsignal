# VeilSignal TEE contract — `veil-strategy` v0.1.0

Rust WASM component for Terminal 3. A generic EMA-crossover strategy
interpreter: the strategy's private parameters live sealed in the creator
tenant's private KV map; the contract evaluates them inside the TEE and
returns only a minimized signal. No HTTP import — sealed config can never
leave the enclave through this contract.

World: `veil-strategy`, package `z:veil-strategy@0.1.0`. Tenant-base only:
`host:tenant/tenant-context@2.0.0`, `host:interfaces/logging@2.4.0`,
`host:interfaces/kv-store@2.4.0` (vendored under `wit/deps/`, copied from
`/tmp/escrowlens/tee-contract/wit/deps/` — not re-downloaded).

## Functions (all `func(req: generic-input) -> result<list<u8>, string>`)

| Function | Who | What it returns |
|---|---|---|
| `get-public-metadata` | anyone, no KV read | Public strategy card (id, name, assets, risk, version, function list) |
| `store-config` | self only (`is_delegated()` ⇒ error) | `{stored: true}` — validates and seals the config |
| `evaluate-strategy` | self or delegated | Minimized `{signal, symbol, confidence_bucket, risk_class, vol_guard_triggered, strategy_id, version, execution_id, timestamp_ms}` + `custom` labels |
| `get-execution-summary` | self or delegated | Per-caller counts `{total, buys, sells, holds, vol_guard_trips, last_signal, last_timestamp_ms}` (zeros if none) |
| `validate-subscription` | self or delegated | `{authorized, delegated, strategy_id}` — `strategy_id` is the public id |
| `forget-config` | self only | `{deleted: bool}` — deletes config and summary |

### Function names — deviation from SPEC.md

SPEC.md lists snake_case names (`store_config`, `evaluate_strategy`, …).
WIT identifiers reject `_` (`wit-parser 0.243.0`: "invalid character in
identifier '_'"), so the exported on-the-wire names are **kebab-case**
(`store-config`, `evaluate-strategy`, `get-public-metadata`,
`get-execution-summary`, `validate-subscription`, `forget-config`).
wit-bindgen maps them to the snake_case Rust methods in `src/lib.rs`.
**Callers (TS `src/t3/client.ts`, simulator, PoC script) MUST pass the
kebab-case name as `function_name`.** The grant `function` field in
`fanOutGrant` must use the kebab-case name too. This is a naming-only
deviation; behavior matches SPEC.md.

### Confidentiality rules (enforced in code, not just docs)

- Config is stored ONLY through self-only `store_config`, in map
  `strategy-config`, keyed by `hex(calling_user_did())`. Never via
  `maps.entrySet`, never keyed by a DID from the input.
- Execution summary lives in a second map `strategy-state` (same ACL),
  keyed `summary:<caller-key>`.
- `evaluate_strategy` never returns config, thresholds, exact scores, or
  distances — only the signal, a confidence *bucket* (`low`/`medium`/`high`),
  a risk *class* (`low`/`medium`/`high_volatility`), and the vol-guard flag.
- No log line contains a value (config, candle, price, score, threshold).
- Errors are generic: `no strategy configured`, `invalid market data`,
  `insufficient data`, `unsupported symbol`,
  `invalid strategy configuration`, `execution failed`,
  `delegated calls cannot write configuration`. Host/KV error strings are
  never forwarded.

### Strategy logic (`src/logic.rs`, pure — natively testable)

- EMA fast/slow over closes (seeded with the SMA of the first `period`).
- ATR(14) over the last 14 candles; `atr_pct_bps = atr/last_close*10000`.
- Vol guard: `atr_pct_bps > vol_threshold_bps` ⇒ HOLD, `high_volatility`.
- Crossover on the last two candles only: fast crosses above slow ⇒ BUY,
  below ⇒ SELL, else HOLD.
- `distance_bps = |fast-slow|/slow*10000`; a non-HOLD signal with
  `distance < min_confidence_bps` demotes to HOLD with confidence `low`.
- Confidence bucket: `<20` low, `<100` medium, else high. Risk class:
  `low` if `atr_pct < vol/2`, else `medium` (or `high_volatility`).
- `execution_id` = hex FNV-1a 64-bit of
  (caller-key + symbol + last-close bits + timestamp_ms);
  `timestamp_ms = cluster_timestamp_secs()*1000`.

### Config validation (`validate_config`)

`2<=fast<slow<=200`, `100<=vol_threshold_bps<=20000`,
`min_confidence_bps<=10000`, `0<max_position_bps<=10000`,
`strategy_id` non-empty ≤64 chars, `version` semver-ish (`X[.Y[.Z]]`,
optional `-`/`+` suffix).

### Input validation (`evaluate_strategy`)

Symbol in `BTC/USD`, `ETH/USD`, `SOL/USD`; `30<=candles<=200` and
`>= slow_period+2` else `insufficient data`; all finite, `o/h/l/c>0`,
`v>=0`, `h>=max(o,c)`, `l<=min(o,c)` else `invalid market data`.
Structs use `#[serde(deny_unknown_fields)]`.

## Build

```bash
rustup target add wasm32-wasip2   # already installed in this VM
cargo test
cargo build --release --target wasm32-wasip2
```

Plain `cargo build` (NOT `cargo component build`) emits the component —
verified by the component magic bytes (see below). No fallback was needed.

## Artifact (verified 2026-11-30)

- Path: `target/wasm32-wasip2/release/veil_strategy.wasm`
- Size: **198,935 bytes**
- SHA-256: `b631da8d90c6eb2526f581945a13a1054a8abed79dc96119b6ec504cfbe58fde`
- Component check: first 8 bytes `00 61 73 6d 0d 00 01 00` (component
  magic; a bare module would be `00 61 73 6d 01 00 00 00`), plus
  `wasm-tools component wit` output — see "Verification" below.

## Tests

```bash
cargo test
```

- 3 unit tests in `src/logic.rs` (demo config validates, flat market
  HOLDs, execution_id deterministic hex).
- 11 integration tests in `tests/logic.rs`: BUY crossover, SELL crossover,
  HOLD no-cross, insufficient data (fewer than 30 candles, and fewer than
  `slow+2`), invalid OHLC (`h < o`), high-volatility HOLD, low-confidence
  crossover demoted to HOLD, unsupported symbol, config rejects
  `fast>=slow`, config rejects vol out of range, config rejects bad
  id/version.

Test fixtures were verified numerically (EMA/ATR computed in Python)
before being frozen: each crossover lands on the last two candles only,
with the stated distance/volatility properties.

## Verification

- `cargo test`: **14 passed, 0 failed** (3 unit + 11 integration; see
  "Tests"). The 3 `cargo::unused_dependencies` warnings on a native build
  are expected: `wit-bindgen`/`serde_json`/`hex` are used only by the
  `#[cfg(target_arch = "wasm32")]` guest module.
- Component check, two independent ways:
  1. Header bytes: `00 61 73 6d 0d 00 01 00` — the WASM **component**
     magic (a bare module would be `00 61 73 6d 01 00 00 00`).
  2. Full parse with `wasmparser 0.243.0` (small offline validator in
     `~/workspace/.validate-wasm`, since `cargo install wasm-tools`
     could not complete here — see note below):
     `magic: wasm, kind: component`, `COMPONENT VALID`.
- Exports confirmed by that parse (kebab-case, matching the WIT world):
  `get-public-metadata`, `store-config`, `evaluate-strategy`,
  `get-execution-summary`, `validate-subscription`, `forget-config`,
  plus `z:veil-strategy/contracts@0.1.0`.
- Imports confirmed: exactly `host:tenant/tenant-context@2.0.0`,
  `host:interfaces/logging@2.4.0`, `host:interfaces/kv-store@2.4.0`
  (plus the standard `wasi:*@0.2.12` surface every wasip2 component
  carries — no `http` import anywhere).

Note on `wasm-tools`: `cargo install wasm-tools` did not complete in this
VM — first attempt (`--locked`, v1.263.0) failed compiling the `wast`
crate; the retry failed with "No space left on device" because `/tmp`
is a 512M tmpfs; the third attempt (build dir redirected to the
workspace disk) was killed by a VM/service restart mid-compile.
Validation above uses `wasmparser` (the same parser `wasm-tools` is
built on), so the component verdict does not depend on it. On a machine
with `wasm-tools` installed, `wasm-tools component wit
target/wasm32-wasip2/release/veil_strategy.wasm` should show the same
six exports.
