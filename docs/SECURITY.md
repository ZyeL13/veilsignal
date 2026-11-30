# VeilSignal — Security

Rules for handling VeilSignal secrets and private data. These rules are
enforced in code where possible (contract, simulator, server, tests) and
are process rules everywhere else.

## No-leak rules (private config)

The demo config below is public **in docs only, labelled as demo values**,
and must never be returned by the API or the contract:

- `strategy_id: "veil-ma-crossover"`, version `0.1.0`
- fast 9, slow 21, vol threshold 250 bps, min confidence 15 bps,
  max position 1000 bps

Rules:

1. **Config never leaves the creator tenant.** It lives only in the map
   `strategy-config` (ACL `readers/writers: {only:[contractId]}`) and is
   read only inside the creator's contract in the enclave.
2. **Config is stored only through the contract's self-only
   `store-config`.** Never via `maps.entrySet`, never keyed by a DID from
   the input — always `hex(calling_user_did())`.
3. **The contract never returns config, thresholds, or exact scores.**
   `evaluate-strategy` returns only `{signal, symbol, confidence_bucket,
   risk_class, vol_guard_triggered, strategy_id, version, execution_id,
   timestamp_ms, custom}`. Confidence is a bucket, not a number.
4. **No value in any log line, error, or `custom` label.** Contract errors
   are generic: `no strategy configured`, `invalid market data`,
   `insufficient data`, `unsupported symbol`, `invalid strategy
   configuration`, `execution failed`, `delegated calls cannot write
   configuration`. Host/KV error strings are never forwarded. `custom`
   labels carry only `{veil_op:"evaluate", signal}`.
5. **No config values in API responses.** `/api/config-status` returns
   only `{configured, version}`. The frontend shows config status without
   values. A leak test greps API responses for the demo config values (see
   `TESTING.md`).
6. **No config values in the frontend bundle.** Verified by build
   inspection: the bundle contains no config values (the demo config lives
   in the backend/simulator, not in `frontend/src`).
7. **No config values in `docs/PROOF.md`.** The PoC script prints the
   evaluate result (which contains no config fields) and asserts the result
   contains no config fields.
8. **Paper trading only.** No live orders, no live keys, no deposits. The
   paper portfolio starts at $10,000 simulated cash; BUY uses 10% of cash,
   SELL closes, HOLD does nothing. Every paper result is labelled
   `simulated: true`.

## Secret handling

- **Creator signing key** (ETH private key from the T3N claim page) and
  **subscriber agent API key** (`t3n_key_...`) are stored in the Secure
  Vault only — creator under `custom.terminal3`, subscriber agent key under
  `custom.terminal3-agent`. They are never pasted in chat, never written to
  a file, never put in an environment variable in a stored script, never
  logged, and never sent in any header except the one the provider reads
  (`X-T3N-Api-Key` for the agent key; the signing key is never sent in a
  header at all).
- **The vault cannot feed the SDK signer.** The SDK's local signer needs the
  raw creator key in the process environment at run time
  (`export T3N_API_KEY="..."` in the operator's own terminal). That is a
  known limitation of the live proof, not a reason to paste a key anywhere
  else. Never ask the user to paste a key in chat.
- **Agent key vs developer key are different kinds of key.** A claim-page
  key is an ETH private key for local SIWE signing; an agent API key
  (`t3n_key_...`) is issued once when an agent is created under an
  organisation and is the only credential `invoke()` accepts as
  `X-T3N-Api-Key`. Sending a developer key as `X-T3N-Api-Key` correctly
  returns 401. (Observed 2026-11-30: a second claim-page key stored as the
  agent credential 401'd on `whoami`; see `DEPLOYMENT.md`.)
- **Key rotation / compromise:** if an agent key is compromised, delete the
  agent (`client.deleteAgent` / dashboard) — keys stop authenticating
  immediately — then create a fresh agent and re-grant. If the creator
  signing key is compromised, the creator tenant is compromised; claim a
  new key and re-register.
- **`.env` files:** `.env.example` carries empty placeholders only. A real
  `.env` is gitignored and must never be committed, screenshotted, or
  pasted.
- **Error messages are key-safe.** The SDK deliberately drops the 403
  response body so a key can never leak through an error. VeilSignal code
  follows the same rule: errors carry status + fixed text only.

## Wire-name deviation (kebab-case, not snake_case)

SPEC.md lists the contract functions in snake_case (`store_config`,
`evaluate_strategy`, `get_public_metadata`, `get_execution_summary`,
`validate_subscription`, `forget_config`). **WIT identifiers forbid `_`**
(`wit-parser 0.243.0`: "invalid character in identifier '_'"), so the
exported on-the-wire names are **kebab-case**:

- `store-config`, `evaluate-strategy`, `get-public-metadata`,
  `get-execution-summary`, `validate-subscription`, `forget-config`

`wit-bindgen` maps them to the snake_case Rust methods in `src/lib.rs`.
This is a naming-only deviation; behavior matches SPEC.md. **Callers must
pass the kebab-case name as `function_name`** in `invoke()` /
`contracts.execute()`, and the grant `function` field in `fanOutGrant`
must use the kebab-case name too. The TS side (`src/t3/client.ts`,
`src/simulator.ts`, `scripts/prove-two-identity.mjs`, server grant/revoke
endpoints) already uses kebab-case, and all tests are green with it.

## Other verified deviations from the SPEC sketches

Documented in full in `src/t3/README.md`; the security-relevant ones:

- `fanOutGrant` base must NOT include `function` — the function list is a
  separate argument. Passing it inside the base is a type error.
- Per-function revoke exists as `removeMemberDelegationGrants` (surgical);
  the SPEC's guessed `member-delegation-update` full-document rewrite is
  the alternative, not the primary.
- `maps.list()` does NOT exist in SDK 5.44.1 — never use it.
- `getActivityLog` pages via the `before_seq` cursor (no `page` param).
- `discoverCheckDelegation` takes `contract`, not `contract_id`.
- A bare 403 from `invoke()` is ambiguous by design (no grant vs no
  credit). Disambiguate with `discoverCheckDelegation` + funding records,
  never by re-sending the call or by reading the (dropped) body.

## Reporting

- Do not report a live T3N result that was not observed. Local results are
  labelled LOCAL; testnet results require a run against testnet with keys
  set. `docs/PROOF.md` is regenerated by the PoC script with the mode in
  its header — never edit it by hand to claim a mode it did not run in.
- If a leak is found (config value in any response, log, bundle, or doc
  other than this file and SPEC.md's labelled demo values), stop, record
  exactly where it appeared, and fix the source before any further run.
