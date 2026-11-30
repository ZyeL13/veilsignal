# VeilSignal — Deployment

How to deploy VeilSignal on Terminal 3 testnet. **Nothing in this document
has been executed against live T3N yet** — the steps are the documented
flow (see `TECHNICAL_RECONNAISSANCE.md`) implemented in
`src/t3/client.ts`, and the "still blocked" section at the end is the honest
state as of 2026-11-30.

## Prerequisites

- Node v24 (project is `"type": "module"`), Rust 1.100.1 with the
  `wasm32-wasip2` target (`rustup target add wasm32-wasip2`).
- `@terminal3/t3n-sdk@5.44.1` — already installed in this repo
  (`npm install`).
- Two T3N developer keys (creator + subscriber), claimed at
  https://www.terminal3.io/claim-page (sign in with work email; each key is
  shown **once**). Each key is an ETH private key used for local SIWE
  signing — it is NOT a bearer token and is never sent in a header.
- A subscriber **agent API key** (`t3n_key_...`), issued once when an agent
  is created under the subscriber's organisation. This is the only
  credential `invoke()` accepts as `X-T3N-Api-Key`.

## Environment variables

See `.env.example` (empty placeholders only — never commit real values):

| Variable | What it is |
|---|---|
| `T3N_API_KEY` | Creator ETH private key (SIWE auth). Never logged. |
| `T3N_SUBSCRIBER_AGENT_KEY` | Subscriber org agent API key (`t3n_key_...`), used as `X-T3N-Api-Key` for stateless `invoke()`. Never the creator key. |
| `T3N_NODE_URL` | Node base URL. Default testnet: `https://cn-api.sg.testnet.t3n.terminal3.io` |
| `T3N_CREATOR_ORG` | Creator org DID (optional; needed for org-usage reads). |
| `PORT` | Backend server port. Default `5174`. |

## Deploy steps (testnet)

### 1. Build the contract

```bash
cd tee-contract
cargo test                                    # 14/14 expected
cargo build --release --target wasm32-wasip2  # plain cargo, not cargo-component
# artifact: target/wasm32-wasip2/release/veil_strategy.wasm
# expected: 198,935 bytes, sha256 b631da8d90c6eb2526f581945a13a1054a8abed79dc96119b6ec504cfbe58fde
```

Verify the artifact is a component before registering: first 8 bytes must
be `00 61 73 6d 0d 00 01 00` (component magic; a bare module would be
`00 61 73 6d 01 00 00 00`).

### 2. Creator: connect, create org, register contract

In a terminal where the creator key is exported:

```bash
export T3N_API_KEY="..."   # creator key, own terminal only
```

Then (via `src/t3/client.ts` `connectTenant` / `registerContract`, or the
SDK CLI):

```bash
npx -p @terminal3/t3n-sdk t3n org create --name "VeilSignal" --env testnet --json
# save the organisationDid — creating an org is NOT idempotent
```

Register the contract (tail `veil-strategy`, version `0.1.0` — version must
increase on every re-registration):

```ts
const result = await tenant.contracts.register({
  tail: "veil-strategy",
  version: "0.1.0",
  wasm: await readFile("tee-contract/target/wasm32-wasip2/release/veil_strategy.wasm"),
});
// result: { name: "z:<creator-tid>:veil-strategy", contract_id: <number> }
```

**Persist the `contract_id` immediately.** T3N returns it only from
`register`; there is no documented call to look it up later
(`tenant.contracts.versions(tail)` rows do not list it). Record it in
`docs/PROOF.md` when the live proof runs, and keep it in the deployment
notes — the map ACLs and every grant need it.

### 3. Creator: create the private config map

```ts
await tenant.maps.create({
  tail: "strategy-config",
  visibility: "private",
  writers: { only: [contractId] },
  readers: { only: [contractId] },  // REQUIRED — default is deny
});
```

Do the same for the `strategy-state` map (execution summaries, same ACL).
If a map already exists, catch `map already exists` and call
`tenant.maps.update(tail, { readers, writers })` with the new contractId.

### 4. Creator: store the config through the contract

```ts
await tenant.contracts.execute("veil-strategy", {
  version: "0.1.0",
  functionName: "store-config",
  input: { strategy_id: "veil-ma-crossover", version: "0.1.0",
           fast_period: 9, slow_period: 21,
           vol_threshold_bps: 250, min_confidence_bps: 15,
           max_position_bps: 1000 },
});
```

Self call — needs no grant. Never store config via `maps.entrySet`.

### 5. Subscriber: org, agent, funding

In a terminal where the **subscriber** key is exported:

```bash
npx -p @terminal3/t3n-sdk t3n org create --name "VeilSignal Subscriber" --env testnet --json
npx -p @terminal3/t3n-sdk t3n agent create --org "$ORG_DID" --name "Veil Subscriber Agent" --env testnet --json
# save agentDid AND apiKey (t3n_key_...) — the apiKey is shown once, cannot be recovered
npx -p @terminal3/t3n-sdk t3n agent fund --agent "$AGENT_DID" --amount 5000000 --note "veil proof" --env testnet
```

Do NOT use `--initial-credits` on agent creation — it funds from the org
balance, which is zero on a fresh org, so creation fails. Fund from the
admin's own balance afterwards. There is no call that shows an agent's
balance; keep track of what was funded. Agents start at zero and pay for
their own calls.

### 6. Creator: grant one function

```ts
await creatorClient.updateMemberDelegation(
  fanOutGrant({ grantee: subscriberAgentDid,
                contract_id: "z:<creator-tid>:veil-strategy",
                scopes: [], allowed_hosts: [] },
              ["evaluate-strategy"]),   // kebab-case, one function per row
);
```

Grants expire after 90 days by default. Revoke with
`removeMemberDelegationGrants([{ grantee, contract_id }])`.

### 7. Subscriber agent: invoke

```ts
const result = await invoke({
  baseUrl: getNodeUrl(),
  apiKey: process.env.T3N_SUBSCRIBER_AGENT_KEY!,
  request: {
    contract_id: "z:<creator-tid>:veil-strategy",
    contract_version: contractVersion,
    function_name: "evaluate-strategy",
    pii_did: creatorDid,
    input: { symbol: "BTC/USD", candles: [...] },
  },
});
```

Or run the whole flow end-to-end with the proof script (it writes
`docs/PROOF.md`):

```bash
export T3N_API_KEY="..."                # creator signing key
export T3N_SUBSCRIBER_AGENT_KEY="..."   # subscriber agent apiKey
node scripts/prove-two-identity.mjs
```

### 8. Run the backend + frontend (LOCAL demo server)

```bash
npm install
npm test            # 33/33 expected
npm run prove       # LOCAL PoC, 11 steps — until live keys are set
npm start           # node src/server.ts, port 5174, serves frontend/dist
```

The frontend is built separately (`cd frontend && npm install && npm run
build` → `frontend/dist`), served by the backend. The server's
`/api/status` reports `mode: "local"` until a real T3N mode is wired in;
do not present the demo server as a production service.

## Still blocked (as of 2026-11-30)

1. **Raw keys in a terminal.** The SDK's local signer needs the raw creator
   key in the process environment at run time. The Secure Vault holds both
   keys safely, but the vault cannot feed the signer — the live proof can
   only run from a terminal where the operator exports the keys
   themselves. Never paste a key in chat to work around this.
2. **A real subscriber agent key.** Two claim-page developer keys exist
   (creator + subscriber tenant identities), but no org agent has been
   created yet, so no `t3n_key_...` exists. A browser task is in progress
   (2026-11-30) to create the subscriber org + agent via the T3N dashboard;
   the resulting agent key must be stored via the Secure Vault reconnect
   form before the live proof can run.
3. **The org-delegation open question** can only be answered by the live
   proof with two separate keys/orgs (see `TECHNICAL_RECONNAISSANCE.md`
   §13.1).
4. **Contract registration size cap** is unpublished; VeilSignal's artifact
   (198,935 bytes) is below EscrowLens's proven 202,440-byte registration,
   but the cap itself is unknown.

## Rollback / re-deploy

- Re-registering the same or a lower contract version fails; bump
  `version` in `tee-contract/Cargo.toml` (package version) and the WIT
  world, rebuild, re-register, then update both maps' ACLs to the new
  `contractId` via `maps.update`.
- To revoke all subscriber access: `member-delegation-update` with
  `grants: []`, or `revokeMemberDelegationForOrg(orgTid)`.
- To wipe the creator's config: self-call `forget-config` (deletes config
  and summary).
