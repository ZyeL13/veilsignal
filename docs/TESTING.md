# VeilSignal — Testing

What was run, the exact commands, and the exact results. All runs below
are **LOCAL** (this VM, 2026-11-30) unless a row says otherwise. Nothing in
this file is a T3N testnet result.

## Summary

| Suite | Command | Result (2026-11-30) |
|---|---|---|
| Rust contract tests | `cargo test` in `tee-contract/` | **14/14 passed** (3 unit + 11 integration, 0 failed) |
| TS backend tests | `node --test tests/*.test.ts` | **33/33 passed** (0 failed) |
| Two-identity PoC | `node scripts/prove-two-identity.mjs` | **11/11 steps passed, LOCAL mode** |
| Live server e2e | `node src/server.ts` + curl (port 5174) | **Passed** — status/strategies/config-status, ETH SELL, revoke → 403, grant, BTC BUY, SOL HOLD, audit, paper, leak grep 0 matches |
| WASM component verification | header bytes + wasmparser parse | **Component confirmed** — 198,935 bytes, sha256 `b631da8d…58fde`, no `http` import |
| Frontend build | `npm run build` in `frontend/` | **Clean** (reported by the frontend build; `frontend/dist` present) |

## 1. Rust contract tests — 14/14

```bash
cd tee-contract && cargo test
```

Re-run 2026-11-30 (Rust 1.100.1, `~/.cargo/bin`):

```
running 3 tests
test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
running 11 tests
test result: ok. 11 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
running 0 tests
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

- 3 unit tests in `src/logic.rs`: demo config validates, flat market
  HOLDs, execution_id deterministic hex.
- 11 integration tests in `tests/logic.rs`: BUY crossover, SELL crossover,
  HOLD no-cross, insufficient data (fewer than 30 candles, and fewer than
  `slow+2`), invalid OHLC (`h < o`), high-volatility HOLD, low-confidence
  crossover demoted to HOLD, unsupported symbol, config rejects
  `fast>=slow`, config rejects vol out of range, config rejects bad
  id/version.
- Test fixtures were verified numerically (EMA/ATR computed in Python)
  before being frozen: each crossover lands on the last two candles only,
  with the stated distance/volatility properties.
- Note: 3 `cargo::unused_dependencies` warnings on a native build are
  expected — `wit-bindgen`/`serde_json`/`hex` are used only by the
  `#[cfg(target_arch = "wasm32")]` guest module.

## 2. TypeScript backend tests — 33/33

```bash
node --test tests/*.test.ts
```

Re-run 2026-11-30 (Node v24.22.1):

```
ℹ tests 33
ℹ pass 33
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
```

Files: `tests/strategy.test.ts` (TS strategy logic mirroring Rust, same
fixtures → same signals), `tests/simulator.test.ts` (grant matrix: no grant
→ 403, wrong function → 403, revoked → 403, granted → success, config
never in result, delegated `store-config` refused),
`tests/paper.test.ts` (paper portfolio), `tests/api.test.ts` (API leak test
— responses contain no config values — and rate-limit test).

Note: the directory form `node --test tests/` fails on this Node build;
use the glob form `node --test tests/*.test.ts`.

## 3. Two-identity proof of concept — 11/11, LOCAL

```bash
node scripts/prove-two-identity.mjs
```

Re-run 2026-11-30; output written to `docs/PROOF.md` (mode: LOCAL).
Full step log is in `docs/PROOF.md`; summary:

1. Creator connects (local identity) — PASS
2. Creator registers contract `veil-strategy` v0.1.0 — PASS
   (`z:fa13bddfba6496a47e4dce537531a5da58a10401:veil-strategy`, id 1000)
3. Creator creates private `strategy-config` map (contract-only ACL) — PASS
4. Creator stores config through self-only `store-config` — PASS
   (values never printed)
5. Subscriber connects (separate identity) — PASS
6. Subscriber agent invokes `evaluate-strategy` WITHOUT a grant — PASS,
   rejected with 403 `function_not_delegated`
7. Creator grants `evaluate-strategy` to the subscriber agent (one
   function only) — PASS
8. Subscriber agent invokes WITH the grant — PASS, signal BUY (BTC/USD,
   confidence medium, risk low, vol guard false); result contains no
   config fields — PASS
9. Subscriber agent invokes `store-config` — PASS, refused with 403
   (self-only + not granted)
10. Creator revokes the grant; subscriber invokes again — PASS, 403
    `function_not_delegated`
11. Activity log — PASS, 4 success + 3 denied entries

Result: PASSED — all steps behaved as specified. **Mode: LOCAL SIMULATION —
not T3N evidence.** No T3N API keys were set
(`T3N_CREATOR_KEY` / `T3N_SUBSCRIBER_AGENT_KEY` absent), so the identical
steps ran against the LOCAL simulator (`src/simulator.ts`). The real path is
implemented in `src/t3/client.ts` and runs when keys + contract WASM are
present.

## 4. Live server end-to-end — passed (LOCAL)

Run 2026-11-30: `PORT=5174 node src/server.ts`, exercised with curl.
Observed responses (abridged; full raw output was captured in the run):

- `GET /api/status` → `{"mode":"local","sdkVersion":"5.44.1",
  "contractVersion":"0.1.0","contractId":"z:fa13bddfba6496a47e4dce537531a5da58a10401:veil-strategy",
  "creatorDid":"did:t3n:local-fa13bddfba6496a47e4dce537531a5da58a10401",
  "modeNote":"LOCAL SIMULATION — not T3N evidence. …"}`
- `GET /api/strategies` → one strategy card (`veil-ma-crossover`, assets
  BTC/USD, ETH/USD, SOL/USD, risk medium, version 0.1.0),
  `subscriberAccess: "granted"` (the demo state starts with the grant).
- `GET /api/config-status` → `{"configured":true,"version":"0.1.0"}` —
  no config values.
- `POST /api/execute {"symbol":"ETH/USD"}` → 200, signal **SELL**,
  confidence medium, risk low; paper action HOLD (no position to close),
  cash 10000.
- `POST /api/revoke {"functionName":"evaluate-strategy"}` →
  `{"revoked":true, ...}`.
- `POST /api/execute {"symbol":"ETH/USD"}` after revoke → **403**
  `{"error":"function_not_delegated","mode":"local"}`.
- `POST /api/grant {"functionName":"evaluate-strategy"}` →
  `{"granted":true, ...}`.
- `POST /api/execute {"symbol":"BTC/USD"}` after grant → 200, signal
  **BUY**, confidence medium, risk low; paper action BUY, qty
  0.01137811103025162 @ 87888.05, cash 9000 (10% of cash), equity 10000.
- `POST /api/execute {"symbol":"SOL/USD"}` → 200, signal **HOLD**,
  confidence medium, risk low; paper action HOLD.
- `GET /api/audit` → entries with seq, actor, on_behalf_of, contract,
  function, outcome (`success`/`denied`), `mode: "local"`.
- `GET /api/paper` → `{"simulated":true,"cash":9000,"positions":{"BTC/USD":
  {...}},"trades":[{...BUY...}],"equity":10000,"drawdown_bps":0}`.
- `GET /` (landing page) → 200, 653 bytes (serves `frontend/dist`).
- **Leak check:** grepping the execute response for config field names and
  demo values (`fast_period|slow_period|vol_threshold|min_confidence|
  max_position` and the demo numbers) returned **0 matches**.

The server was stopped after the run. The frontend UI itself was built and
compiled cleanly but has **not yet been verified end-to-end against the
live backend** (click-through in a browser).

## 5. WASM component verification

Artifact: `tee-contract/target/wasm32-wasip2/release/veil_strategy.wasm`

- Size: **198,935 bytes**
- SHA-256: `b631da8d90c6eb2526f581945a13a1054a8abed79dc96119b6ec504cfbe58fde`
  (re-verified 2026-11-30 with `sha256sum`)
- Component check, two independent ways:
  1. Header bytes (re-verified 2026-11-30 with `od`): `00 61 73 6d 0d 00
     01 00` — the WASM **component** magic (a bare module would be
     `00 61 73 6d 01 00 00 00`).
  2. Full parse with `wasmparser 0.243.0` (small offline validator in
     `~/workspace/.validate-wasm`, built by the contract builder since
     `cargo install wasm-tools` could not complete in this VM — see note
     below): `magic: wasm, kind: component`, `COMPONENT VALID`.
- Exports confirmed by that parse (kebab-case, matching the WIT world):
  `get-public-metadata`, `store-config`, `evaluate-strategy`,
  `get-execution-summary`, `validate-subscription`, `forget-config`, plus
  `z:veil-strategy/contracts@0.1.0`.
- Imports confirmed: exactly `host:tenant/tenant-context@2.0.0`,
  `host:interfaces/logging@2.4.0`, `host:interfaces/kv-store@2.4.0`
  (plus the standard `wasi:*@0.2.12` surface every wasip2 component
  carries — **no `http` import anywhere**).
- Plain `cargo build --release --target wasm32-wasip2` (NOT
  `cargo component build`) emits the component — no fallback was needed.

Note on `wasm-tools`: `cargo install wasm-tools` did not complete in this
VM — first attempt (`--locked`, v1.263.0) failed compiling the `wast`
crate; the retry failed with "No space left on device" because `/tmp` is a
512M tmpfs; the third attempt (build dir redirected to the workspace disk)
was killed by a VM/service restart mid-compile. Validation above uses
`wasmparser` (the same parser `wasm-tools` is built on), so the component
verdict does not depend on it. On a machine with `wasm-tools` installed,
`wasm-tools component wit target/wasm32-wasip2/release/veil_strategy.wasm`
should show the same six exports.

## 6. What has NOT been tested

- **Nothing against live T3N.** `src/t3/client.ts` is implemented and its
  signatures verified against the installed `.d.ts`, but no function in it
  has been executed against testnet. The live proof is blocked on (a) raw
  keys in a terminal for SIWE signing and (b) a real subscriber agent API
  key — see `DEPLOYMENT.md`.
- **Frontend click-through.** The UI builds cleanly and the API it calls
  was exercised directly, but no browser end-to-end pass has been run.
- **The org-delegation open question** (whether a delegated `invoke()` to a
  third-party tenant's contract also needs an org-delegation edge) can only
  be answered by the live two-identity proof.
- **Per-call metering / credit amounts.** The claim-page credit amount is
  unpublished; the live proof will record actual consumption.
