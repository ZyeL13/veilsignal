# VeilSignal — Grant Submission Summary

**Project:** VeilSignal — a confidential strategy execution network on
Terminal 3.
**Grant:** Terminal 3 Build+Scale Agent Micro Grant.
**Date:** 2026-11-30.
**SDK:** `@terminal3/t3n-sdk@5.44.1`, testnet.

## What VeilSignal is

A strategy creator seals private strategy parameters (EMA periods,
volatility threshold, confidence floor, max position) inside a TEE contract
in their own Terminal 3 tenant. Subscribers never see the parameters:
their agent invokes the creator's contract on their behalf (real T3N
member delegation, one function, revocable, 90-day default expiry) and
receives only a minimized signal — BUY / SELL / HOLD, a confidence bucket,
a risk class, and a volatility-guard flag. The contract runs in the TDX
enclave, reads the sealed config from a contract-only private KV map, and
has no HTTP import, so the config cannot leave the enclave through the
contract. Paper trading only — no live orders, keys, or deposits.

## Status table (five levels, honest)

| Item | Status |
|---|---|
| Rust TEE contract `veil-strategy` v0.1.0 | **Implemented locally** — built, 14/14 tests, component verified (198,935 B, sha256 `b631da8d…58fde`) |
| TS backend (`src/`, simulator, paper, server) | **Implemented locally** — 33/33 tests; request handler extracted for reuse by the Vercel serverless entry (`createRequestHandler`, `node src/server.ts` behavior unchanged) |
| Frontend (Vite/React, 5 pages) | **Implemented locally** — production build clean; API-shape mismatches vs the server fixed in the client layer and validated against the live local server (strategies/audit/execute/grant/revoke normalization) |
| LOCAL two-identity PoC | **Verified locally** — 11/11 steps, `docs/PROOF.md` (LOCAL mode, superseded by the live proof below) |
| Live server e2e | **Verified locally** — status/strategies/config-status, ETH SELL, revoke → 403, grant, BTC BUY, SOL HOLD, audit, paper, 0 leak matches; serverless handler simulated with fake req/res (status 200 local, execute BUY) |
| Real T3N client (`src/t3/client.ts`) | **Implemented locally, exercised live via the standalone proof script** — register/maps/store/grant/invoke/revoke all ran against testnet with the client's verified SDK calls; `client.ts` itself was not executed as a module |
| Contract registered on T3N testnet | **Deployed** — `z:da8e2c09f12f528feddf677d92d499b8c9a1d0a4:veil-strategy`, id 1221, v0.1.0 |
| Live two-identity proof on testnet | **Verified on T3N testnet** — 2026-11-30 15:21–15:30 WIB, `docs/PROOF.md` (ungranted invoke 403, granted BTC/USD BUY, delegated `store-config` 403, revoke → 403) |
| Live org-delegation question resolved | **Resolved** — member grant alone sufficed; no org-delegation grant needed |
| Demo hosting (Vercel) | **Not deployed** — code ready (`vercel.json`, `api/index.ts`, esbuild bundle); deploy blocked on Vercel team-scope authorization, see `docs/DEPLOYMENT.md` |

Live T3N results are claimed only where observed on testnet
(`docs/PROOF.md`, request IDs for every step). The hosted demo itself is
LOCAL simulation, labelled as such in the UI; it is not T3N evidence.

## Repo layout

```
veilsignal/
├── SPEC.md                  # frozen build spec (contract, backend, frontend, demo config)
├── README.md                # overview + quickstart
├── .env.example             # empty placeholders only
├── package.json             # @terminal3/t3n-sdk@5.44.1, tsx; test/prove/start scripts
├── src/
│   ├── strategy.ts          # pure TS port of the Rust strategy logic
│   ├── fixtures.ts          # deterministic OHLCV fixtures (BTC BUY, ETH SELL, SOL HOLD)
│   ├── simulator.ts         # LocalT3 — LOCAL simulator, same grant/403 semantics
│   ├── paper.ts             # paper portfolio (SIMULATED)
│   ├── server.ts            # Node http server, port 5174, serves frontend/dist + JSON API
│   └── t3/
│       ├── client.ts        # REAL T3N client (implemented, untested live)
│       └── README.md        # per-function status + 10 verified .d.ts deviations
├── tee-contract/
│   ├── src/logic.rs         # pure strategy logic (natively testable)
│   ├── src/lib.rs           # WIT guest bindings (kebab-case exports)
│   ├── tests/logic.rs       # 11 integration tests
│   ├── wit/                 # vendored host interfaces (tenant 2.0.0, interfaces 2.4.0)
│   ├── README.md            # build, artifact, verification
│   └── target/wasm32-wasip2/release/veil_strategy.wasm   # 198,935 B
├── frontend/                # Vite + React + TS (5 pages, LOCAL/T3N mode badge)
├── api/
│   └── index.ts             # Vercel serverless entry for /api/* (reuses src/server.ts handler)
├── vercel.json              # frontend build + esbuild bundle + /api/* rewrite
├── scripts/
│   ├── prove-two-identity.mjs   # 11-step PoC, writes docs/PROOF.md (mode-labelled)
│   ├── live-proof-creator.mjs   # standalone Termux creator steps (register/maps/store/grant/revoke)
│   └── build-api.mjs            # esbuild-bundles src/server.ts → api/server.bundle.mjs (gitignored)
├── tests/                   # 33 TS tests (strategy, simulator, paper, API)
└── docs/
    ├── RECON_NOTES.md               # full verbatim recon (14 sections)
    ├── TECHNICAL_RECONNAISSANCE.md  # condensed recon
    ├── ARCHITECTURE.md
    ├── THREAT_MODEL.md
    ├── SECURITY.md
    ├── TESTING.md
    ├── DEPLOYMENT.md
    ├── SUBMISSION.md                # this file
    └── PROOF.md                     # generated by the PoC script (LOCAL mode)
```

## How to reproduce local verification in under 5 minutes

```bash
cd veilsignal
npm install
npm test                 # expect: 33/33 pass
npm run prove            # expect: 11/11 steps, docs/PROOF.md (LOCAL mode)
cd tee-contract && cargo test   # expect: 14/14 pass (needs Rust + wasm32-wasip2 target)
cd .. && npm start      # server on :5174
curl localhost:5174/api/status
curl -X POST localhost:5174/api/execute -H 'Content-Type: application/json' \
  -d '{"symbol":"BTC/USD"}'    # expect: BUY, confidence medium
```

Full observed outputs are in `docs/TESTING.md`.

## Submission — DONE 2026-12-02 ~10:57 WIB

Submitted to the Terminal 3 Build+Scale Agent Micro Grant on DoraHacks
(https://dorahacks.io/hackathon/t3-build-scale-grant/detail) as ZyeL13.
Status: **Under Review**, track "T3N integrated agent with the most
traction", tag Crypto/Web3. Confirmation: "Build Submitted! Your Build
VeilSignal has been submitted to hackathon Terminal 3 Build+Scale Agent Micro
Grant and is now under review. You can still edit this Build before
judging." No submission ID was displayed. Demo video:
https://www.youtube.com/watch?v=cq-l5O-Xm0k (@0xzyel, Public). Live demo:
https://veilsignal.vercel.app. Note: the tag picker is single-select, so only
Crypto/Web3 was applied (AI was not). Judging is 80% traction + 20%
visibility; deadline 2026-12-24 22:59 WIB.

## Design decisions worth noting

- **Delegation, not a local auth table.** The simulator implements the same
  grant check and 403 `function_not_delegated` semantics as real T3N and is
  labelled LOCAL everywhere; no local table is ever presented as delegation.
- **Minimized results.** The contract returns a signal, buckets, and flags
  — never thresholds, exact scores, or distances. Inference via probing is
  a documented residual risk (`THREAT_MODEL.md`).
- **No HTTP in the contract.** Market data arrives as validated call input;
  the sealed config cannot leave the enclave through the contract.
- **Kebab-case wire names.** WIT forbids `_`, so the exported functions are
  `store-config`, `evaluate-strategy`, etc. (see `SECURITY.md`).
- **Sibling precedent.** EscrowLens (same micro-grant) is live on testnet
  with the same pattern — private policy in a tenant map, TEE contract
  answers yes/no + score band — contract `z:11d4bb95…:escrow-trust`, id
  1150. VeilSignal follows the same architecture with a different asset
  (strategy parameters instead of a trust policy) and adds the delegated
  cross-tenant `invoke()` leg, which EscrowLens's repo does not demonstrate.
