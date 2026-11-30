# VeilSignal — Architecture

VeilSignal is a confidential strategy execution network on Terminal 3 (T3N).
A strategy creator seals private strategy parameters inside a TEE contract
in their own tenant; subscribers pay (test credits) to have that contract
evaluate market data and return only a minimized signal — never the
parameters. Authorization is real T3N member delegation, not a local auth
table.

Status: **implemented locally and verified locally. Real T3N client code is
implemented but untested live; nothing is deployed on T3N testnet.**
See the status table in `SUBMISSION.md`.

## System diagram (text)

```
                    Terminal 3 testnet (target, NOT YET LIVE)
                    =================================================
  Creator tenant                         Subscriber tenant / org
  did:t3n:<creator>                      did:t3n:<subscriber>
  ┌──────────────────────────────┐       ┌──────────────────────────────┐
  │ veil-strategy v0.1.0         │       │ subscriber agent             │
  │ (Rust WASM component, TEE)   │       │ (org-owned, apiKey           │
  │  - store-config   (self)     │       │  t3n_key_..., funded)        │
  │  - evaluate-strategy (deleg) │       │                              │
  │  - get-execution-summary     │       │  invoke() ───────────────────┼──►
  │  - validate-subscription     │       │  POST /api/invoke            │
  │  - get-public-metadata       │       │  { contract_id, version,     │
  │  - forget-config  (self)     │       │    function_name,            │
  └──────────────┬───────────────┘       │    pii_did: creatorDid,      │
                 │ reads/writes          │    input: {symbol, candles} }│
                 ▼                       └──────────────────────────────┘
  ┌──────────────────────────────┐
  │ z:<creator-tid>:             │
  │   strategy-config (private)  │  readers/writers: { only: [contractId] }
  │   strategy-state  (private)  │  same ACL
  └──────────────────────────────┘
                 │
                 │ grant: creator updateMemberDelegation(fanOutGrant(...))
                 │ one function, 90-day default expiry
                 ▼
  Subscriber agent may call ONLY evaluate-strategy (and the summary/
  validate functions if separately granted) on behalf of the creator.
  store-config / forget-config refuse every delegated call.

                    LOCAL mode (verified, what runs today)
                    =================================================
  ┌──────────────────────────────────────────────────────────────────┐
  │ src/simulator.ts — LocalT3: same grant check, same 403           │
  │   function_not_delegated semantics, same audit entries,          │
  │   labelled "local" everywhere. DIDs are did:t3n:local-<40hex>.   │
  │ src/server.ts (port 5174) + frontend/dist (Vite/React)           │
  │ src/t3/client.ts — REAL T3N client, implemented, untested live   │
  └──────────────────────────────────────────────────────────────────┘
```

## Components

### 1. Rust TEE contract — `tee-contract/`

- Package `veil-strategy` v0.1.0, world `veil-strategy`, package
  `z:veil-strategy@0.1.0`. Exports the `contracts` interface; every function
  is `func(req: generic-input) -> result<list<u8>, string>`.
- World is tenant-base only: `host:tenant/tenant-context@2.0.0`,
  `host:interfaces/logging@2.4.0`, `host:interfaces/kv-store@2.4.0`
  (vendored under `wit/deps/`). **No `http` import** — sealed config can
  never leave the enclave through this contract.
- Pure strategy logic in `src/logic.rs` (natively testable, no WASM host
  dependency): EMA fast/slow over closes, ATR(14) volatility guard,
  crossover on the last two candles only, confidence buckets, risk classes.
- Artifact: `target/wasm32-wasip2/release/veil_strategy.wasm`, 198,935
  bytes, sha256
  `b631da8d90c6eb2526f581945a13a1054a8abed79dc96119b6ec504cfbe58fde`,
  verified as a WASM **component** (magic `00 61 73 6d 0d 00 01 00` +
  wasmparser parse). See `tee-contract/README.md`.
- Functions (kebab-case on the wire — WIT forbids `_`; see `SECURITY.md`):

  | Function | Who | Returns |
  |---|---|---|
  | `get-public-metadata` | anyone, no KV read | Public strategy card (id, name, assets, risk, version, function list) |
  | `store-config` | self only (`is_delegated()` ⇒ error) | `{stored: true}` |
  | `evaluate-strategy` | self or delegated | Minimized signal result only (see below) |
  | `get-execution-summary` | self or delegated | Per-caller counts (zeros if none) |
  | `validate-subscription` | self or delegated | `{authorized, delegated, strategy_id}` |
  | `forget-config` | self only | `{deleted: bool}` |

- `evaluate-strategy` returns ONLY `{signal, symbol, confidence_bucket,
  risk_class, vol_guard_triggered, strategy_id, version, execution_id,
  timestamp_ms, custom:{veil_op:"evaluate", signal}}`. No config, no
  thresholds, no exact scores or distances. `execution_id` is hex FNV-1a
  64-bit of (caller-key + symbol + last-close bits + timestamp_ms);
  `timestamp_ms = cluster_timestamp_secs()*1000`.
- Config is stored in map `strategy-config`, keyed by
  `hex(calling_user_did())`; execution summary in map `strategy-state`
  under `summary:<caller-key>`. Both maps carry
  `readers/writers: {only:[contractId]}`.

### 2. TypeScript backend — `src/`

- `src/strategy.ts` — pure TS port of the Rust logic (same EMA/ATR/buckets,
  same validation errors). Shared fixtures produce identical signals in
  Rust and TS tests.
- `src/fixtures.ts` — deterministic synthetic OHLCV fixtures (seeded, no
  network), 60 candles each: BTC/USD trending up ending in a fast-over-slow
  cross (BUY), ETH/USD trending down ending in cross-down (SELL), SOL/USD
  flat/choppy (HOLD).
- `src/simulator.ts` — `LocalT3`, the LOCAL simulator implementing the T3N
  surface with identical delegation semantics: `connect(identity)` →
  `did:t3n:local-<hex>` (deterministic from the identity name, clearly fake
  prefix); `registerContract`, `createConfigMap`, `storeConfig` (self-only),
  `execute` (self), `grant` / `revoke`, `agentInvoke` (throws
  `InvokeError403 function_not_delegated` when no grant / revoked / wrong
  function), `getActivityLog()`, `getUsage()` (fake credits, labelled
  simulated). Every call appends an audit entry
  `{seq, ts, actor, on_behalf_of, contract, function, outcome, mode:"local"}`.
  The config store is private in-memory, keyed by creator did-hex; it is
  never returned to a non-owner caller.
- `src/t3/client.ts` — the REAL T3N client, verified against the installed
  `.d.ts` (see `src/t3/README.md` for the 10 verified deviations from the
  SPEC sketches). `connectTenant` (SIWE), `registerContract`,
  `ensureConfigMap`, `storeConfig`, `evaluateSelf`, `grantFunction`
  (`updateMemberDelegation` + `fanOutGrant`), `revokeFunction`
  (`removeMemberDelegationGrants`), `agentInvoke` (`invoke()`),
  `checkDelegation` (`discoverCheckDelegation`), `getActivityLog`,
  `getUsage`, `getOrgUsageReport`, `getRegisteredVersion`. All functions
  throw a clear error when env keys are absent; never log keys.
  **Implemented, untested live.**
- `src/paper.ts` — paper portfolio per subscriber DID: `{cash: 10000,
  positions, trades, equityHistory}`. `applySignal` opens/extends with 10%
  of cash on BUY (1000bps fixed, labelled), closes on SELL, nothing on
  HOLD. PnL realised on close; drawdown from peak equity. All labelled
  SIMULATED. No live orders, no keys, no deposits — paper trading only.
- `src/server.ts` — Node http server, port `PORT` (default 5174). Serves
  `frontend/dist` static + JSON API (see "API" below). Rate limit: 10
  executions/min per IP (in-memory), 429 JSON.

### 3. Frontend — `frontend/`

Vite + React + TS, dark institutional fintech (charcoal/midnight, muted
teal + violet). Single-page app, tab nav: Landing, Creator Dashboard,
Marketplace, Execution Terminal, Audit. A mode badge (LOCAL / T3N) is shown
on every page. No config values anywhere in the UI; metrics shown are
app-level from `/api/audit` and labelled as such. Production build is clean
(`npm run build` → `frontend/dist`), served by `src/server.ts`.
**Not yet verified end-to-end against the live backend** — the server e2e in
`TESTING.md` exercised the API directly; the UI was built and compiled only.

### 4. Proof script — `scripts/prove-two-identity.mjs`

Runs the full two-identity PoC in 11 steps (creator connect → register →
map → store-config → ungranted invoke 403 → grant → invoke success →
delegated store-config 403 → revoke → invoke 403 → activity log) and writes
`docs/PROOF.md` with the run output, mode-labelled. Real T3N mode when
`T3N_CREATOR_KEY` + `T3N_SUBSCRIBER_AGENT_KEY` are set; otherwise LOCAL
simulator with the banner "LOCAL SIMULATION — not T3N evidence".

## API (server, LOCAL mode)

| Endpoint | Method | Notes |
|---|---|---|
| `/api/status` | GET | `{mode, sdkVersion, contractVersion, contractId, creatorDid, modeNote}` |
| `/api/strategies` | GET | Public metadata + availability + subscriber access status |
| `/api/config-status` | GET | `{configured, version}` — never config values |
| `/api/execute` | POST | `{symbol, fixture}` → delegated `agentInvoke` + paper apply + audit entry; 403 JSON when revoked |
| `/api/grant` | POST | Creator action; `{functionName}` (allow-listed) |
| `/api/revoke` | POST | Creator action; `{functionName}` |
| `/api/audit` | GET | Activity log entries |
| `/api/paper` | GET | Paper portfolio view |
| `/api/paper/reset` | POST | Reset paper portfolio |
| `/` (static) | GET | Serves `frontend/dist` |

## Data flows

### Store config (creator, self only)

```
Creator (SIWE session / LOCAL identity)
  → contracts.execute("veil-strategy", {functionName: "store-config", input: config})
  → contract: is_delegated()? NO → validate config → write
    z:<creator-tid>:strategy-config[hex(calling_user_did())]
  → returns {stored: true}
  → audit entry: store-config, outcome success, actor = creator
```

### Evaluate (subscriber agent, delegated)

```
Subscriber agent (apiKey / LOCAL agent identity)
  → invoke({ contract_id: "z:<creator-tid>:veil-strategy",
             function_name: "evaluate-strategy",
             pii_did: creatorDid,
             input: { symbol, candles } })
  → node checks member grant (creator → agent, evaluate-strategy)
      no grant / revoked / wrong function → 403 function_not_delegated
        (contract never runs; audit entry outcome denied)
      grant present → contract runs in TEE:
        is_delegated()? YES → calling_user_did() = creator
        → read z:<creator-tid>:strategy-config[hex(creator)]
        → no config → Err "no strategy configured"
        → evaluate EMA/ATR → minimized result only
        → increment summary in strategy-state
  → server applies paper trade (10% cash on BUY, close on SELL)
  → audit entry: evaluate-strategy, outcome success
```

### Grant / revoke (creator)

```
Grant:  creator updateMemberDelegation(
          fanOutGrant({ grantee: agentDid,
                        contract_id: "z:<creator-tid>:veil-strategy",
                        scopes: [], allowed_hosts: [] },
                      ["evaluate-strategy"]))
        → one function per grant row, 90-day default expiry.
Revoke: creator removeMemberDelegationGrants([{ grantee: agentDid,
          contract_id: "z:<creator-tid>:veil-strategy" }])
        → subsequent invoke → 403 function_not_delegated.
```

### Audit

```
Every simulator/server call appends an audit entry (seq, ts, actor,
on_behalf_of, contract, function, outcome, mode).
On real T3N the same trail comes from client.getActivityLog()
(before_seq paging, newest first, hash-chained entries).
The contract attaches custom labels {veil_op:"evaluate", signal}
(max 16 labels, values ≤128 bytes, no PII) which the node lifts into
the activity-log entry.
```

## Trust boundaries

1. **Enclave boundary (strongest).** The contract runs inside the TDX
   enclave. The host enforces at hardware level that a contract only reads
   or writes maps whose prefix matches its own `<tid>`. With no `http`
   import, nothing the contract holds can leave the enclave through the
   contract. This is the boundary that actually protects the config.
2. **Map ACL boundary (contract-gating, not owner-proof).** `strategy-config`
   has `readers/writers: {only:[contractId]}`. This stops *other contracts*
   and *other tenants* from reading it — but the owning tenant can always
   write directly through the control plane (`map-entry-set`). A
   "contract-only" map is not tamper-proof against its own owner; it is a
   contract-gating rule, and the design relies on the contract as the only
   *reader* path that returns anything to a subscriber.
3. **Delegation boundary (policy, enforced by the node before the contract
   runs).** The member grant is the only thing that lets a subscriber agent
   invoke `evaluate-strategy` on behalf of the creator. One function per
   row; `store-config`/`forget-config` are additionally refused inside the
   contract by `is_delegated()`. Revocation is a policy rewrite; a revoked
   agent is refused at the node, before any contract code runs.
4. **API / server boundary (LOCAL demo only).** The demo server trusts its
   own simulator state and demo identities. It is a development harness, not
   a security boundary: it holds the demo config in memory and must never be
   exposed as a production service. All its responses are labelled
   `mode: "local"`.
5. **Secret boundary.** Creator signing key and subscriber agent API key
   never enter code, files, logs, or chat (see `SECURITY.md`). The vault
   holds them; the SDK signer needs the raw creator key in the process
   environment at run time.

## What is deliberately NOT built

- No live market-data fetch inside the contract (no `http` import); candles
  arrive as validated call input.
- No cross-contract calls (`contracts-call` is operator-gated, default-deny;
  no self-serve enablement).
- No direct cross-tenant KV reads (hardware-denied).
- No local auth table presented as delegation — the simulator implements the
  same grant check and 403 semantics and is labelled LOCAL everywhere.
- No live orders, keys, or deposits — paper trading only.
- No fabricated performance stats in the Marketplace UI.
