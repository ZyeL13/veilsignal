# VeilSignal — T3N client (`src/t3/`)

Real T3N integration for VeilSignal, SDK `@terminal3/t3n-sdk@5.44.1`
(installed; docs-confirmed release is 5.44.0, npm is one patch ahead — see
deviations below). All signatures in `client.ts` were verified against the
installed declarations:

- `node_modules/@terminal3/t3n-sdk/dist/index.d.ts` (6,542 lines)
- `node_modules/@terminal3/t3n-client/dist/index.d.ts`
  (`invoke`, `discover*`, `NODE_URLS`, `InvokeOptions` live here and are
  re-exported by the SDK under the same names since 5.31.0)

**Status: IMPLEMENTED, NOT YET RUN AGAINST LIVE T3N.** No T3N API key has
been claimed for this project, so every function in `client.ts` is
unexecuted against testnet. The LOCAL simulator (`src/simulator.ts`)
mirrors the same delegation semantics for development. Nothing here fakes
a live result: `scripts/prove-two-identity.mjs` runs in LOCAL mode until
`T3N_CREATOR_KEY` + `T3N_SUBSCRIBER_AGENT_KEY` are set.

## Real-vs-local status per function

| Function | Real T3N | LOCAL simulator | Notes |
|---|---|---|---|
| `connectTenant` (SIWE auth, DID from session) | implemented, untested live | `LocalT3.connect` — deterministic `did:t3n:local-<40hex>` | Real: `did.value`, never constructed |
| `registerContract` | implemented, untested live | `registerContract` — numeric id from 1000 | Real returns `{ name, contract_id }`; persist the id |
| `ensureConfigMap` | implemented, untested live | `createConfigMap` — contract-only ACL | Real: create, on "already exists" → `maps.update` |
| `storeConfig` (via contract `store-config`) | implemented, untested live | `storeConfig` / `execute(store-config)` | Never via `maps.entrySet` |
| `evaluateSelf` | implemented, untested live | `execute(evaluate-strategy)` | Self call, no grant needed |
| `grantFunction` | implemented, untested live | `grant` | Member edge only; org edge open question (RECON §11) |
| `revokeFunction` | implemented, untested live | `revoke` | Surgical remove, see deviation 2 |
| `agentInvoke` (stateless, API key) | implemented, untested live | `agentInvoke` — same 403 `function_not_delegated` | 403 is ambiguous by design (no grant vs no credit) |
| `checkDelegationForAgent` | implemented, untested live | n/a (grant store is directly inspectable) | Disambiguates the bare 403 |
| `whoamiAgent` | implemented, untested live | n/a | Resolves DID from the API key |
| `getActivityLog` | implemented, untested live | `getActivityLog` — in-memory, newest first | Real: cursor `before_seq`, no `page` |
| `getUsage` | implemented, untested live | `getUsage` — labelled `simulated` | Real: `tenant.token.getUsage()` |
| `getOrgUsageReport` | implemented, untested live | n/a | Caller must be org admin |
| `getRegisteredVersion` | implemented, untested live | n/a | `getContractVersion(baseUrl, contractId)` |

## Verified `.d.ts` deviations from the SPEC sketches

1. **`fanOutGrant` base must NOT carry `function`.**
   `.d.ts`: `fanOutGrant<T extends { function: string }>(base: Omit<T, "function">, functions: string[]): T[]`.
   The SPEC sketch `fanOutGrant({ grantee, contract_id, function, scopes, allowed_hosts }, [fn])`
   passes `function` inside the base — wrong; the client passes the base
   without `function` and the function list separately. `readOnlyScopes([])` returns `[]`, which is
   the correct scope list (the contract reads only its own map).
2. **Per-function revoke exists — use `removeMemberDelegationGrants`.**
   `.d.ts`: `removeMemberDelegationGrants(targets: RemoveTarget[])` dispatches
   `member-delegation-remove-grants` (surgical, no read-merge). The SPEC
   guessed "member-delegation-update with the row removed"; the verified
   method is `removeMemberDelegationGrants([{ grantee, contract_id }])`.
   Full-document alternative also verified: `memberDelegationUpdate(doc)`
   (the supplied document IS the new state; `grants: []` revokes all).
   `revokeMemberDelegationForOrg(orgTid)` is org-scoped only, not per-function.
3. **`maps.list()` does NOT exist in 5.44.1.** `TenantMapsNamespace` exposes
   only `create / update / delete / entrySet / entryGet / getStatus`. The
   SPEC already forbids it; confirmed by grep of the `.d.ts`.
4. **`getActivityLog` has NO `page` parameter.** Options are
   `{ from_ms, to_ms, before_seq, limit, caller_type, outcome, did, contract, function, ... }`;
   paging walks `before_seq` until `next_seq` is null. (RECON §10's
   escrowlens note `getActivityLog({ page })` does not match 5.44.1.)
5. **`invoke` / `discoverCheckDelegation` options.** `InvokeOptions =
   StatelessCredential & { baseUrl, request: InvokeRequest, subjectToken?,
   timeoutMs?, fetch? }`; `InvokeRequest = { contract_id, contract_version,
   function_name, pii_did?, input? }`. `discoverCheckDelegation(opts,
   { contract, pii_did, functions, scopes })` — the field is `contract`,
   NOT `contract_id`.
6. **`TenantClient` takes a config object**, `{ t3n, tenantDid, environment,
   baseUrl }` — not `(client, did)`. `tenant.tenant.me()` lives on the
   `tenant` sub-namespace.
7. **`contracts.execute(tail, { version, functionName, input })`** — input is
   the plain object (the host JSON-encodes it; a JSON string double-encodes).
   `contracts.register({ tail, version, wasm }) -> { name, contract_id }`.
8. **`updateMemberDelegation` returns `{ preservedRows: string[] }`** and
   read-merge-writes; `getMemberDelegation()` returns `MemberDelegationDoc
   { grants: BoundGrant[], discover_dids: string[] }`.
9. **SDK 5.44.1 vs docs 5.44.0.** One patch ahead of the docs-confirmed
   release; no drift found in the methods used here. `NODE_URLS` /
   `getNodeUrl()` / `setEnvironment("testnet")` verified present.
10. **Org edge open question (unresolved, RECON §11.1).** Whether a delegated
    `invoke()` to a *third-party tenant's* `z:` contract needs the
    subscriber agent's org to also hold an org-delegation grant
    (`OrgDataClient.setDelegation`) in addition to the creator's member
    grant. The docs only exercise member + same-org. Must be tested
    empirically in Phase 1 with two separate keys/orgs.

## Env vars (never commit real values)

- `T3N_CREATOR_KEY` — creator eth private key (SIWE auth). Never logged.
- `T3N_SUBSCRIBER_AGENT_KEY` — subscriber org agent API key (`t3n_key_...`),
  used as `X-T3N-Api-Key` for stateless `invoke()`. Never the creator key.
- `T3N_CREATOR_ORG` — creator org DID (optional; needed for org-usage reads).
