# VeilSignal

A confidential strategy execution network on **Terminal 3 (T3N)**.

A strategy creator seals private strategy parameters inside a TEE contract
in their own tenant. Subscribers never see the parameters: their agent
invokes the creator's contract on their behalf (real T3N member delegation
— one function, revocable) and receives only a minimized signal: BUY / SELL
/ HOLD, a confidence bucket, a risk class, and a volatility-guard flag.
Paper trading only — no live orders, keys, or deposits.

> **Status (2026-11-30): T3N testnet proof verified, demo hosted.**
> The contract is registered on testnet (id 1221) and the full two-identity
> proof ran live (see `docs/PROOF.md`). Live demo: https://veilsignal.vercel.app.
> Repo: https://github.com/ZyeL13/veilsignal.
> The hosted demo deploys to Vercel from `main` — currently blocked on
> Vercel team-scope authorization (see `docs/DEPLOYMENT.md`). The demo
> itself runs the LOCAL simulator, labelled as such in the UI.

## How it works

```
Creator tenant                          Subscriber agent
  veil-strategy v0.1.0 (Rust WASM, TEE)   (org-owned, t3n_key_..., funded)
    store-config      (self only)           invoke() ──► evaluate-strategy
    evaluate-strategy (delegated)             pii_did: creatorDid
    get-execution-summary                     returns {signal, confidence
    validate-subscription                      bucket, risk_class, ...}
    forget-config     (self only)           — never the config
  strategy-config map (private, contract-only ACL)
```

- Config lives only in the creator's private KV map
  (`readers/writers: {only:[contractId]}`), keyed by
  `hex(calling_user_did())`, written only through the contract's self-only
  `store-config`.
- The contract world is tenant-base only (tenant-context + logging +
  kv-store). **No `http` import** — sealed config can never leave the
  enclave through the contract.
- Authorization is T3N member delegation (`updateMemberDelegation` +
  `fanOutGrant`, one function per row, 90-day default expiry). No grant →
  HTTP 403 `function_not_delegated`, before the contract runs. Revocation
  is `removeMemberDelegationGrants`.
- Strategy: EMA crossover (fast/slow) with an ATR(14) volatility guard.
  Demo config: fast 9 / slow 21 / vol threshold 250 bps / min confidence
  15 bps / max position 1000 bps, `veil-ma-crossover` v0.1.0. Demo values
  are public in docs only — never returned by the API or the contract.

## Quickstart (local verification, under 5 minutes)

```bash
npm install
npm test                 # 33/33 TS tests
npm run prove            # 11-step two-identity PoC (LOCAL mode) → docs/PROOF.md
node src/server.ts       # backend on :5174, serves frontend/dist
```

Contract (needs Rust + `wasm32-wasip2` target):

```bash
cd tee-contract
cargo test                                    # 14/14
cargo build --release --target wasm32-wasip2  # veil_strategy.wasm, 198,935 B
```

Frontend:

```bash
cd frontend && npm install && npm run build   # → frontend/dist
```

Try it live (LOCAL demo server):

```bash
curl localhost:5174/api/status
curl -X POST localhost:5174/api/execute -H 'Content-Type: application/json' \
  -d '{"symbol":"BTC/USD"}'   # BUY
curl -X POST localhost:5174/api/execute -H 'Content-Type: application/json' \
  -d '{"symbol":"ETH/USD"}'   # SELL
curl -X POST localhost:5174/api/execute -H 'Content-Type: application/json' \
  -d '{"symbol":"SOL/USD"}'   # HOLD
```

## Repo layout

```
src/               TS backend: strategy, fixtures, LOCAL simulator, paper, server
src/t3/            REAL T3N client (implemented, untested live) + README
tee-contract/      Rust WASM component (veil-strategy v0.1.0)
frontend/          Vite + React + TS (5 pages, LOCAL/T3N mode badge)
scripts/           prove-two-identity.mjs — 11-step PoC, writes docs/PROOF.md
tests/             33 TS tests
docs/              RECON_NOTES, TECHNICAL_RECONNAISSANCE, ARCHITECTURE,
                   THREAT_MODEL, SECURITY, TESTING, DEPLOYMENT, SUBMISSION, PROOF
SPEC.md            frozen build spec
```

## Docs

- `docs/TECHNICAL_RECONNAISSANCE.md` — condensed T3N recon (SDK 5.44.1,
  auth, delegation, KV, host interfaces, open questions)
- `docs/ARCHITECTURE.md` — components, data flows, trust boundaries
- `docs/THREAT_MODEL.md` — assets, threats, what the TEE guarantees and
  does not
- `docs/SECURITY.md` — no-leak rules, secret handling, kebab-case wire names
- `docs/TESTING.md` — exact test commands and observed results
- `docs/DEPLOYMENT.md` — testnet deploy steps + what is still blocked
- `docs/SUBMISSION.md` — grant-submission summary and status table
- `docs/PROOF.md` — live T3N testnet proof (VERIFIED ON T3N TESTNET, request IDs per step)

## Live demo (Vercel)

The demo is the LOCAL simulator served as a Vercel serverless function
(`api/index.ts`, one module-level demo state per warm instance — a cold
start resets the paper portfolio and audit log) plus the static frontend
(`frontend/dist`). No keys or env vars needed. Deploy from `main` with
`vercel.json` (see `docs/DEPLOYMENT.md`).

**Live demo URL: https://veilsignal.vercel.app** — deployed 2026-11-30 via the
real Vercel CLI (the Vercel MCP connection is not authorized for the
`zyels-projects` team scope, so the CLI was the deploy path; see
`docs/DEPLOYMENT.md`). The demo is the LOCAL simulator, labelled as such.

## Live proof (done 2026-11-30, 15:21–15:30 WIB)

Contract `z:da8e2c09f12f528feddf677d92d499b8c9a1d0a4:veil-strategy`, id 1221,
on T3N testnet. Full cycle verified live: ungranted invoke → 403
`member_delegation_not_found`, grant → BTC/USD BUY (execution
`7f5e25ffe72bcd46`, no config values in the result), delegated
`store-config` → 403 `function_not_delegated`, revoke → invoke 403 again.
The member grant alone sufficed — no org-delegation grant needed. Full
evidence with request IDs: `docs/PROOF.md`. To reproduce the creator-side
steps, see `scripts/live-proof-creator.mjs` (runs in the operator's own
terminal with the creator key exported; keys are stored in the Secure Vault
only and never pasted in chat).
