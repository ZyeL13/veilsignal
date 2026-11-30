# VeilSignal — Final Evidence Report

**Date:** 2026-11-30 (WIB)
**Repo:** `~/workspace/veilsignal/`, git commit `07374370bfd592c097f22e8e9844ef2a8e364181` (clean tree, no remote)
**Grant:** Terminal 3 Build+Scale Agent Micro Grant
**Mode:** testnet only, paper trading only. No live orders, no deposits, no real funds anywhere in this build.

## What VeilSignal is

A confidential strategy execution network. A strategy creator seals private strategy
parameters inside a Terminal 3 enclave (a Rust WASM contract on a tenant). Subscribers
never see the parameters: they invoke the contract through a delegation grant and get
back only a minimized signal (`BUY` / `SELL` / `HOLD`, confidence bucket, risk class).
The creator grants and revokes per function, and every call lands in an audit log.

## Status — five levels, honestly separated

| Item | Status |
|---|---|
| Rust WASM contract (`tee-contract/`) | **Implemented locally, verified locally** |
| TypeScript backend (`src/`, simulator + real T3N client) | **Implemented locally, verified locally** |
| Frontend (`frontend/`, Vite + React + TS) | **Implemented locally, verified locally** (production build clean, served 200; API-shape mismatches vs the server fixed in the client layer 2026-11-30 and validated against the live local server — strategies/audit/execute/grant/revoke; no browser click-through yet) |
| Two-identity cross-tenant proof on real T3N testnet | **Verified on T3N testnet** — full cycle 2026-11-30 15:21–15:30 WIB, see `docs/PROOF.md` |
| Deployment (contract registered on testnet) | **Deployed** — contract `z:da8e2c09f12f528feddf677d92d499b8c9a1d0a4:veil-strategy`, id 1221, v0.1.0 |
| Demo hosting (Vercel) | **Not deployed** — code ready (`vercel.json`, `api/index.ts`, esbuild bundle); deploy blocked 2026-11-30 on Vercel team-scope authorization, see `docs/DEPLOYMENT.md` |
| Live orders / real funds | **Not implemented** — out of scope by design (paper trading only) |

Nothing in this repo is labelled as T3N evidence unless it was observed on testnet.
`docs/PROOF.md` is now headed `VERIFIED ON T3N TESTNET` with request IDs for
every step; the earlier local-simulation proof is superseded (its 11/11 local
run is preserved in git history).

## Verified on T3N testnet (2026-11-30 15:21–15:30 WIB)

- **Contract live:** `z:da8e2c09f12f528feddf677d92d499b8c9a1d0a4:veil-strategy`,
  id **1221**, v0.1.0, registered from the 198,935-byte WASM above.
  Private maps `strategy-config` + `strategy-state` created with contract-only
  ACLs; demo config stored through self-only `store-config`.
- **Ungranted invoke → HTTP 403** `member_delegation_not_found`
  (request_id `13a54fa8-9930-4252-b6a7-347cf497f625`).
- **Grant:** `evaluate-strategy` → agent `did:t3n:3b10c3ff…`, window
  1796027127–1803803127 (~90d platform default), read back via
  `getMemberDelegation`. **The grant binds to the contract NAME (`z:...`)** —
  a first attempt with the numeric id 1221 was rejected by the node
  (`invalid contract_id: 1221`); the standalone script now refuses a numeric
  `CONTRACT_ID` with a clear error.
- **Granted invoke → success:** BTC/USD = **BUY**, confidence medium,
  vol guard off, `execution_id 7f5e25ffe72bcd46`, risk low. The result carries
  **no config fields** — minimization holds on the live path, matching the
  local fixture (BTC/USD → BUY).
- **Delegated `store-config` → HTTP 403** `function_not_delegated`
  (request_id `1376a98c-cbcb-4d8d-89d1-a8824598a794`) — per-function scoping works.
- **Revoke → immediate:** `removeMemberDelegationGrants`, read-back grants `[]`,
  post-revoke invoke → HTTP 403 `member_delegation_not_found`
  (request_id `962ecd86-e2a8-472b-b883-9e977081405d`).
- **Open recon question — ANSWERED:** the member grant alone sufficed for a
  delegated `invoke()` to a third-party tenant's contract. The subscriber org
  never held an org-delegation grant and no org-edge deny appeared; the org
  edge is not required for this path.
- **Invoke helper:** `bin/invoke.py` in the `custom.terminal3-agent` connector
  (raw `POST /api/invoke` with the stored agent key via the vault surrogate)
  is now verified live; the connector doc records the observed statuses.

## Verified locally (commands + observed results)

- **Contract tests:** `cargo test` — 14/14 pass (3 unit in `src/logic.rs`, 11 integration in `tests/logic.rs`).
- **Backend tests:** `node --test tests/*.test.ts` — 33/33 pass.
- **LOCAL two-identity PoC:** `node scripts/prove-two-identity.mjs` — 11/11 steps pass:
  no-grant invoke → 403 `function_not_delegated`, grant → BUY success,
  delegated `store-config` → 403, revoke → 403 again. Writes mode-labelled `docs/PROOF.md`.
- **Live server e2e:** `node src/server.ts` (port 5174) serving `frontend/dist`:
  status, strategies, config-status, revoke → execute denied
  (`function_not_delegated`) → grant → execute ETH/USD = SELL, audit log, paper view,
  frontend landing 200. BTC/USD → BUY (medium), ETH/USD → SELL (medium), SOL/USD → HOLD.
- **WASM artifact:** `tee-contract/target/wasm32-wasip2/release/veil_strategy.wasm`,
  198,935 bytes, sha256 `b631da8d90c6eb2526f581945a13a1054a8abed79dc96119b6ec504cfbe58fde`.
  Verified as a real WASM **component** (magic bytes `00 61 73 6d 0d 00 01 00` +
  `wasmparser` parse: `kind: component`, `COMPONENT VALID`). Exports:
  `get-public-metadata`, `store-config`, `evaluate-strategy`,
  `get-execution-summary`, `validate-subscription`, `forget-config`.
  Imports: exactly `host:tenant/tenant-context@2.0.0`,
  `host:interfaces/logging@2.4.0`, `host:interfaces/kv-store@2.4.0` (+ standard WASI) —
  **no `http` import**.
- **No-leak checks:** no config key (`vol_threshold`, `min_confidence`, `max_position`)
  in the frontend bundle; no real secret in the repo (only `t3n_key_...` placeholders
  in docs); demo config values exist only in backend fixtures/tests, never in API
  responses, contract returns, logs, or the bundle.
- **Docs pack:** `TECHNICAL_RECONNAISSANCE.md`, `ARCHITECTURE.md`, `THREAT_MODEL.md`,
  `SECURITY.md`, `TESTING.md`, `DEPLOYMENT.md`, `SUBMISSION.md`, `README.md`,
  `.env.example` (empty placeholders only).

## One real deviation, found and fixed

WIT forbids `_` in identifiers, so the contract's wire function names are **kebab-case**
(`store-config`, `evaluate-strategy`, …), not the snake_case in the original SPEC.
The whole TS side (client, simulator, server, PoC script, tests, SPEC) was renamed to
kebab-case and re-verified green (33/33 + PoC 11/11). Calling `store_config` on the
real contract would fail. Documented in `tee-contract/README.md` and `docs/SECURITY.md`.

## Terminal 3 accounts — what actually happened

- **Creator (email #1):** developer key stored in the vault (`custom.terminal3`).
  It is an ETH **private signing key** for local SIWE signing, not a bearer token.
  The vault keeps it safe and Muse never sees its value — but the SDK signer needs
  the raw key in the process environment at run time, so the live proof ran with
  the user exporting the key in their own Termux terminal. The vault cannot feed
  a local signer. **Key rotated 2026-11-30 ~15:17 WIB:** the user re-claimed with
  email #1 and the key changed; the old vault copy went stale and the new key was
  saved via the reconnect form. Creator DID: `did:t3n:da8e2c09f12f528feddf677d92d499b8c9a1d0a4`.
- **Subscriber (alonewasdead@gmail.com):** org `did:t3n:3b8805eed7c310fa1c7b2ef097b0ca31e6e5d167`
  ("VeilSignal Subscriber") + agent `did:t3n:3b10c3ff2fcbabd2a9c4a332d9a955fe581186ec`,
  created via the Termux CLI on 2026-11-30 ~15:08–15:12 WIB; agent funded with
  5,000,000 credits (5 credits, tx seq_no 25813) and its genuine `t3n_key_...`
  API key saved in the vault under `custom.terminal3-agent` and **verified live**
  (`whoami` returns the agent DID). The earlier 401 was the wrong key kind in
  that slot (a developer key), now resolved.
- **Subscriber sign-in + credits:** signed in via the device browser on 2026-11-30
  ~14:52 WIB (profile "Nerf ZyeL", Founder, campaign code `SUPERAI2026` prefilled)
  and **20,000 test credits claimed**.
- **No web dashboard exists** for creating organisations or agents (header, Developers
  menu, and a docs search all confirm it). Org/agent creation and funding are
  **CLI-only**, verified against the official docs and the recon notes:
  `npx -p @terminal3/t3n-sdk t3n org create`, `t3n agent create`,
  `t3n agent fund --amount 5000000`. Do **not** use `--initial-credits` (it funds
  from the organisation balance, which is zero, so creation fails).
- **Creator steps in Termux:** standalone script `scripts/live-proof-creator.mjs`
  (only `@terminal3/t3n-sdk` + node builtins; modes: default register/maps/store,
  `GRANT=1`, `REVOKE=1`). The WASM + script were shared to the phone via
  expiring file links (expired 2 Dec 08:18 UTC).

## What is still not done

- **Submission to the grant program** — nothing has been submitted anywhere
  yet. The deliverable is the repo + this report.
- **Public GitHub push** — done 2026-11-30: https://github.com/ZyeL13/veilsignal
  (47/47 files on `main`, plus the Vercel-hosting commit `092cc418`).
- **Demo hosting (Vercel)** — code ready, deploy blocked: the Vercel MCP
  connection is not authorized for the `zyels-projects` team scope
  (`team_ehLeWYA98oZSCpEiYYYOxyPZ`) — `create_git_project` and
  `create_project` both return HTTP 403 on that scope (2026-11-30). The
  user must grant the connection access to that team (Vercel consent / app
  installation); then one call creates the project and deploys from `main`:
  `create_git_project { repo: "ZyeL13/veilsignal", projectName: "veilsignal",
  teamId: "team_ehLeWYA98oZSCpEiYYYOxyPZ", deploy: true }`. No live demo
  URL exists until that deploy lands.
- **Activity-log read-back on testnet** — the live proof verified the
  authorization behavior end to end, but no `getActivityLog` read was taken
  after the cycle; the audit trail in `docs/PROOF.md` is the request-ID record.

## Known limits

- The real T3N client (`src/t3/client.ts`) was **not executed as a module**;
  the live proof ran through the standalone `scripts/live-proof-creator.mjs`
  (creator side) and `bin/invoke.py` (agent side), which replicate its verified
  SDK calls argument-for-argument. Its documented deviations are in
  `src/t3/README.md`.
- The `wasm-tools` component check could not run in this VM (`/tmp` is a 512M tmpfs,
  install ran out of space); validation used `wasmparser`, the same parser
  `wasm-tools` is built on. Re-check with `wasm-tools component wit` elsewhere.
- Frontend has not had a browser click-through yet.
- No funds were moved in this project.
