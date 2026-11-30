# VeilSignal — two-identity proof of concept

Run: 2026-11-30 15:21–15:30 WIB (08:21–08:30 UTC)
Mode: **VERIFIED ON T3N TESTNET** — live evidence, not simulation
Network: `cn-api.sg.testnet.t3n.terminal3.io`. SDK `@terminal3/t3n-sdk@5.44.1`.
Contract WASM: `veil_strategy.wasm`, 198,935 bytes, sha256
`b631da8d90c6eb2526f581945a13a1054a8abed79dc96119b6ec504cfbe58fde`.

Two separate identities, two separate accounts:
- Creator (email #1): `did:t3n:da8e2c09f12f528feddf677d92d499b8c9a1d0a4`
- Subscriber org: `did:t3n:3b8805eed7c310fa1c7b2ef097b0ca31e6e5d167`
  ("VeilSignal Subscriber"), agent:
  `did:t3n:3b10c3ff2fcbabd2a9c4a332d9a955fe581186ec`
  (funded 5,000,000 credits = 5 credits, tx seq_no 25813).

The creator steps ran on the creator's own machine (Termux) with the
creator key exported locally, via the standalone script
`scripts/live-proof-creator.mjs`. The agent steps ran from this workspace
via `bin/invoke.py` (stored agent API key through the vault surrogate).
No key value appears in this document.

## Steps

```
[Step 1] Creator registers contract veil-strategy v0.1.0
  contract: z:da8e2c09f12f528feddf677d92d499b8c9a1d0a4:veil-strategy (id 1221)
  PASS: contract registered on testnet

[Step 2] Creator creates private strategy-config + strategy-state maps (contract-only ACL)
  PASS: private maps created (readers/writers: contract only)

[Step 3] Creator stores config through self-only store-config
  PASS: config stored (values never printed)

[Step 4] Subscriber agent invokes evaluate-strategy WITHOUT a grant (expect 403)
  HTTP 403 Forbidden (member_delegation_not_found):
  "did:t3n:3b10c3ff… not permitted to act on behalf of
   did:t3n:da8e2c09… for z:da8e2c09…:veil-strategy evaluate-strategy"
  request_id: 13a54fa8-9930-4252-b6a7-347cf497f625
  PASS: rejected with 403, member-delegation edge named

[Step 5] Creator grants evaluate-strategy to the subscriber agent (one function only)
  grant row: {"grantee":"did:t3n:3b10c3ff…","contract_id":"z:da8e2c09…:veil-strategy",
  "function":"evaluate-strategy","scopes":[],
  "window":{"valid_from_secs":1796027127,"valid_until_secs":1803803127}}
  (window ≈ 90 days, the platform default)
  NOTE: the grant binds to the contract NAME (z:...). A first attempt with
  the numeric registration id 1221 was rejected by the node:
  "invalid contract_id: 1221". scripts/live-proof-creator.mjs now refuses
  a numeric CONTRACT_ID with a clear error.
  PASS: grant recorded, read back via getMemberDelegation

[Step 6] Subscriber agent invokes evaluate-strategy WITH the grant (expect minimized result)
  result: {"confidence_bucket":"medium","vol_guard_triggered":false,
  "execution_id":"7f5e25ffe72bcd46","risk_class":"low","signal":"BUY",
  "strategy_id":"veil-ma-crossover","symbol":"BTC/USD",
  "timestamp_ms":1796027155000,"version":"0.1.0"}
  PASS: authorized invoke succeeded, signal=BUY (matches the local BTC/USD fixture)
  PASS: evaluate result contains no config fields
  (no fast_period / slow_period / vol_threshold_bps / min_confidence_bps /
  max_position_bps anywhere in the result)

[Step 7] Subscriber agent invokes store-config (expect 403 — self-only + not granted)
  HTTP 403 Forbidden (function_not_delegated):
  "did:t3n:3b10c3ff… not permitted to act on behalf of
   did:t3n:da8e2c09… for z:da8e2c09…:veil-strategy store-config"
  request_id: 1376a98c-cbcb-4d8d-89d1-a8824598a794
  PASS: delegated store-config refused with 403 — per-function scoping works

[Step 8] Creator revokes the grant; subscriber invokes again (expect 403)
  revoke: removeMemberDelegationGrants([{grantee: agent, contract_id: z:…}])
  delegation read-back grants: []
  HTTP 403 Forbidden (member_delegation_not_found):
  "did:t3n:3b10c3ff… not permitted to act on behalf of
   did:t3n:da8e2c09… for z:da8e2c09…:veil-strategy evaluate-strategy"
  request_id: 962ecd86-e2a8-472b-b883-9e977081405d
  PASS: revoked invoke rejected with 403
```

Result: PASSED — all steps behaved as specified, on live testnet

## Open recon question — ANSWERED

RECON_NOTES.md §14 asked whether a delegated `invoke()` to a third-party
tenant's contract also needs an org-delegation grant
(`OrgDataClient.setDelegation`) from the subscriber agent's org, or whether
the creator's member grant alone suffices. **Member grant alone sufficed**:
the subscriber org never held any org-delegation grant, and the granted
invoke (step 6) succeeded. The org edge was not exercised and is not
required for this path. The deny codes observed (`member_delegation_not_found`,
`function_not_delegated`) are the member edge's; no org-edge deny appeared.

## What this proves

- A real WASM contract is registered and live on T3N testnet (id 1221).
- Private config is sealed in the creator tenant (contract-only maps,
  self-only `store-config`); a subscriber cannot write it even while
  granted `evaluate-strategy`.
- Delegation is per-function, time-boxed (~90d default), and revocable;
  revocation takes effect immediately (read-back empty, invoke 403).
- The delegated result is minimized: signal + confidence + risk only,
  no private parameters leak to the subscriber.

Contract: `veil-strategy` v0.1.0. Strategy: EMA crossover with ATR volatility guard.
No private config value appears in this document.
