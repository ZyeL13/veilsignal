# VeilSignal — Terminal 3 Recon Notes

Research date: **2026-11-30** (docs crawled 2026-11-30 07:09–07:10 UTC).
Sources: official docs only, plus one live sibling micro-grant repo.
**No API key was claimed, no account created, nothing executed against T3N.**
All quotes below are verbatim from the cited pages.

Docs index: https://docs.terminal3.io/llms.txt
Reference (single lookup table): https://docs.terminal3.io/developers/adk/reference

---

## 1. Verified SDK version

- **Latest on npm (checked 2026-11-30): `@terminal3/t3n-sdk` 5.44.1** (`latest` dist-tag).
- **Docs-confirmed release: 5.44.0 with `testnet-v1.0.14`** (changelog 2026-11-29):
  > "Confirmed against the `testnet-v1.0.14` release (SDK `5.44.0`)"
  > "`@terminal3/t3n-sdk` moved from 5.43.0 to **5.44.0** in this release (`@terminal3/t3n-client` 0.8.0)."
- **Stateless client split (since 5.31.0 / `testnet-v1.0.12`):**
  > "The stateless client is its own package since `@terminal3/t3n-sdk` 5.31.0 (`testnet-v1.0.12`). `invoke`, the `discover*` reads, `parseContractResponse`, the token-unit helpers, `NODE_URLS` / `Environment` and the `T3nError` family now live in `@terminal3/t3n-client`, which `@terminal3/t3n-sdk` depends on at runtime and re-exports under the **same names** — imports from `@terminal3/t3n-sdk` are unchanged."
- Docs' own advice (Quickstart): **do not pin an old version by habit** — "breaking grant-shape and other changes land in minor versions"; `npm install @terminal3/t3n-sdk` with no version suffix is the recommended default. Pin only deliberately.
- **Breaking removal in 5.22.0 / `testnet-v1.0.12`:** legacy grant/agent-auth surface removed, not deprecated. `getAgentAuth`, `updateAgentAuth`, `agentAuthUpdate`, `revokeAgentAuthForOrg`, `OrgDataClient.setGrants/deleteGrants/grantsGet/removeMemberGrants`, and raw function names `agent-auth-update`, `org-policy-set-grants`, etc. now return `FunctionNotFound` on testnet. Only the delegation vocabulary remains.
- Testnet pinned contracts (rev `3305a95`, per changelog 2026-10-23): `tee:user` 5.0.8, `tee:authorisations` 4.0.8, `tee:org-data` 4.1.4, `tee:organisation` 2.1.0, `tee:session` 3.10.0. (Changelog 2026-11-27: `tee:organisation` 2.5.0, `tee:org-data` 4.3.0, `tee:admin` 3.4.5 served from `/api/contracts/current`.)

---

## 2. Authentication & DID lifecycle (verified)

Source: https://docs.terminal3.io/developers/adk/get-started/quickstart

1. Claim a key + test credits at https://www.terminal3.io/claim-page — "self-serve, no approval", sign in with work email; key shown **once**.
2. `npm install @terminal3/t3n-sdk tsx` (project must be `"type": "module"` — top-level await).
3. Key via env var only (`export T3N_API_KEY=...`), never in a file.

```ts
import { T3nClient, setEnvironment, loadWasmComponent, resolveTrustAnchor,
  eth_get_address, metamask_sign, createEthAuthInput } from "@terminal3/t3n-sdk";

setEnvironment("testnet"); // public SDK defaults to testnet; "sandbox" is an alias of "testnet"
const wasmComponent = await loadWasmComponent(); // all crypto runs inside this component
const address = eth_get_address(T3N_API_KEY);
const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor("testnet"),
  wasmComponent,
  handlers: { EthSign: metamask_sign(address, undefined, T3N_API_KEY) },
});
await t3n.handshake();
const did = await t3n.authenticate(createEthAuthInput(address));
const tenantDid = did.value; // did:t3n:... — reuse this exact variable everywhere
```

Key rules (verbatim):
- "`trustAnchor` is required — `T3nClient` throws immediately if it's missing." Only other valid value is `{ unsafe_trust_server: true }`, for local dev nodes only.
- "Never hardcode or derive your tenant DID — it's not related to your wallet address, just an opaque ID the platform assigns on first sign-in. Always read it back from the session."
- DID shape: `did:t3n:<40 hex>`. "Always read `did.value` rather than constructing it yourself."
- Auth is SIWE-style (Ethereum key signs login challenge); `T3nClient` handles "the encrypted session, SIWE auth, and `execute` transport".

Tenant management client (https://docs.terminal3.io/developers/adk/get-started/prerequisites/set-up-dev-env):

```ts
import { TenantClient, getNodeUrl } from "@terminal3/t3n-sdk";
const tenant = new TenantClient({ t3n, baseUrl: getNodeUrl(), tenantDid });
await tenant.tenant.me(); // throws if something's wrong
```

> "`me()` lives on `tenant.tenant`, not `tenant` directly. `TenantClient` exposes `tenant`/`maps`/`contracts`/`token` as sub-namespaces."
> "The DID must equal the one admitted as a tenant in `idx:_tenants`."

---

## 3. Organisation & agents (required even solo)

Source: https://docs.terminal3.io/developers/adk/get-started/create-organisation

- "Even working alone, you need an organisation to create agents and fund them. Your tenant, contracts and maps stay exactly where they are."
- "Agents pay for their own calls. When an agent calls a contract for you, the agent's own credit balance is charged — not yours, and not your tenant's. A new agent starts at zero."
- "Only an organisation admin can create an agent or move credit to one… There is no individual-only path."
- "A new organisation's own balance is **zero**… you won't fund agents from it."

```bash
npx -p @terminal3/t3n-sdk t3n org create --name "My Project" --env testnet --json
# { "organisationDid": "did:t3n:0a1b2c...", "name": "My Project" }
npx -p @terminal3/t3n-sdk t3n agent create --org "$ORG_DID" --name "Vault Checker" --env testnet --json
# { "agentDid": "did:t3n:1a2b3c...", "apiKey": "t3n_key_43c0...", "keyId": "43c0...", ... }
npx -p @terminal3/t3n-sdk t3n agent fund --agent "$AGENT_DID" --amount 5000000 --note "initial credit" --env testnet
```

- **Credits are base units: 1 credit = 1,000,000.** `toBaseUnits(5)` = 5 credits. Walkthrough funds 5 credits; "Flight Booking needs at least 300 credits."
- "Leave out `--initial-credits` / `initialCredits`. It funds the agent from the **organisation's** balance, which is zero, so creation fails. Fund it from your own balance in the next step instead."
- "`apiKey` is shown once… it is the agent's only credential and cannot be recovered."
- "There is currently no call that shows you an *agent's* balance, and `getUsage()` doesn't list funding transfers, so keep track of what you've funded."
- Balance check: `formatTokens((await t3n.getBalance()).available)`; CLI: `t3n token balance --env testnet`.
- SDK equivalents: `client.createOrganisation(name)` → `Did`; `client.createAgent(orgDid, name, options?)` (options.initialCredits pre-funds from org balance); `client.fundAgent(agentDid, amount, options?)` → `{ seqNo }`; `client.createService(orgDid, name, options?)` → `{ serviceDid, apiKey, keyId }` (backend identity, own DID kind, no public card, activity rows carry `caller_type: "service"`; needs `tee:organisation/contracts` ≥ 2.5.0, SDK 5.43.0); `client.deleteAgent(orgDid, agentDid)` (keys stop authenticating immediately).
- Creating an organisation is **not idempotent** — every call makes a new one; guard with `ORG_DID` env.

---

## 4. z-namespace & cross-tenant rules

Sources: https://docs.terminal3.io/t3n/how-t3n-works/z-namespace and https://docs.terminal3.io/developers/adk/get-started/walkthrough/what-is-z-namespace

- Canonical name: `z:<tid>:<tail>` where `<tid>` is the 40-hex suffix of the tenant DID.
  > "Never include `z:<tid>:` yourself — pass only the local `tail`." (Reference table.)
- Tail regex: `/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}$/` — no `/`. Docs warn to keep tails short: "a handful of teams have hit unexpectedly-strict length limits further down the pipeline when using long tails."
- **Hardware-level isolation:**
  > "The cluster enforces one rule at hardware level: a contract can only read or write maps whose prefix matches its own `<tid>`. There is no ACL misconfiguration that can break this — the check runs inside the TDX enclave at every transaction."
  > "`z:<other-tid>:anything ← DENIED (cross-tenant isolation enforced at every KV op)`"
- **But deliberate cross-tenant access is possible by policy:**
  > "Cross-tenant access is denied unless the map owner explicitly grants another tenant contract access… cross-tenant access is possible by deliberate policy, but not by accident."
  > "Public visibility does not automatically let another tenant contract read through the authenticated contract path. Cross-tenant contract reads still require an explicit grant."
- **ACLs gate contracts, not the owner:**
  > "`writers`/`readers` gate your contracts, not you… as the tenant that owns a map, you can always write or delete its entries directly through the authenticated control plane — e.g. `tenant.executeControl("map-entry-set", …)` — regardless of a `writers: { only: [...] }` grant… So a 'contract-only' map is **not tamper-proof against its own owner**."
- Public maps: `z:<tid>:public:<tail>` + `visibility: "public"`, world-readable via `/api/dev/public-kv/<tid>/<tail>`. "Never put PII here."
- Tenant contracts cannot directly read the T3N `users` system map.

**Consequence for VeilSignal:** a subscriber's contract can NEVER directly read the creator's `z:<creator-tid>:strategy-config` map. The sanctioned cross-tenant path is *delegation*: the subscriber's agent invokes the **creator's own contract** (which lives in the creator's namespace and reads the creator's map), acting on behalf of the creator via `pii_did`. The contract keys data by `calling_user_did()` (the creator), never by a DID from the input.

---

## 5. Private tenant KV maps — exact shape

Source: https://docs.terminal3.io/developers/adk/tips/create-kv-maps

```ts
await tenant.maps.create({
  tail: "secrets",
  visibility: "private",
  writers: { only: [contractId] },
  readers: { only: [contractId] },  // REQUIRED
});
```

- "`readers` **must** be set explicitly — the KV governor defaults to **deny**, so leaving it off makes the contract's own reads fail with `AccessDenied`."
- "Creating a map that already exists throws `map already exists`. When you re-deploy, catch that and call `tenant.maps.update(tail, { readers, writers })` with the new `contractId` instead."
- Visibility: `"private"` — "only your contracts can access this map (default, use it for everything sensitive)"; `"public"` — world-readable, tail must start with `public:`.
- `readers`/`writers` are `ReaderSet`/`WriterSet`: `"all" | { only: number[] }` (numeric contract ids). Confirmed by escrowlens (see §10).
- Owner can always write directly via control plane (`tenant.executeControl("map-entry-set", …)`) even on a contract-only map — that is how API keys are seeded.
- Other map methods: `tenant.maps.update(...)`, `tenant.maps.delete(tail)`, `tenant.maps.entrySet(...)`, `tenant.maps.entryGet(...)`, `tenant.maps.getStatus(...)`, `tenant.maps.list()` (used by escrowlens; not in the reference table — verify against `.d.ts` before relying on it).

**Inside the contract, kv-store calls take the FULL `z:<tid>:<map>` name**, built at runtime by hex-encoding `tenant_context::tenant_did()` (raw bytes). "The map must exist before the contract reads or writes it."

---

## 6. WASM contract: write / build / register / invoke

### Write (WIT world)

Source: https://docs.terminal3.io/developers/adk/get-started/walkthrough/write-contract
Reference implementation to clone, not hand-type: **https://github.com/Terminal-3/agent-vault-starter** (verified live: `git ls-remote` → HEAD `1c133f9035ed92db793daef0ce464beb87608014`).

- "A TEE contract is a Rust crate compiled to a WASM **component**. It exports its functions through a `contracts` WIT interface and imports only the host capabilities it needs."
- "The interfaces you import here are your contract's entire capability set — there is no separate manifest."
- Vendored host interfaces for the public testnet (`testnet-v1.0.12`): `host:interfaces@2.4.0` and `host:tenant@2.0.0` under `wit/deps/`.
- Canonical contract shape (`store` / `check` / `forget` vault):

  | Function | Who may call it | What it does |
  |---|---|---|
  | `store` | The customer, for themselves | Validates the record and saves it to `z:<tid>:vault` under the customer's DID |
  | `check` | The customer, or an agent they granted | Answers the rules asked with `true` / `false` |
  | `forget` | The customer, for themselves | Deletes the customer's record |

- "Export functions on the `contracts` interface. Each takes `generic-input` and returns `result<list<u8>, string>` — JSON bytes on success, an error string on failure. There is **no** `dispatch` function and **no** `ContractError` enum."
- `generic-input` envelope: `{ input: option<list<u8>>, user-profile: option<list<u8>>, context: option<list<u8>> }` ("user-profile — None for tenant contracts").
- Caller identification via `host:tenant/tenant-context`:

  | Accessor | Self call | Agent's call for a customer |
  |---|---|---|
  | `calling_user_did()` | You | The customer (the `pii_did` the agent named, accepted only if that customer granted it) |
  | `authenticated_did()` | You | The agent |
  | `is_delegated()` | `false` | `true` |

- "So the vault keys every record by `hex(calling_user_did)`. `store` and `forget` refuse when `is_delegated()` is true, and `check` reads only the record of `calling_user_did`. Which functions an agent may call at all is decided by the customer's grant before your code runs — the contract's own checks are a second line."
- "Return answers, not values, and never put a value in a log line, an error or a `custom` label."
- "Key a customer's data by `calling_user_did()`, never by a DID taken from the input, so an agent can only ever reach the customer who granted it."
- Time inside WASM: `cluster_timestamp_secs()` — "the cluster's agreed time, so every node gives the same answer."
- "With no `http` import, nothing this contract holds can be sent anywhere — the host refuses to load a contract that imports an interface its world doesn't provide."

### Build

Source: https://docs.terminal3.io/developers/adk/get-started/walkthrough/build-contract

```bash
rustup target add wasm32-wasip2
cargo build --target wasm32-wasip2 --release
# artifact: target/wasm32-wasip2/release/<package_name_with_underscores>.wasm
wasm-tools component wit target/wasm32-wasip2/release/agent_vault_starter.wasm
```

- "You do not need `cargo-component`. With `crate-type = ["cdylib", "lib"]` in `Cargo.toml`, the `wasm32-wasip2` target emits a WASM component that T3N can inspect and register."
- `cargo install wasm-tools` optional (inspect/verify component). Note: escrowlens used `cargo component build` instead (see §10) — both routes exist; docs' plain-`cargo build` route is the current official one.
- WASI Preview 2 target: `wasm32-wasip2` confirmed.

### Register

Source: https://docs.terminal3.io/developers/adk/get-started/walkthrough/register-contract

```ts
const result = await tenant.contracts.register({
  tail: CONTRACT_TAIL,        // e.g. "vault" — local name only, never "z:<tid>:..."
  version: CONTRACT_VERSION,  // e.g. "0.1.0" — must increase per re-registration
  wasm: await readFile(WASM_PATH),
});
const contractId = result.contract_id; // numeric — needed for map ACLs
// result also carries `name`: "z:<tid>:<tail>"
```

- "The register payload is just `{ tail, version, wasm }`; there is no manifest."
- Host-side: "1. Stores the WASM blob in content-addressed storage. 2. Allocates a numeric `ContractId`. 3. Records the contract under your tenant registry."
- "Keep the `contract_id` it prints. T3N returns it only from `register`, and there's no call to look it up later." (There is now `tenant.contracts.versions(tail)` since SDK 5.34.0 — lists versions with `name`, `version`, `status`, `wasm_sha256`, `published_by`, `published_at_ms` — but no by-tail contract-id lookup is documented; versions() rows do not list `contract_id` in the documented shape. Verify against `.d.ts`.)
- Re-registering same/lower version fails: "`version <x> is not higher than current version <y>`"; re-running `--register` is harmless (already-registered version skipped).
- "Registration does not run your code, create maps, or grant anyone access. It only stores the component and records the versioned contract entry for your tenant."
- Map creation follows registration (same snippet creates the private map with the new `contractId` in both ACLs; on `map already exists`, `tenant.maps.update("vault", acl)`).
- Pinned-version note: "An explicit pinned version is honored by `contracts.execute()`, so a pinned call failing usually means that version was never successfully registered/executable."

### Invoke — session path (owner / self)

```ts
const contractVersion = await getContractVersion(getNodeUrl(), contractName);
const stored = await t3n.executeAndDecode({
  contract_id: contractName,      // "z:<tid>:<tail>"
  contract_version: contractVersion,
  function_name: "store",
  input: customer,                // plain object
});
```

- `client.executeAndDecode<T>(...)` lives on base `T3nClient`, not `tenant.contracts`. `tenant.contracts.execute(...)` is the raw-JSON-RPC variant (escrowlens uses `tenant.contracts.execute(tail, { version, functionName, input })` — see §10).
- "A call you make for yourself is a self call: `calling_user_did` is you and `is_delegated` is false, so `store` accepts it. It needs no grant."
- `getContractVersion(nodeUrl, contractId)` looks up the currently registered version. `withContractVersion(nodeUrl, contractId, call)` / `forgetContractVersion(...)` (SDK 5.44.0) retry once at a newer version on `ContractVersionNotCurrentError`.

---

## 7. Member delegation — the authorization model (core of VeilSignal)

Source: https://docs.terminal3.io/developers/adk/get-started/member-delegation (updated 2026-11-18)

> "This page covers two separate things that are easy to conflate: an agent **authenticating** to T3N (proving who it is), and an agent being **authorized** to call a specific contract function (proving it's allowed to). If you know OAuth, delegation is the closest equivalent — a scoped, revocable grant a user hands out — except the grantee is an agent acting on its own, not a third-party app redirecting a user through a consent screen."

> "An agent has its own identity — its own key pair and its own DID — separate from the tenant that owns the contract it's calling. It authenticates the same way any T3N client does: handshake, then authenticate, then read its own DID back from the session."

> "Authenticating proves the agent's identity. It does **not** grant it permission to call anything. Before an agent can invoke a contract function… the **user who owns the data** (the 'data owner,' not the agent, and not you as the tenant developer) has to explicitly grant that agent access."

### Grant fields (full table, verbatim)

"Every field is snake_case on the wire, exactly as written here — camelCase keys (`agentDid`, `scriptName`, `validFromSecs`) are rejected rather than silently dropped."

| Field | Required | Meaning |
|---|---|---|
| `grantee` | yes | The principal this grant applies to — an agent's DID, or the member's own for a self-grant. |
| `contract_id` | yes | The target contract. `"*"` is accepted but authorises only the core-allowlist contracts, never your own tenant contract — name it exactly. |
| `function` | yes | The single WIT function this grant confers (e.g. `"check"`), or `"*"` for every function on that contract. One function per grant row. |
| `scopes` | yes | Data scope paths the grantee may access via `function`, as a list of `{ path, access }` entries. `access` is a list of verbs (`"read"` \| `"write"` \| `"delete"`) — **only `"read"` is currently enforced**; don't treat granting or withholding `"write"`/`"delete"` as a security boundary yet. Build a read-only list with the SDK's `readOnlyScopes(paths)`. |
| `version_req` | no | A semver requirement on the target contract version. Omitted matches any version. |
| `read_scopes` | *(retired)* | Old per-grant cap-subset mechanism, removed in `testnet-v1.0.11`. |
| `allowed_hosts` | no | The egress hosts this grant lets the contract reach. Omitted means none — which is what produces `host/http.egress_denied`. |
| `window` | no | A validity time-box, `{ valid_from_secs, valid_until_secs }`. Both bounds are optional unix-seconds; an omitted upper bound is capped by the operator, not left open. |

### Grant / revoke calls

```ts
import { fanOutGrant, type BoundGrant } from "@terminal3/t3n-sdk";

// userClient = the DATA OWNER's own authenticated session (NOT the agent's, NOT the developer's)
await userClient.updateMemberDelegation(
  fanOutGrant<BoundGrant>(
    {
      grantee: agentDid,
      contract_id: contractName,  // z:<tid>:vault — name it exactly
      scopes: [],                 // vault reads only its own map, no profile paths
      allowed_hosts: [],          // vault makes no outbound calls
    },
    ["check"],                    // one function; store and forget stay off-limits
  ),
);
```

- "`updateMemberDelegation` read-merge-writes, so grants you already gave other agents survive."
- "One grant confers exactly one `function` (since `testnet-v1.0.11`, `@terminal3/t3n-sdk` 5.19.0) — pass an array, or build one with `fanOutGrant`, to authorise several. There is no leading `agentDid` argument: the `grantee` lives on each grant."
- "Grants **expire after 90 days** by default — renew them the same way." (invoke-contract page)
- Read-back: `client.getMemberDelegation()` — "returns the caller's own delegation policy." Raw contract call: `member-delegation-get`.
- **Raw write replaces the whole document:**
  > "`member-delegation-update` **replaces the member's entire delegation document.** Whatever you pass as `grants` becomes the complete new policy, so a write like the one above drops every *other* agent's grants, and `grants: []` revokes all delegated access. To change one grant while leaving the rest intact, read the current policy first (`member-delegation-get`) and write back the merged list — or let the SDK do it for you."
  > "The same applies to `discover_dids`: it is a document-level field, so a write that omits it clears the member's whole discovery list."
- **Revocation:** `client.revokeMemberDelegationForOrg(orgTid)` — "Revokes the caller's delegation for one organisation (`member-delegation-revoke-org`)." Plus `grants: []` full revoke via `member-delegation-update`. (No per-function/per-grantee revoke call is documented — removal is by re-writing the merged policy without that row, or org-wide revoke. Verify against `.d.ts`.)
- **Org delegation — the second edge:**
  > "Everything above is the **member** edge: a data owner delegating their own authority. There is a second, independent edge — **org delegation** — where an organisation admin grants authority over the org's contracts, written with the SDK's `OrgDataClient.setDelegation` rather than `updateMemberDelegation`. A call on the delegated path needs **both** edges to permit it. They are enforced separately rather than as one combined check, so a missing org grant and a missing member grant fail in different places. An org grant also carries less: only `function` and `scopes` — the qualifiers `version_req`, `allowed_hosts` and `window` are rejected on that edge, so an org grant cannot carry an expiry or a host allowlist. `checkDelegation()` reports which edge is missing… the grant kinds are `member_delegation` / `org_delegation`, and the deny codes are `member_delegation_not_found` / `_expired` / `_not_yet_valid`."
  > "`getDelegation()`'s reply additionally carries `grantee_kinds` — one `"agent" | "human" | "org"` per grantee."
  - Org-side writes: `orgData.setDelegation(...)` / `deleteDelegation(...)` / `removeMemberDelegation(...)` on `OrgDataClient` / `SessionOrgDataClient`; read: `orgData.getDelegation(...)`.
  - ⚠️ **Open question for VeilSignal (§11):** whether a delegated call to a *third-party tenant's* `z:` contract needs the org edge as well as the member edge, or only the member edge. The walkthrough's agent belongs to the same developer's org and the customer is the same person — the two-party case (creator ≠ subscriber's org) is not covered in the docs. Must be tested empirically in Phase 1.

### Stateless invocation as the agent — `invoke()`

Source: member-delegation §3 + https://docs.terminal3.io/developers/adk/get-started/walkthrough/invoke-contract

> "An agent has a second, stateless option — `invoke()` posts once to `POST /api/invoke` and authenticates by a single credential instead, with **no handshake, no `Session-Id`, no session state at all**. The credential is an org-owned agent's opaque API key (`apiKey`), sent as `X-T3N-Api-Key`."
> "An API-key agent presents its key verbatim in the `X-T3N-Api-Key` header (`t3n_key_<key-id>.<secret>`)… The node derives the acting agent DID from the credential per call and runs the same execution pipeline the session `execute` path runs, returning the contract's decoded result directly (no JSON-RPC envelope to unwrap)."
> "`pii_did` on the request is the delegated-call target — set it to act on behalf of another org member; omit it for a self call."

**Exact cross-tenant invoke call shape (from the walkthrough):**

```ts
import { invoke, getContractVersion } from "@terminal3/t3n-sdk";

const result = await invoke({
  baseUrl: getNodeUrl(),
  apiKey: process.env.AGENT_API_KEY!,  // the agent's own credential — never your T3N_API_KEY
  request: {
    contract_id: contractName,          // "z:<creator-tid>:veil-strategy"
    contract_version: contractVersion,
    function_name: "check",             // VeilSignal: "evaluate_strategy"
    pii_did: tenantDid,                 // the customer/creator this call is for
    input: { rules: { /* ... */ } },    // VeilSignal: { symbol, candles, ... }
  },
});
// check: {"answers":{"account_open_min_months":true, ...}}
```

- "Inside the enclave, `calling_user_did` is the customer and `authenticated_did` is the agent. The node only accepts the call because the customer granted this agent `check` on this contract."
- "The agent paid for that call, not you. The node charges the authenticated caller — the agent — so the `check` comes out of the 5 credits you funded it with, not your balance."
- Since SDK 5.31.0, `invoke` + `discover*` live in `@terminal3/t3n-client`; re-exported by the SDK under the same names.
- `invoke()` also takes an optional `subjectToken` (SDK 5.33.0), sent as `X-T3N-Subject-Token`.
- Keyed discovery reads (same `{ apiKey }` credential, `POST /api/discover`, no session): `discoverWhoami(opts)` ("resolves the DID the credential maps to; its `WhoamiResult` carries `did`, `organisations` and `owner`"), `discoverListContracts(opts, params?)`, `discoverCheckDelegation(opts, params)` (pre-flight the grant before invoking), `discoverDescribeContract(opts, params)`, `discoverDescribeFunction(opts, params)`.

### Refusal behavior (403 `function_not_delegated`)

> "An agent with no grant for that function is refused before the contract runs: the node's reason is `Forbidden (function_not_delegated): <agent> not permitted to act on behalf of <member> …`, and `invoke()` surfaces it as an `InvokeError` with status `403` (the SDK drops the body)."
> "An agent whose grant lacks a host still runs the contract, but the outbound call fails with `host/http.egress_denied`."

Walkthrough negative test (verbatim expected output):

```
# store refused, as expected: invoke request failed: server returned HTTP 403
```

> "The node refuses it before your contract runs. `invoke()` throws an `InvokeError` with `err.status` `403` and a fixed message: the SDK deliberately drops the response body, so a key can never leak through an error. The 403 response body, which the SDK drops, carries the node's reason: `Forbidden (function_not_delegated): <agent> not permitted to act on behalf of <you> for z:<tid>:vault store`. Had the customer granted `store` by mistake, the contract would still refuse it: `store` rejects every delegated call. An agent that has run out of credit gets the same bare 403 from `invoke()`, so if a call you did grant fails this way, [top the agent up]."

⚠️ **403 is ambiguous by design**: same bare 403 for (a) no grant, (b) insufficient agent credit. Distinguish via `discoverCheckDelegation` + funding records, not via the error body.

### Self calls need no grant

> "A member calling a tenant contract for themselves — no `pii_did`, or their own — needs **no grant to run it**. A self-grant (a grant whose `grantee` is the member's own DID) matters only for egress: it is where a self call's `allowed_hosts` come from. Without one the contract still runs, but cannot make outbound calls."

---

## 8. WIT host interfaces available to contracts

Source: https://docs.terminal3.io/t3n/how-t3n-works/host-api and reference table. "Capabilities are determined entirely by which of these you import in `world.wit` — there's no separate manifest."

| Interface | Purpose | Status / gating |
|---|---|---|
| `http` | Synchronous outbound HTTP. 30s node-set timeout, 10 MiB response cap by default. No PII inline. | Available; per-contract egress allowlist of hostnames. Hosts resolving only to private/loopback/cloud-metadata addresses still refused. |
| `http-with-placeholders` | Outbound HTTP with server-resolved `{{profile.<field>}}` substitution; plaintext value never enters WASM. | Available; egress allowlist + per-contract `placeholder_allowlist`. |
| `kv-store` | Read/write tenant KV maps. `scan` returns key–value pairs for a range (rows of one scan ≤ node `wasm.kv_scan_max_bytes`, 256 MiB default — past that the call fails, lower `limit`); `scan-keys` (added `host:interfaces@2.5.0`, `testnet-v1.0.13`) returns only keys. | Available. "Namespace is bound to the contract; no cross-contract reads." |
| `tenant` (`tenant-context`) | Tenant context, e.g. `tenant_did()`. Returns raw bytes (`list<u8>`) — hex-encode before use in a `z:<tid>:` path. Also `calling_user_did()`, `authenticated_did()`, `is_delegated()`, `cluster_timestamp_secs()`. | Available. |
| `logging` | In-enclave logging. | Available. |
| `outbox` | Enqueue HTTP delivered after tx commits, at-most-once, idempotency-key dedupe. Header `{{secret.<name>}}` markers filled at send time. | Available, but **tenant contracts can import it only where the operator has opted in**; at `testnet-v1.0.13` the default tenant list does NOT include `outbox`. "There is no self-serve way to enable either." |
| `contracts-call` | Synchronously call another contract's exported function, same transaction; inner failure drops the shared tx. Typed errors: `not-allowlisted`, `reentrant`, `depth-exceeded`, `target-unknown`, `inner-failed`, `inner-trapped`. "When the callee is a tenant contract, its outbound HTTP is held to the original caller's grant." | **Operator-gated, default-deny** per-pair `(caller, target)` allowlist with `allowed_functions` and `max_depth`. "In the node's `auth.tenant_host_interfaces` list… at `testnet-v1.0.13` (unchanged since `testnet-v1.0.12`) the default list includes `contracts-call`… `contracts-call` refuses every call with `not-allowlisted` until an operator adds the allowlist row for that exact `(caller, target)` pair. There is no self-serve way to enable either." |
| `signing` | Cluster ECDSA, per-wallet signing, SD-JWT VC issuance, ES256 JWS. | Listed as "coming soon" in reference; host-api table gives full detail but marks gating "Coming soon". Verify before relying on it. |
| `vp` | Sign/submit Verifiable Presentations (OID4VP). | Coming soon. |
| `did-registry`, `user-profile`, `user-removal`, `otp`, `config/read`, `provider-config`, `time/clock`, `node-config`, `stash`, `agent-registry`, `authorisation` | Various — see host-api page. | "Confirmed to exist — verify current maturity before relying on one, several are still evolving." Several are System-only. |
| `ap2` (`ap2/mandate`) | Payment mandates. | **Removed (`testnet-v1.0.10`)** — "the host interface and its linker world were deleted from the runtime. A contract that still imports it will fail to instantiate. No AP2 replacement has shipped as of this release." |

**For VeilSignal:** the strategy contract needs only the `tenant-base` world — `tenant-context` + `logging` + `kv-store` (same as the vault starter and escrowlens). No HTTP import → sealed config can never leave the enclave through the contract. Do NOT import `http` for live market data in v1; pass market data as call input instead (caller-supplied, validated in-contract). `contracts-call` is NOT a viable cross-tenant path for the MVP (operator-gated, no self-serve enablement) — use member delegation + `invoke()` with `pii_did`.

---

## 9. Usage metrics & audit logs

### Activity log (org audit trail)

Source: https://docs.terminal3.io/developers/adk/tips/get-activity-log

> "`client.getActivityLog(opts?)` returns one page of your **organization's** agent-activity audit trail — every audited contract dispatch (actor, on-behalf-of, contract, function, outcome), reconstructed from the cluster's append-only, tamper-evident ledger."

- Scope resolved server-side from session DID; admin gets every member's activity, others get only their own + their agents'.
- Paging: `before_seq` cursor until `next_seq` is `null`. "Page until `next_seq` is `null` — never stop on a short or empty page."
- `limit` clamped server-side 1–1000 (default 200). Rows newest first (descending `seq_no`); sort by `seq_no`, not `timestamp_ms` (per-node clock skew).
- Each `ActivityEntry`: `seq_no`, `hash` (hex SHA-256, read-time tamper evidence), `timestamp_ms`, `caller_type` (`"agent" | "service" | "human"`), `actor`, `on_behalf_of` (never null; equals actor on self calls), `org`, `contract`, `function`, `outcome` (`"success" | "denied" | "error"`), optional `roles`, `origin` (e.g. `hitl-resume:<run id>`), `custom` (`Record<string,string>` labels).
- Filters: `from_ms` / `to_ms`, `before_seq`, `limit`, `custom` (exact key→value match), `has_custom`.
- Contracts can attach labels: return top-level `custom` object in JSON response (keys 1–32 chars `[a-z0-9_.-]`, values strings ≤128 bytes, max 16 labels; extras dropped in key order; non-object dropped). Node lifts `custom` off the response, stores labels, returns the rest without `custom`. "The entry is permanent and visible to the organization's admins, so keep personal data out of labels."
- "Calls a contract makes to other contracts get their own rows… An invoke the allowlist, depth or reentrancy gate refused is recorded as `denied`."
- Runs over session-payload encryption (needs authenticated session).
- CSV export: `client.exportActivityLog(opts?, poll?)`, or the three-step `startActivityLogExport` / `getActivityLogExportStatus` / `downloadActivityLogExport`. "One export at a time per caller."
- **Not the same as `getAuditEvents()`:** "`getAuditEvents()` returns *your own* audit trail, PII included… `getActivityLog()` returns metadata only (no call arguments or payloads)."

### Own audit events

`client.getAuditEvents(opts?)` — "Reads a page of the caller's own audit events (`pii_did`, `limit`, `cursor`). Each `AuditBatch` may carry an optional `origin`… Read `committed` before treating an approval event (`action.escalated`, `action.reviewed`, `action.executed`) as having happened."

### Usage reports / quotas

- `createUsageReportClientFromSession(t3n, baseUrl).getOrgUsageReport(input)` — "Fetches the signed per-organisation usage report (`orgDid`, `fromMs`, `toMs`). Caller must admin `orgDid`, or the contract refuses with `not_org_admin: ...`."
- `.getOrgWorkflowExecutionsForWindow(orgDid, fromMs, toMs)` — "Counts protected-workflow executions (an agent's calls to `z:`/`y:` client contracts, any outcome) over a window of whole UTC days. Throws if the window is wider than the node will scan in one call, rather than returning a silently-partial count."
- `.getOrgActivityCountForWindow(orgDid, fromMs, toMs)` — "Counts every call the organisation's agents made over the window — every contract, every outcome (not just protected workflows). Same window/refusal/truncation rules."
- `tenant.setDefaultQuotas(opts)` / `tenant.updateQuotas(opts)` — org default per-agent quotas / per-agent override. (No numeric defaults published in the docs pages read — verify against `.d.ts` / runtime.)
- `orgData.countAgentsByContract(input)` / `countAllAgentsByContract(input)` — counts agents delegated per contract (needs org-data ≥ 2.11.0).
- **No platform-wide / per-user traction metrics exist in the SDK** — unique-DID counts etc. must be application-level (count from our own activity log / DB) and labeled as such.

### Testnet quotas / limits found

- Test credits: claimed self-serve at claim page; **no published credit amount** in the docs pages read (unknown — see §11).
- 1 credit = 1,000,000 base units. Agents start at 0; orgs start at 0; "only a cluster operator can" fund an org's own balance.
- Metering: "Your own calls are metered too: registering, storing, granting, and the session calls each run of `quickstart.ts` makes all come out of your balance." Calls out to the internet "cost far more than ones that don't."
- Contract size cap: **not numerically published** in docs read; escrowlens notes its small artifact "keeps registration under the size cap" (see §10).
- HTTP from contract: 30s timeout, 10 MiB response cap (node defaults).
- KV scan: 256 MiB rows cap per scan (`wasm.kv_scan_max_bytes` default).
- Grants expire after 90 days by default.
- Error taxonomy (testnet-v1.0.14): stable `reason` codes — `RpcError.reason` / `InvokeError.reason`; `z:`-contract codes include `contract_not_registered`, `map_access_denied`, `fuel_exhausted`; every 500 carries `internal_fault`. "Branch on `reason` rather than on the message text." Contracts can attach their own code by prefixing errors with `T3N_ERROR[<code>]: ` → `reason: "contract:<code>"`.
- `tee:admin` runs only at its current version since testnet-v1.0.14 (older versions → 403 `ContractVersionNotCurrentError`); use `withContractVersion`.

---

## 10. Sibling reference: escrowlens (same micro-grant, LIVE on T3)

Repo: **https://github.com/catalysdrop/escrowlens** — cloned 2026-11-30, HEAD `d67ab1f` ("EscrowLens: trust scores for AI agents from on-chain escrow evidence").

What it is: "Trust scores for AI agents… with the scoring policy sealed inside a Terminal 3 TEE contract." Same micro-grant (DoraHacks, closes 24 Dec 2026). Directly analogous to VeilSignal: **private policy in a tenant map + TEE contract answers yes/no + score band; the agent never sees the policy.**

### Live T3 evidence (from its README, "Phase 2 — Terminal 3 ✅ LIVE (24–25 Nov 2026)")

- TEE contract registered: **`z:11d4bb95e448f0096778ed4f92d00d1cd969d722:escrow-trust`**, **contract_id 1150**, v0.1.0 (WASM 202,440 bytes, sha256 `d6121975cc4061151e94b4739ac4b35b3ec4818422893b8bb6fbadffb24c3462`).
- Org `EscrowLens` (`did:t3n:4d2fe40c9f93f736474f5f45f606af876947b3c1`), tenant `did:t3n:11d4bb95e448f0096778ed4f92d00d1cd969d722`.
- Policy map `trust-policies` (readers/writers: contract 1150 only); stored policy: min_score 60, max_dispute_rate_bps 2000, require_delivery true.
- "A live `check` on the ghost agent inside the TEE returns **6.9 / D, acceptable: false — identical to the local scorer**."

### `src/t3/client.js` flow (exact)

```js
// 1. Auth (SIWE) — mirrors Quickstart
sdk.setEnvironment("testnet");
const wasmComponent = await sdk.loadWasmComponent();
const address = sdk.eth_get_address(privateKey);
const client = new sdk.T3nClient({
  wasmComponent,
  trustAnchor: await sdk.resolveTrustAnchor("testnet"),
  handlers: { EthSign: sdk.metamask_sign(address, undefined, privateKey) },
});
await client.handshake();
const did = await client.authenticate(sdk.createEthAuthInput(sdk.eth_get_address(privateKey)));
const tenant = new sdk.TenantClient({
  t3n: client, tenantDid: didValue, environment: "testnet",
  baseUrl: sdk.NODE_URLS.testnet, fetch: fetchImpl,
});

// 2. Register
await tenant.contracts.register({ tail: "escrow-trust", version: "0.1.0", wasm: wasmBytes });
// → { name: "z:<tid>:escrow-trust", contract_id: number }

// 3. Policy map (contract-only ACL)
await tenant.maps.create({
  tail: "trust-policies", visibility: "private",
  writers: { only: [contractId] }, readers: { only: [contractId] },
});

// 4. Store policy THROUGH the contract (self call)
await tenant.contracts.execute("escrow-trust", {
  version: "0.1.0", functionName: "store", input: policy, // plain OBJECT
});
// → { stored: true }

// 5. Check (self call in their demo; delegated agent call is the same shape + grant + invoke())
await tenant.contracts.execute("escrow-trust", {
  version: "0.1.0", functionName: "check",
  input: { agent, history: toContractHistory(history) },
});
// → { acceptable, grade, score, answers }
```

Note: their `checkAgent()` uses the **session** `tenant.contracts.execute` path (owner calling own contract), NOT the delegated `invoke()` + `pii_did` path — the delegation leg is the documented walkthrough pattern (§7), not demonstrated in this repo. Their README's `getActivityLog(client, page)` calls `client.getActivityLog({ page })`.

### `tee-contract/` — WIT deps, Cargo, build

- `Cargo.toml`: package `escrow-trust` 0.1.0, edition 2021; `[lib] crate-type = ["cdylib", "lib"]`; deps: `wit-bindgen 0.49` (default-features=false, features macros+realloc), `serde 1.0` + `serde_json 1.0` (alloc only), `hex 0.4`; `[profile.release] opt-level="s", lto=true, codegen-units=1, strip=true, panic="abort"`.
- `[package.metadata.component]` target (table form, NOT registry string — string form fails with "no registry configured for namespace z"):
  ```toml
  target = { path = "wit", world = "escrow-trust", dependencies = {
    "host:tenant" = { path = "wit/deps/host-tenant-2.0.0" },
    "host:interfaces" = { path = "wit/deps/host-interfaces-2.4.0" } } }
  ```
- `wit/world.wit`: `package z:escrow-trust@0.1.0;` world `escrow-trust` imports `host:tenant/tenant-context@2.0.0`, `host:interfaces/logging@2.4.0`, `host:interfaces/kv-store@2.4.0`; exports `contracts` with `store`/`check`/`forget`, each `func(req: generic-input) -> result<list<u8>, string>`. Comment: "tenant-base only: no HTTP, so a sealed hiring policy can never leave the enclave through this contract."
- WIT deps vendored from `github.com/Terminal-3/agent-vault-starter` (`host:interfaces@2.4.0`, `host:tenant@2.0.0`); repo's `wit/deps/` IS present in the clone (vendored in).
- `src/lib.rs`: `wit_bindgen::generate!({ world: "escrow-trust", path: "wit", generate_all })` inside `#[cfg(target_arch = "wasm32")]`; pure logic in `src/logic.rs` (natively testable); policy map name built as `format!("z:{}:{}", hex::encode(tenant_context::tenant_did()), "trust-policies")`; `store`/`forget` refuse when `is_delegated()`; records keyed by `hex(calling_user_did())`.
- Policy struct uses `#[serde(deny_unknown_fields)]`; history fields snake_case (`delivery_ratios`).
- `Cargo.lock` committed. `tests/logic.rs`: 4 tests. `test/scorer.test.js`: 6 tests (`node --test`).
- Build commands (from `tee-contract/README.md`):
  ```bash
  git clone https://github.com/Terminal-3/agent-vault-starter.git /tmp/agent-vault-starter
  cp -r /tmp/agent-vault-starter/wit/deps wit/deps
  cargo test
  rustup target add wasm32-wasip2
  cargo install cargo-component
  cargo component build --release --target wasm32-wasip2
  # artifact: target/wasm32-wasip2/release/escrow_trust.wasm
  ```
  (Note the README says "Build it with the Rust toolchain (`wasm32-wasip2` target)" and "has NOT been compiled in this sandbox (no Rust toolchain here)" in `lib.rs` header — the live registration was done from the author's own machine, `run-register.mjs` in `../my-t3n-app`, not committed to the repo.)
- `package.json`: `"@terminal3/t3n-sdk": "^5.41.0"` as **optionalDependency**; Node ≥ 18; `"type": "module"`.

### Pitfalls recorded in the repo (directly reusable)

1. **TenantClient takes a config object** `{ t3n, tenantDid, environment, baseUrl }` — "NOT (client, did)".
2. **`contracts.register({ tail, version, wasm })` → `{ name, contract_id }`.**
3. **`contracts.execute(tail, { version, functionName, input })` — input is the plain OBJECT** (host JSON-encodes it); "passing a JSON string double-encodes it and the contract rejects it ('expected struct Policy')".
4. **Maps: ReaderSet/WriterSet are `"all" | { only: number[] }`. Omitting `readers` defaults to deny-all.**
5. **Policy must be stored through the contract's `store` export — NOT via `maps.entrySet` with key `"policy"`** — "The contract reads the policy from map `z:<tid>:trust-policies` under the CALLER's DID hex as key."
6. **History fields snake_case** to match the Rust struct (`deny_unknown_fields`); convert camelCase→snake_case client-side.
7. **Sandbox fetch quirk (their environment, may not apply to us):** "In this sandbox, Node's fetch fails on POST /api/rpc through the egress proxy: set globalThis.fetch to the curl-backed transport (../my-t3n-app/fetch-curl.mjs, which also serialises FormData for the wasm upload) BEFORE calling connectTenant." — i.e. WASM upload goes as FormData; if our VM's fetch also fails through the proxy, a curl-backed transport is the proven workaround.
8. "An **agent** making calls on its own needs its **own** key and its **own** test credits — do not reuse the developer's key."
9. "T3 credits consumed during the program are covered by Terminal 3."
10. SDK version drift warning: their client.js notes were "verified against @terminal3/t3n-sdk dist/index.d.ts — the original scaffold guessed several of these wrong". **Always verify against the installed `.d.ts`.**

---

## 11. VeilSignal mapping — what this means for the build

**Supported, documented path (the design to build):**

1. Creator claims key → `did:t3n:…` (tenant), creates org, registers contract `veil-strategy` (generic interpreter: `store_config` / `evaluate_strategy` / `get_public_metadata` / `forget_config` — mirroring vault `store`/`check`/`forget`).
2. Creator creates private map `strategy-config` with `readers`/`writers: { only: [contractId] }`.
3. Creator stores config **through the contract's self-only `store_config`** (keyed by `hex(calling_user_did())`), never via `entrySet`.
4. Subscriber: own key → own DID; subscriber's agent (org-owned, own API key, funded with credits) is granted **one function** by the creator: `updateMemberDelegation(fanOutGrant({ grantee: subscriberAgentDid, contract_id: "z:<creator-tid>:veil-strategy", scopes: [], allowed_hosts: [] }, ["evaluate_strategy"]))`. Grants expire after 90 days by default.
5. Subscriber agent calls `invoke({ baseUrl, apiKey, request: { contract_id, contract_version, function_name: "evaluate_strategy", pii_did: creatorDid, input: { symbol, candles } } })`.
6. Contract: `is_delegated()` true → `calling_user_did()` = creator → reads creator's sealed config from `z:<creator-tid>:strategy-config` → evaluates → returns minimized `{ signal: BUY|SELL|HOLD, confidence_bucket, risk_class, strategy_id, version, execution_id, symbol, timestamp }` only.
7. Negative tests: ungranted function → HTTP 403 `InvokeError` (`function_not_delegated` in dropped body); revoked grant (re-write policy without the row, or `revokeMemberDelegationForOrg`) → same 403; `store_config` via delegation → contract refuses (`is_delegated()`).
8. Audit: `client.getActivityLog({ limit, custom: { veil_op: "evaluate" } })` + contract-returned `custom` labels (≤16 labels, values ≤128 bytes, no PII); usage via `getOrgUsageReport` / `getOrgWorkflowExecutionsForWindow` / `getOrgActivityCountForWindow`.
9. Contract world: `tenant-base` only (`tenant-context` + `logging` + `kv-store`, `host:interfaces@2.4.0` / `host:tenant@2.0.0` vendored from `agent-vault-starter`). No `http` import in v1 — market data arrives as validated call input.

**What is NOT the path:** contract-to-contract cross-tenant calls via `contracts-call` (operator-gated allowlist, no self-serve enablement); direct cross-tenant KV reads (hardware-denied); a local auth table (forbidden by the brief — delegation must be the real `member-delegation-update` / `invoke()` flow).

## 12. Open unknowns (to resolve in Phase 1, empirically)

1. **Org edge for third-party tenant contracts:** does a delegated `invoke()` to another tenant's `z:` contract require the subscriber agent's org to also hold an org-delegation grant (`OrgDataClient.setDelegation`), or is the creator's member grant sufficient? Docs describe both edges but the walkthrough only exercises member + same-org. Test with two separate keys/orgs.
2. **Test-credit amount** granted at claim page (not published in docs read); and per-call metering for session vs `invoke()` calls.
3. **WASM registration size cap** (numeric value not published; escrowlens 202,440-byte artifact registered fine).
4. **`tenant.contracts.versions(tail)` rows** do not document `contract_id` — confirm whether any SDK call can recover a lost `contract_id`, or whether it must be persisted at register time.
5. **Per-function revoke:** no documented single-grant revoke; expected mechanism is read-merge-write of the policy without that row (or org-wide `revokeMemberDelegationForOrg`). Confirm `updateMemberDelegation` supports removal-by-omission and that the removal takes effect immediately.
6. **`tenant.maps.list()`** exists in escrowlens usage but is not in the reference table — verify in installed `.d.ts`.
7. **SDK 5.44.1 vs docs-confirmed 5.44.0:** npm is one patch ahead of the docs' confirmed release; check changelog/`dist/index.d.ts` for drift before pinning.
8. **Quota APIs** (`setDefaultQuotas`/`updateQuotas`) — shape and defaults not in the docs pages read; verify in `.d.ts`.
9. **`signing` host interface** maturity ("coming soon" in reference, detailed in host-api) — not needed for v1.
10. **Grant `scopes` for VeilSignal:** walkthrough uses `scopes: []` because "the vault reads only its own map, no profile paths". Confirm `[]` is valid for our contract too, and whether any scope path is needed for `kv-store` reads of the tenant's own map (docs imply no — the map ACL, not the grant scope, governs KV).
11. **403 ambiguity:** insufficient agent credit and missing grant both surface as bare 403 via `invoke()` — the demo must disambiguate via `discoverCheckDelegation` + funding state.
12. Whether `discoverCheckDelegation` requires the agent API key only, and its exact params shape — verify in `.d.ts`.

## 13. Minimal proof-of-concept plan (Phase 1 gate)

1. `npm install @terminal3/t3n-sdk@5.44.1` (verify `.d.ts` for every method used below); claim **two** keys (creator + subscriber) at https://www.terminal3.io/claim-page; create one org each; fund one agent each (5 credits).
2. Clone `Terminal-3/agent-vault-starter`; build it unmodified (`cargo build --target wasm32-wasip2 --release`); register as `vault` under creator tenant; create private `vault` map (contract-only ACL).
3. Creator self-call `store`; subscriber agent `invoke()` with `pii_did=creator` and **no grant** → expect HTTP 403.
4. Creator `updateMemberDelegation(fanOutGrant(..., ["check"]))`; subscriber agent `invoke()` `check` → expect yes/no answers; `invoke()` `store` → expect 403 (function not delegated + contract self-only refusal).
5. Creator removes the grant (read-merge-write without the row); subscriber `invoke()` `check` → expect 403 again.
6. Only then: fork the vault into `veil-strategy` (config struct + `evaluate_strategy` + minimized result + `custom` audit labels), and repeat steps 3–5 against it.

## 14. Source list

- https://docs.terminal3.io/llms.txt
- https://docs.terminal3.io/developers/adk/reference
- https://docs.terminal3.io/developers/adk/get-started/quickstart
- https://docs.terminal3.io/developers/adk/get-started/prerequisites/set-up-dev-env
- https://docs.terminal3.io/developers/adk/get-started/prerequisites/request-test-tokens
- https://docs.terminal3.io/developers/adk/get-started/create-organisation
- https://docs.terminal3.io/developers/adk/get-started/walkthrough/what-is-z-namespace
- https://docs.terminal3.io/developers/adk/get-started/walkthrough/write-contract
- https://docs.terminal3.io/developers/adk/get-started/walkthrough/build-contract
- https://docs.terminal3.io/developers/adk/get-started/walkthrough/register-contract
- https://docs.terminal3.io/developers/adk/get-started/walkthrough/invoke-contract
- https://docs.terminal3.io/developers/adk/get-started/member-delegation
- https://docs.terminal3.io/developers/adk/tips/create-kv-maps
- https://docs.terminal3.io/developers/adk/tips/get-activity-log
- https://docs.terminal3.io/developers/adk/tips/common-errors
- https://docs.terminal3.io/developers/adk/changelog
- https://docs.terminal3.io/t3n/how-t3n-works/z-namespace
- https://docs.terminal3.io/t3n/how-t3n-works/host-api
- https://github.com/catalysdrop/escrowlens (HEAD `d67ab1f`)
- https://github.com/Terminal-3/agent-vault-starter (HEAD `1c133f9035ed92db793daef0ce464beb87608014`)
