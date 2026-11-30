# VeilSignal — Threat Model

Scope: the VeilSignal system as built on 2026-11-30 — Rust TEE contract
`veil-strategy` v0.1.0, TS backend + LOCAL simulator, frontend, and the
real T3N client (`src/t3/client.ts`, implemented, untested live). Live T3N
behavior is taken from the official docs (see
`TECHNICAL_RECONNAISSANCE.md`); nothing in this document claims a live
testnet result.

## Assets

| Asset | Value | Where it lives |
|---|---|---|
| Private strategy config (periods, volatility threshold, confidence floor, max position) | The creator's edge. If a subscriber learns it, they can copy the strategy without paying. | Creator tenant map `strategy-config`, keyed by `hex(calling_user_did())`. Readable only inside the creator's contract in the enclave. |
| Execution summary (per-caller counts) | Reveals how often the creator's strategy fires each signal. Low sensitivity, but per-subscriber. | Creator tenant map `strategy-state`, same ACL. |
| Subscriber identity (DID) and grant state | Who may call what, until when. | T3N member-delegation document (creator's policy) + activity log. |
| Test credits (creator balance, agent balances) | Metering for every call; an unfunded agent is refused. | T3N token balances; agent keys are the spending credential. |
| Creator signing key (ETH private key) | Full control of the creator tenant: register, store, grant, revoke. | Secure Vault only; raw value needed in the process environment at run time for SIWE signing. |
| Subscriber agent API key (`t3n_key_...`) | Authenticates the agent for stateless `invoke()`; charged per call. | Secure Vault only (second slot, `custom.terminal3-agent`). |
| Contract WASM bytes | The code that enforces the rules. If tampered with, the rules change. | `tee-contract/target/wasm32-wasip2/release/veil_strategy.wasm` (sha256 `b631da8d…58fde`); on T3N, content-addressed storage at registration. |

## Threats and mitigations

### 1. Subscriber learns the private config

- **Via the contract result.** Mitigated by design: `evaluate-strategy`
  returns only `{signal, confidence_bucket, risk_class,
  vol_guard_triggered, strategy_id, version, execution_id, timestamp_ms}`.
  No thresholds, no exact scores, no distances. Confidence is a bucket
  (`low`/`medium`/`high`), not a number. **Residual risk: inference.**
  A subscriber can probe the contract with crafted candle series and
  statistically infer thresholds over many calls (a binary-search / oracle
  attack). The vol-guard flag and confidence bucket leak one bit per call
  by design. Mitigations in place: none in v1 beyond coarse buckets and
  per-call credit metering (each probe costs the agent credits). Documented
  limitation, not a solved problem — see "What the TEE does NOT guarantee".
- **Via logs or errors.** Mitigated in code: no log line contains a value
  (config, candle, price, score, threshold); errors are generic
  (`no strategy configured`, `invalid market data`, `insufficient data`,
  `unsupported symbol`, `invalid strategy configuration`,
  `execution failed`, `delegated calls cannot write configuration`); host/KV
  error strings are never forwarded. The `custom` audit labels carry only
  `{veil_op:"evaluate", signal}`.
- **Via direct KV read.** Blocked by the platform: the cluster enforces at
  hardware level that a contract only reads/writes maps whose prefix matches
  its own `<tid>`; cross-tenant reads are denied at every KV op. The map
  ACL (`readers/writers: {only:[contractId]}`) additionally gates other
  contracts in the same tenant.
- **Via the API/server/frontend.** Mitigated by construction: no endpoint,
  response, log, or UI element returns config values. `/api/config-status`
  returns only `{configured, version}`. A leak test greps API responses for
  the demo config values (see `TESTING.md`).

### 2. Subscriber calls a function they were not granted

- **Ungranted / revoked / wrong function.** The node refuses the call
  before the contract runs: HTTP 403 `function_not_delegated`, audit entry
  `outcome: denied`. Verified locally in the PoC (steps 6, 9, 10) and the
  server e2e. **Not yet verified live.**
- **`store-config` / `forget-config` via delegation.** Defense in depth:
  the node refuses an ungranted function first; even if a `store-config`
  grant were issued by mistake, the contract refuses every delegated call
  (`is_delegated()` ⇒ error). The grant surface should still never include
  write functions — one function per grant row, and the creator grants only
  `evaluate-strategy` (plus `get-execution-summary` /
  `validate-subscription` if explicitly chosen in the demo UI).
- **Grant scope confusion.** Only `"read"` is currently enforced in grant
  scopes; `"write"`/`"delete"` in a scope list is not a security boundary.
  VeilSignal grants `scopes: []` (the contract reads only its own map; the
  map ACL governs KV). Do not rely on scope verbs for write protection —
  rely on the contract's `is_delegated()` check.

### 3. Subscriber impersonates the creator or another subscriber

- **Forged `pii_did`.** The node accepts `pii_did` only if the named
  customer granted the calling agent that function; `calling_user_did()`
  inside the enclave is the customer, never a DID taken from the input.
  The contract keys data by `calling_user_did()`, never by an input DID.
- **Forged DID in general.** DIDs are never constructed client-side; they
  are read from the session (`did.value`) or resolved from the credential
  (`discoverWhoami`). The LOCAL simulator's `did:t3n:local-<hex>` DIDs are
  clearly fake by prefix and are never presented as real.
- **Stolen agent API key.** An agent key authenticates the agent for
  `invoke()` and is charged per call. A stolen key lets the thief spend the
  agent's credits and invoke whatever the agent is granted — which is only
  `evaluate-strategy` on the creator's contract. The key cannot read config,
  cannot store config, and cannot grant itself more. Mitigation: keep the
  key in the Secure Vault, fund the agent with few credits, delete the agent
  if compromised (keys stop authenticating immediately). The key is shown
  once at creation and cannot be recovered — loss means re-creating the
  agent.

### 4. Creator's own account is compromised

- A stolen creator signing key gives full control of the creator tenant:
  register, store, grant, revoke. This is outside the contract's power to
  prevent. Mitigation is key hygiene only (Secure Vault, env var at run
  time, never in chat/files/logs). Note the documented platform caveat: the
  owning tenant can always write map entries directly through the control
  plane, so a "contract-only" map is **not tamper-proof against its own
  owner** — the design assumes the creator is honest about their own config
  and the threat is the subscriber, not the creator.

### 5. Revocation does not take effect

- Revocation is a policy rewrite (`removeMemberDelegationGrants`). The
  removal mechanism is verified in the installed `.d.ts` but **not yet
  verified live** — confirm the removal takes effect immediately in the
  live proof (the PoC step 10 covers the equivalent locally). Grants also
  expire after 90 days by default, which bounds a forgotten grant.
- **403 ambiguity:** a bare 403 from `invoke()` means either "no grant" or
  "insufficient agent credit". Do not conclude a grant is missing (or
  present) from the 403 alone — disambiguate with
  `discoverCheckDelegation` + funding records.

### 6. Denial of service / metering abuse

- Every call is metered; agents pay for their own calls. A subscriber can
  drain their own agent's credits but cannot drain the creator's balance by
  invoking (the caller is charged). The demo server rate-limits executions
  to 10/min per IP (429 JSON) — a LOCAL demo control, not a T3N guarantee.
- The contract has no `http` import, so it cannot be made to fetch external
  resources; input is validated (30–200 candles, finite OHLCV, symbol
  allow-list) and rejected with generic errors before evaluation.

### 7. Audit trail tampering

- On T3N, the activity log is reconstructed from the cluster's append-only,
  tamper-evident ledger; entries carry a hex SHA-256 hash. `getActivityLog()`
  returns metadata only (no call arguments or payloads), so the trail cannot
  leak config. Locally, the simulator's audit log is in-memory and is a
  development record, not tamper evidence — it must never be presented as
  one.

## What the TEE/enclave actually guarantees

- **Isolation:** a contract can only read/write maps under its own tenant
  prefix — enforced in the TDX enclave at every transaction; no ACL
  misconfiguration can break it.
- **Capability confinement:** the contract's imports are its entire
  capability set. With no `http` import, the host refuses to load a
  contract that tries to use an interface its world does not provide, and
  sealed data cannot leave through the contract.
- **Deterministic time:** `cluster_timestamp_secs()` is the cluster's
  agreed time, so every node gives the same answer.
- **Attested execution:** the contract runs inside the enclave; the node
  runs the same execution pipeline for session `execute` and stateless
  `invoke()`.

## What the TEE does NOT guarantee

- **No protection against oracle/inference attacks.** The contract is a
  deterministic function of (config, input). A grantee who may call it
  arbitrarily can probe it and infer config values statistically. Buckets
  and credit metering raise the cost; they do not remove the channel.
- **No protection against the map owner.** The creator (or anyone holding
  the creator key) can read/write the map directly via the control plane.
- **No confidentiality of the result.** The minimized result is returned to
  the caller by design; the signal itself is the product.
- **No availability guarantee.** The node may refuse calls (403, fuel,
  contract version) and the demo server is a local harness with no uptime
  guarantee.
- **No guarantee about the host operator.** `contracts-call` and `outbox`
  are operator-gated; the operator controls the allowlist. VeilSignal uses
  neither.
- **No protection for secrets outside the enclave.** Keys, DIDs, and demo
  config values in the developer's environment are protected only by the
  handling rules in `SECURITY.md`, not by the TEE.
