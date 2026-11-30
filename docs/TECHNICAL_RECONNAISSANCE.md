# VeilSignal — Technical Reconnaissance

Condensed from `RECON_NOTES.md` (full verbatim quotes, 14 sections, researched
2026-11-30). This file is the short version: every fact below was verified
against the official Terminal 3 docs or the installed SDK declarations
(`@terminal3/t3n-sdk@5.44.1`, `node_modules/@terminal3/t3n-sdk/dist/index.d.ts`,
6,542 lines). Nothing here was executed against live T3N.

Status: **verified against docs and installed SDK — NOT verified on T3N
testnet.** No T3N key had been claimed when this was written; live
verification is pending (see `DEPLOYMENT.md`).

## Sources

- Docs index: https://docs.terminal3.io/llms.txt
- Reference (single lookup table): https://docs.terminal3.io/developers/adk/reference
- Quickstart: https://docs.terminal3.io/developers/adk/get-started/quickstart
- Organisations: https://docs.terminal3.io/developers/adk/get-started/create-organisation
- Member delegation: https://docs.terminal3.io/developers/adk/get-started/member-delegation
- z-namespace: https://docs.terminal3.io/t3n/how-t3n-works/z-namespace
- Host API: https://docs.terminal3.io/t3n/how-t3n-works/host-api
- KV maps: https://docs.terminal3.io/developers/adk/tips/create-kv-maps
- Activity log: https://docs.terminal3.io/developers/adk/tips/get-activity-log
- Walkthrough (write / build / register / invoke contract):
  https://docs.terminal3.io/developers/adk/get-started/walkthrough/write-contract
  (and `build-contract`, `register-contract`, `invoke-contract` under the same
  path)
- Changelog: https://docs.terminal3.io/developers/adk/changelog
- Reference implementation: https://github.com/Terminal-3/agent-vault-starter
  (HEAD `1c133f9035ed92db793daef0ce464beb87608014`)
- Sibling micro-grant repo, live on testnet:
  https://github.com/catalysdrop/escrowlens (HEAD `d67ab1f`)

## 1. SDK version

- npm `latest` on 2026-11-30: `@terminal3/t3n-sdk` **5.44.1**.
- Docs-confirmed release: **5.44.0** with `testnet-v1.0.14` (changelog
  2026-11-29). npm is one patch ahead of the docs; no drift was found in the
  methods VeilSignal uses (verified against the installed `.d.ts`).
- Since 5.31.0 the stateless client is its own package,
  `@terminal3/t3n-client` (0.8.0 in the 5.44.0 release). `invoke`, the
  `discover*` reads, `parseContractResponse`, `NODE_URLS` and the `T3nError`
  family live there and are re-exported by the SDK under the same names, so
  imports from `@terminal3/t3n-sdk` are unchanged.
- Docs advice: do not pin an old version by habit — breaking grant-shape
  changes land in minor versions; `npm install @terminal3/t3n-sdk` with no
  version suffix is the recommended default.
- Breaking removal in 5.22.0: the legacy grant/agent-auth surface
  (`getAgentAuth`, `updateAgentAuth`, `revokeAgentAuthForOrg`,
  `OrgDataClient.setGrants/deleteGrants`, raw `agent-auth-update`, …) was
  removed, not deprecated — those calls now return `FunctionNotFound` on
  testnet. Only the delegation vocabulary remains.
- Testnet pinned contracts (changelog 2026-10-23, rev `3305a95`):
  `tee:user` 5.0.8, `tee:authorisations` 4.0.8, `tee:org-data` 4.1.4,
  `tee:organisation` 2.1.0, `tee:session` 3.10.0. (2026-11-27 update:
  `tee:organisation` 2.5.0, `tee:org-data` 4.3.0, `tee:admin` 3.4.5.)

## 2. Authentication and DID lifecycle

1. Claim a key + test credits at https://www.terminal3.io/claim-page —
   self-serve, no approval, sign in with work email; the key is shown **once**.
2. `npm install @terminal3/t3n-sdk tsx` (project must be `"type": "module"`).
3. Key via env var only (`export T3N_API_KEY=...`), never in a file.

Flow (Quickstart): `setEnvironment("testnet")` → `loadWasmComponent()` (all
crypto runs inside the WASM component) → `eth_get_address(key)` →
`new T3nClient({ trustAnchor: await resolveTrustAnchor("testnet"),
wasmComponent, handlers: { EthSign: metamask_sign(address, undefined, key) } })`
→ `handshake()` → `authenticate(createEthAuthInput(address))` → `did.value`.

Rules:

- `trustAnchor` is required — `T3nClient` throws immediately without it. The
  only other valid value is `{ unsafe_trust_server: true }`, for local dev
  nodes only.
- Never hardcode or derive the tenant DID — it is not related to the wallet
  address, just an opaque ID assigned on first sign-in. Always read it back
  from the session. DID shape: `did:t3n:<40 hex>`.
- Auth is SIWE-style (Ethereum key signs a login challenge); `T3nClient`
  handles the encrypted session, SIWE auth, and `execute` transport.
- Tenant client: `new TenantClient({ t3n, tenantDid, environment, baseUrl })`
  — a config object, not `(client, did)`. Sub-namespaces: `tenant` / `maps` /
  `contracts` / `token`. `me()` lives on `tenant.tenant`, not `tenant`.

## 3. Organisations and agents (required even solo)

- "Even working alone, you need an organisation to create agents and fund
  them. Your tenant, contracts and maps stay exactly where they are."
- "Agents pay for their own calls. When an agent calls a contract for you,
  the agent's own credit balance is charged — not yours, and not your
  tenant's. A new agent starts at zero."
- "Only an organisation admin can create an agent or move credit to one…
  There is no individual-only path."
- A new organisation's own balance is **zero**; fund agents from the admin's
  own balance, not the org's (`--initial-credits` funds from the org balance
  and fails on a fresh org).
- Credits are base units: 1 credit = 1,000,000. Walkthrough funds 5 credits
  (`--amount 5000000`); "Flight Booking needs at least 300 credits."
- `apiKey` is shown once — "it is the agent's only credential and cannot be
  recovered." There is currently no call that shows an agent's balance.
- CLI: `t3n org create`, `t3n agent create --org <ORG_DID>`,
  `t3n agent fund --agent <AGENT_DID> --amount 5000000`,
  `t3n token balance`. SDK equivalents: `createOrganisation(name)`,
  `createAgent(orgDid, name)`, `fundAgent(agentDid, amount)`,
  `createService(orgDid, name)` (backend identity, own DID kind).
- Creating an organisation is **not idempotent** — every call makes a new
  one; guard with an `ORG_DID` env var.

## 4. z-namespace and cross-tenant rules

- Canonical name: `z:<tid>:<tail>` where `<tid>` is the 40-hex suffix of the
  tenant DID. Never include `z:<tid>:` yourself — pass only the local `tail`.
- Tail regex: `/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}$/`, no `/`.
- Hardware-level isolation: "The cluster enforces one rule at hardware level:
  a contract can only read or write maps whose prefix matches its own
  `<tid>`. There is no ACL misconfiguration that can break this — the check
  runs inside the TDX enclave at every transaction."
- Cross-tenant access is possible only by deliberate policy, never by
  accident: "Public visibility does not automatically let another tenant
  contract read through the authenticated contract path. Cross-tenant
  contract reads still require an explicit grant."
- ACLs gate contracts, not the owner: a map's `readers`/`writers` gate
  contracts; the owning tenant can always write directly through the
  authenticated control plane (`tenant.executeControl("map-entry-set", …)`),
  so a "contract-only" map is **not tamper-proof against its own owner**.
- Public maps: `z:<tid>:public:<tail>` + `visibility: "public"`,
  world-readable via `/api/dev/public-kv/<tid>/<tail>`. Never put PII there.

Consequence for VeilSignal: a subscriber's contract can NEVER directly read
the creator's `strategy-config` map. The sanctioned cross-tenant path is
**delegation**: the subscriber's agent invokes the **creator's own
contract** (which lives in the creator's namespace and reads the creator's
map), acting on behalf of the creator via `pii_did`. The contract keys data
by `calling_user_did()` (the creator), never by a DID from the input.

## 5. Private tenant KV maps

```ts
await tenant.maps.create({
  tail: "secrets",
  visibility: "private",
  writers: { only: [contractId] },
  readers: { only: [contractId] },  // REQUIRED
});
```

- `readers` **must** be set explicitly — the KV governor defaults to
  **deny**, so leaving it off makes the contract's own reads fail with
  `AccessDenied`.
- `readers`/`writers` are `ReaderSet`/`WriterSet`: `"all" | { only: number[] }`
  (numeric contract ids).
- Creating a map that already exists throws `map already exists`; on
  re-deploy, catch that and call `tenant.maps.update(tail, { readers,
  writers })` with the new `contractId`.
- Inside the contract, kv-store calls take the FULL `z:<tid>:<map>` name,
  built at runtime by hex-encoding `tenant_context::tenant_did()`. The map
  must exist before the contract reads or writes it.
- `maps.list()` does **NOT** exist in SDK 5.44.1 — `TenantMapsNamespace`
  exposes only `create / update / delete / entrySet / entryGet / getStatus`
  (verified in the installed `.d.ts`; see `src/t3/README.md`).

## 6. WASM contract: write / build / register / invoke

- A TEE contract is a Rust crate compiled to a WASM **component**. It exports
  functions through a `contracts` WIT interface and imports only the host
  capabilities it needs — the imports are the contract's entire capability
  set; there is no separate manifest.
- Vendored host interfaces for the public testnet: `host:interfaces@2.4.0`
  and `host:tenant@2.0.0` under `wit/deps/`.
- Canonical shape (vault starter): `store` (self only) / `check` (self or
  granted agent, answers rules with true/false) / `forget` (self only).
- Export functions on the `contracts` interface. Each takes `generic-input`
  (`{ input, user-profile, context }`, all `option<list<u8>>`) and returns
  `result<list<u8>, string>` — JSON bytes on success, an error string on
  failure. There is **no** `dispatch` function and **no** `ContractError`
  enum.
- Caller identification via `host:tenant/tenant-context`:
  `calling_user_did()` is the customer on a delegated call (the `pii_did`
  the agent named, accepted only if that customer granted it) and the caller
  on a self call; `authenticated_did()` is the agent; `is_delegated()` is
  `false` on self calls, `true` on delegated calls.
- "Return answers, not values, and never put a value in a log line, an error
  or a `custom` label." "Key a customer's data by `calling_user_did()`,
  never by a DID taken from the input."
- Time inside WASM: `cluster_timestamp_secs()` — the cluster's agreed time.
- "With no `http` import, nothing this contract holds can be sent anywhere —
  the host refuses to load a contract that imports an interface its world
  doesn't provide."
- Build: `rustup target add wasm32-wasip2` then
  `cargo build --target wasm32-wasip2 --release` with
  `[lib] crate-type = ["cdylib", "lib"]` — plain cargo emits a component;
  `cargo-component` is not required. `cargo install wasm-tools` is optional
  for inspecting the component.
- Register: `tenant.contracts.register({ tail, version, wasm })` →
  `{ name: "z:<tid>:<tail>", contract_id }`. "Keep the `contract_id` it
  prints. T3N returns it only from `register`, and there's no call to look
  it up later." (`tenant.contracts.versions(tail)` exists since SDK 5.34.0
  but its rows do not list `contract_id` in the documented shape.)
- Re-registering the same or a lower version fails
  ("`version <x> is not higher than current version <y>`"); version must
  increase per re-registration.
- Registration does not run code, create maps, or grant anyone access — it
  only stores the component and records the versioned entry.
- Session invoke (self): `t3n.executeAndDecode({ contract_id, contract_version,
  function_name, input })` on the base `T3nClient`, or the raw variant
  `tenant.contracts.execute(tail, { version, functionName, input })` — input
  is the plain object; a JSON string double-encodes and the contract rejects
  it. `getContractVersion(nodeUrl, contractId)` looks up the current
  registered version.
- A self call needs no grant. A self-grant matters only for egress (it is
  where a self call's `allowed_hosts` come from).

## 7. Member delegation — the authorization model

Delegation is the closest equivalent to OAuth: a scoped, revocable grant a
user hands to an agent. Authenticating proves the agent's identity; it does
**not** grant permission to call anything. The **data owner** (not the agent,
not the developer) must explicitly grant the agent access.

Grant fields (all snake_case on the wire — camelCase keys are rejected, not
silently dropped):

| Field | Required | Meaning |
|---|---|---|
| `grantee` | yes | The principal — an agent's DID, or the member's own for a self-grant. |
| `contract_id` | yes | The target contract, named exactly. `"*"` authorises only the core-allowlist contracts, never a tenant contract. |
| `function` | yes | The single WIT function conferred, or `"*"` for every function on that contract. One function per grant row. |
| `scopes` | yes | Data scope paths as `{ path, access }` entries; `access` verbs are `"read" \| "write" \| "delete"` — only `"read"` is currently enforced. Build read-only lists with `readOnlyScopes(paths)`. |
| `version_req` | no | Semver requirement on the contract version; omitted matches any. |
| `allowed_hosts` | no | Egress hosts the grant lets the contract reach; omitted means none (outbound calls fail `host/http.egress_denied`). |
| `window` | no | Validity time-box `{ valid_from_secs, valid_until_secs }`; an omitted upper bound is capped by the operator, not left open. |

Grant / revoke calls (SDK):

```ts
await userClient.updateMemberDelegation(
  fanOutGrant({ grantee: agentDid, contract_id: contractName,
                scopes: [], allowed_hosts: [] }, ["check"]),
);
```

- `updateMemberDelegation` read-merge-writes, so grants already given to
  other agents survive. One grant confers exactly one `function`.
- Grants **expire after 90 days** by default.
- Read-back: `getMemberDelegation()` returns the caller's own delegation
  policy. Raw `member-delegation-update` **replaces the member's entire
  delegation document** — a write omitting other grants drops them, and
  `grants: []` revokes all; the same applies to the document-level
  `discover_dids` field.
- Per-function revoke in 5.44.1: `removeMemberDelegationGrants([{ grantee,
  contract_id }])` dispatches `member-delegation-remove-grants` (surgical;
  verified in the installed `.d.ts` — see `src/t3/README.md` deviation 2).
  Org-wide revoke: `revokeMemberDelegationForOrg(orgTid)`.
- **Org delegation — the second edge:** an organisation admin grants
  authority over the org's contracts via `OrgDataClient.setDelegation`. A
  call on the delegated path needs **both** edges to permit it; they are
  enforced separately, so a missing org grant and a missing member grant fail
  in different places. An org grant carries less: only `function` and
  `scopes` — `version_req`, `allowed_hosts` and `window` are rejected on
  that edge. `checkDelegation()` reports which edge is missing; grant kinds
  are `member_delegation` / `org_delegation`, deny codes
  `member_delegation_not_found` / `_expired` / `_not_yet_valid`.

## 8. Stateless invocation as the agent — `invoke()`

- `invoke()` posts once to `POST /api/invoke` and authenticates by a single
  credential — an org-owned agent's opaque API key (`t3n_key_<key-id>.<secret>`,
  sent verbatim as `X-T3N-Api-Key`) — with no handshake, no `Session-Id`, no
  session state. The node derives the acting agent DID from the credential
  per call and runs the same execution pipeline as the session `execute`
  path, returning the contract's decoded result directly.
- `pii_did` on the request is the delegated-call target — set it to act on
  behalf of another org member; omit it for a self call.
- Inside the enclave, `calling_user_did` is the customer and
  `authenticated_did` is the agent. The node accepts the call only because
  the customer granted this agent the function on this contract.
- "The agent paid for that call, not you. The node charges the authenticated
  caller — the agent."
- Keyed discovery reads (same `{ apiKey }` credential, `POST /api/discover`,
  no session): `discoverWhoami` (resolves the DID the credential maps to;
  `WhoamiResult` carries `did`, `organisations`, `owner`),
  `discoverListContracts`, `discoverCheckDelegation` (pre-flight the grant
  before invoking), `discoverDescribeContract`, `discoverDescribeFunction`.

### Refusal behavior (403 `function_not_delegated`)

- An agent with no grant for that function is refused before the contract
  runs: the node's reason is
  `Forbidden (function_not_delegated): <agent> not permitted to act on behalf
  of <member> …`, and `invoke()` surfaces it as an `InvokeError` with status
  `403` — the SDK drops the body.
- The walkthrough's negative test: `store` refused with
  `invoke request failed: server returned HTTP 403`. Had the customer granted
  `store` by mistake, the contract would still refuse it: `store` rejects
  every delegated call.
- **403 is ambiguous by design**: an agent that has run out of credit gets
  the same bare 403 from `invoke()`. Distinguish via
  `discoverCheckDelegation` + funding records, not via the error body.

## 9. Usage metrics and audit logs

- `client.getActivityLog(opts?)` returns one page of the organisation's
  agent-activity audit trail — every audited contract dispatch (actor,
  on-behalf-of, contract, function, outcome), reconstructed from the
  cluster's append-only, tamper-evident ledger. Scope is resolved server-side
  from the session DID; an admin sees every member's activity, others see
  only their own + their agents'.
- Paging: `before_seq` cursor until `next_seq` is `null` — never stop on a
  short or empty page. `limit` is clamped server-side 1–1000 (default 200).
  Rows are newest first; sort by `seq_no`, not `timestamp_ms` (per-node
  clock skew).
- Each `ActivityEntry`: `seq_no`, `hash` (hex SHA-256, read-time tamper
  evidence), `timestamp_ms`, `caller_type` (`"agent" | "service" |
  "human"`), `actor`, `on_behalf_of` (never null; equals actor on self
  calls), `org`, `contract`, `function`, `outcome` (`"success" | "denied" |
  "error"`), optional `roles`, `origin`, `custom` (labels).
- Contracts can attach labels by returning a top-level `custom` object in
  the JSON response (keys 1–32 chars `[a-z0-9_.-]`, values strings ≤128
  bytes, max 16 labels; extras dropped in key order). The node lifts
  `custom` off the response, stores the labels, and returns the rest
  without `custom`. "The entry is permanent and visible to the
  organization's admins, so keep personal data out of labels."
- `getAuditEvents()` is different: it returns the caller's **own** audit
  trail, PII included; `getActivityLog()` returns metadata only (no call
  arguments or payloads).
- Usage reports: `getOrgUsageReport` (signed per-org report; caller must
  admin the org or the contract refuses with `not_org_admin`),
  `getOrgWorkflowExecutionsForWindow`, `getOrgActivityCountForWindow`.
  `tenant.setDefaultQuotas` / `updateQuotas` set org default / per-agent
  quotas (no numeric defaults published in the docs pages read).
- Quotas / limits found: 1 credit = 1,000,000 base units; agents and orgs
  start at 0; only a cluster operator can fund an org's own balance; "Your
  own calls are metered too: registering, storing, granting, and the session
  calls each run of `quickstart.ts` makes all come out of your balance."
  HTTP from a contract: 30s timeout, 10 MiB response cap. KV scan: 256 MiB
  rows cap per scan. Grants expire after 90 days by default. Contract size
  cap: **not numerically published**.
- Error taxonomy (testnet-v1.0.14): stable `reason` codes —
  `RpcError.reason` / `InvokeError.reason`; `z:`-contract codes include
  `contract_not_registered`, `map_access_denied`, `fuel_exhausted`; every
  500 carries `internal_fault`. Branch on `reason`, not on message text.
  Contracts can attach their own code by prefixing errors with
  `T3N_ERROR[<code>]: ` → `reason: "contract:<code>"`.

## 10. Host interfaces available to contracts

Capabilities are determined entirely by which interfaces a contract imports
in its `world.wit` — there is no separate manifest.

| Interface | Status / gating |
|---|---|
| `http` | Available; per-contract egress allowlist. 30s timeout, 10 MiB cap. No PII inline. Hosts resolving only to private/loopback/cloud-metadata addresses still refused. |
| `http-with-placeholders` | Available; egress allowlist + per-contract `placeholder_allowlist`. |
| `kv-store` | Available. "Namespace is bound to the contract; no cross-contract reads." `scan` cap 256 MiB rows; `scan-keys` added in `host:interfaces@2.5.0`. |
| `tenant` (`tenant-context`) | Available. `tenant_did()`, `calling_user_did()`, `authenticated_did()`, `is_delegated()`, `cluster_timestamp_secs()`. |
| `logging` | Available. |
| `outbox` | Tenant contracts can import it only where the operator has opted in; at `testnet-v1.0.13` the default tenant list does NOT include it. No self-serve way to enable. |
| `contracts-call` | **Operator-gated, default-deny** per-pair `(caller, target)` allowlist. Refuses every call with `not-allowlisted` until an operator adds the row. No self-serve way to enable. **Not a viable cross-tenant path for VeilSignal.** |
| `signing` | Listed as "coming soon" in the reference; detailed in the host-api table but gated "Coming soon". |
| `vp` | Coming soon. |
| `ap2` (`ap2/mandate`) | **Removed** in `testnet-v1.0.10` — a contract that still imports it fails to instantiate. |

For VeilSignal the contract needs only the `tenant-base` world —
`tenant-context` + `logging` + `kv-store`. No `http` import: sealed config
can never leave the enclave through the contract. Market data arrives as
validated call input instead of a live fetch.

## 11. Sibling reference: EscrowLens (same micro-grant, LIVE on T3)

Repo: https://github.com/catalysdrop/escrowlens (HEAD `d67ab1f`) — "Trust
scores for AI agents… with the scoring policy sealed inside a Terminal 3
TEE contract." Same micro-grant (DoraHacks, closes 24 Dec 2026). Directly
analogous: private policy in a tenant map + TEE contract answers yes/no +
score band; the agent never sees the policy.

Live evidence from its README (Phase 2, 24–25 Nov 2026):

- TEE contract registered: `z:11d4bb95e448f0096778ed4f92d00d1cd969d722:escrow-trust`,
  contract_id **1150**, v0.1.0 (WASM 202,440 bytes, sha256
  `d6121975cc4061151e94b4739ac4b35b3ec4818422893b8bb6fbadffb24c3462`).
- Org `EscrowLens` (`did:t3n:4d2fe40c9f93f736474f5f45f606af876947b3c1`),
  tenant `did:t3n:11d4bb95e448f0096778ed4f92d00d1cd969d722`.
- Policy map `trust-policies` (readers/writers: contract 1150 only); stored
  policy: min_score 60, max_dispute_rate_bps 2000, require_delivery true.
- "A live `check` on the ghost agent inside the TEE returns **6.9 / D,
  acceptable: false — identical to the local scorer**."

Reusable pitfalls from that repo:

1. `TenantClient` takes a config object, not `(client, did)`.
2. `contracts.register({ tail, version, wasm })` → `{ name, contract_id }`.
3. `contracts.execute` input is the plain OBJECT — a JSON string
   double-encodes and the contract rejects it.
4. Omitting `readers` on a map defaults to deny-all.
5. Policy must be stored through the contract's `store` export, NOT via
   `maps.entrySet` — the contract reads the policy under the caller's DID
   hex as key.
6. History/config fields are snake_case to match the Rust struct
   (`deny_unknown_fields`); convert camelCase→snake_case client-side.
7. Sandbox fetch quirk (their environment): Node's `fetch` failed on
   `POST /api/rpc` through the egress proxy; they set `globalThis.fetch` to
   a curl-backed transport before connecting. WASM upload goes as FormData.
8. "An **agent** making calls on its own needs its **own** key and its
   **own** test credits — do not reuse the developer's key."
9. Their `checkAgent()` uses the **session** `tenant.contracts.execute` path
   (owner calling own contract), NOT the delegated `invoke()` + `pii_did`
   path — the delegation leg is the documented walkthrough pattern (§7),
   not demonstrated in that repo.

## 12. VeilSignal mapping — the supported path

1. Creator claims a key → `did:t3n:…` (tenant), creates an org, registers
   contract `veil-strategy` (generic interpreter: `store-config` /
   `evaluate-strategy` / `get-public-metadata` / `forget-config` — mirroring
   vault `store`/`check`/`forget`).
2. Creator creates private map `strategy-config` with
   `readers`/`writers: { only: [contractId] }`.
3. Creator stores config **through the contract's self-only `store-config`**
   (keyed by `hex(calling_user_did())`), never via `entrySet`.
4. Subscriber: own key → own DID; subscriber's agent (org-owned, own API
   key, funded with credits) is granted **one function** by the creator:
   `updateMemberDelegation(fanOutGrant({ grantee: subscriberAgentDid,
   contract_id: "z:<creator-tid>:veil-strategy", scopes: [],
   allowed_hosts: [] }, ["evaluate-strategy"]))`. Grants expire after 90
   days by default.
5. Subscriber agent calls `invoke({ baseUrl, apiKey, request: {
   contract_id, contract_version, function_name: "evaluate-strategy",
   pii_did: creatorDid, input: { symbol, candles } } })`.
6. Contract: `is_delegated()` true → `calling_user_did()` = creator → reads
   creator's sealed config → evaluates → returns the minimized result only.
7. Negative tests: ungranted function → HTTP 403 `InvokeError`
   (`function_not_delegated`); revoked grant → same 403; `store-config` via
   delegation → contract refuses (`is_delegated()`).
8. Audit: `client.getActivityLog({ limit, custom: { veil_op: "evaluate" } })`
   + contract-returned `custom` labels; usage via `getOrgUsageReport` /
   `getOrgWorkflowExecutionsForWindow` / `getOrgActivityCountForWindow`.
9. Contract world: `tenant-base` only. No `http` import in v1 — market data
   arrives as validated call input.

**Not the path:** contract-to-contract cross-tenant calls via
`contracts-call` (operator-gated, no self-serve enablement); direct
cross-tenant KV reads (hardware-denied); a local auth table (forbidden by
the brief — delegation must be the real `member-delegation-update` /
`invoke()` flow).

## 13. Open questions

Status of each as of 2026-11-30 (docs + installed `.d.ts` only — none has
been tested live):

1. **Org edge for third-party tenant contracts — OPEN, must be tested
   empirically.** Does a delegated `invoke()` to another tenant's `z:`
   contract require the subscriber agent's org to also hold an org-delegation
   grant (`OrgDataClient.setDelegation`), or is the creator's member grant
   sufficient? The docs describe both edges but the walkthrough only
   exercises member + same-org. Test with two separate keys/orgs.
2. **Test-credit amount at the claim page — OPEN.** Not published in the
   docs read; per-call metering for session vs `invoke()` calls is also
   unpublished.
3. **WASM registration size cap — OPEN.** Numeric value not published;
   EscrowLens registered a 202,440-byte artifact successfully. VeilSignal's
   artifact is 198,935 bytes, below that proven size.
4. **Recovering a lost `contract_id` — OPEN.** `tenant.contracts.versions(tail)`
   rows do not document `contract_id`; confirm whether any SDK call can
   recover it, or whether it must be persisted at register time. VeilSignal
   persists it (see `DEPLOYMENT.md`).
5. **Per-function revoke — RESOLVED in `.d.ts`.**
   `removeMemberDelegationGrants([{ grantee, contract_id }])` dispatches
   `member-delegation-remove-grants` (surgical). Not yet run live.
6. **`tenant.maps.list()` — RESOLVED: does not exist in 5.44.1.** Do not
   use it; use `maps.getStatus()` / try-create-catch-update.
7. **SDK 5.44.1 vs docs-confirmed 5.44.0 — RESOLVED (no drift found).**
   The methods VeilSignal uses match the installed `.d.ts`.
8. **Quota APIs — OPEN.** `setDefaultQuotas` / `updateQuotas` shape and
   defaults are not in the docs pages read; verify in `.d.ts` before use.
9. **`signing` host interface — not needed for v1.** Maturity "coming soon".
10. **Grant `scopes` for VeilSignal — OPEN, expected `[]`.** The walkthrough
    uses `scopes: []` because the vault reads only its own map; docs imply
    the map ACL, not the grant scope, governs KV reads. Confirm live.
11. **403 ambiguity — KNOWN, by design.** Insufficient agent credit and
    missing grant both surface as a bare 403 via `invoke()`; disambiguate
    via `discoverCheckDelegation` + funding state.
12. **`discoverCheckDelegation` params — RESOLVED in `.d.ts`.** Signature is
    `discoverCheckDelegation(opts, { contract, pii_did, functions, scopes })`
    — the field is `contract`, NOT `contract_id`. Not yet run live.
