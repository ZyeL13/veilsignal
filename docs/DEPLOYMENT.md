# VeilSignal — Deployment

How to deploy VeilSignal on Terminal 3 testnet. The live T3N proof is
**DONE** (2026-11-30, 15:21–15:30 WIB): contract
`z:da8e2c09f12f528feddf677d92d499b8c9a1d0a4:veil-strategy`, id **1221**,
registered, maps created, config stored, ungranted invoke → 403,
grant → BTC/USD BUY, delegated `store-config` → 403, revoke → 403.
Full evidence in `docs/PROOF.md` (request IDs for every step). The
org-delegation open question is answered: the member grant alone sufficed.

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

## Demo hosting (Vercel) — LIVE at https://veilsignal.vercel.app

Deployed 2026-11-30 via the real Vercel CLI (`vercel --prod --yes`, project
`veilsignal`, team `zyels-projects`). The Vercel MCP connection is NOT
authorized for that team scope (`create_git_project` / `create_project` both
403), so the CLI — already logged in as `zyel13` from an earlier deploy — was
the deploy path. First deploy failed at runtime: Vercel auto-detected
`src/server.ts` as a server entrypoint by filename and deployed it as the root
function (`Invalid export found in module "/var/task/src/server.mjs"`, all
routes 500). Fixed by pinning `"framework": "vite"` in `vercel.json`;
redeploy verified live: landing 200, `GET /api/status` 200 (`mode: local`),
`POST /api/execute {"symbol":"BTC/USD"}` → BUY, `/api/strategies`,
`/api/config-status` (`configured: true`), `/api/audit` all 200.

The hosted demo is the **LOCAL simulator**, not T3N evidence — the UI
labels it as such. No keys or env vars are needed.

- `vercel.json`: build command installs + builds the frontend, then runs
  `node scripts/build-api.mjs`; `outputDirectory: frontend/dist`; rewrite
  `/api/(.*)` → `/api/index` (Vercel preserves the original request path
  through the rewrite, so the handler routes `/api/status`, `/api/execute`,
  etc. as usual).
- `api/index.ts`: the serverless entry. It reuses the exact request handler
  from `src/server.ts` (`createRequestHandler`, extracted so local
  `node src/server.ts` behavior is unchanged) with **one module-level demo
  state** (`createDemoState()`) reused across warm invocations.
- `scripts/build-api.mjs`: esbuild-bundles `src/server.ts` (+ simulator,
  strategy, fixtures, paper) into `api/server.bundle.mjs` (gitignored).
  Pre-bundling is deliberate: Vercel's built-in TS compilation cannot be
  relied on for this repo's explicit `.ts` import specifiers.
- **Per-instance state (honest caveat):** a cold start re-bootstraps the
  demo state — the grant is pre-applied at bootstrap so execute works, but
  the paper portfolio and audit log reset on cold start. Two concurrent
  instances do not share state. This is fine for a demo; it is not a
  production backend.
- Frontend/server shape fixes (2026-11-30): the client layer in
  `frontend/src/api.ts` normalizes the server's wrapped responses
  (`{strategies: [...]}`, `{entries: [...]}`, `{result, paper}`) and the
  snake_case strategy fields into the typed client shapes; it also maps
  `paper.pnl: null → 0` (BUY realises nothing yet) and the position object
  to a qty number — without these, the first BUY crashed the Terminal tab
  (`fmtUsd(null)`) and the Marketplace tab rendered nothing. Validated
  against the live local server (`/tmp/e2e-check.mjs` output in the hosting
  run, plus `npm test` 33/33 and the simulated serverless handler:
  `GET /api/status` 200 `mode: local`, `POST /api/execute BTC/USD` → BUY).

### Deploy

Deployed via the real Vercel CLI (already logged in as `zyel13`):

```bash
vercel --prod --yes   # from the repo root; uses vercel.json (framework: vite)
```

Redeploys: same command. The Vercel MCP connection cannot deploy (not
authorized for the `zyels-projects` team scope — `create_git_project` and
`create_project` both return HTTP 403 on it); the CLI is the deploy path
until that scope is granted.

Live verification (2026-11-30, after the `framework: vite` fix): landing 200,
`GET /api/status` 200 (`mode: local`), `POST /api/execute {"symbol":"BTC/USD"}`
→ BUY, `/api/strategies`, `/api/config-status`, `/api/audit` all 200.

## Previously blocked, now resolved (2026-11-30)

1. **Raw keys in a terminal.** The SDK's local signer needs the raw creator
   key in the process environment at run time. The live proof ran from the
   operator's own Termux terminal with the key exported there; the vault
   cannot feed the signer. Never paste a key in chat to work around this.
2. **A real subscriber agent key.** Created via the Termux CLI: org
   `did:t3n:3b8805eed7…`, agent `did:t3n:3b10c3ff…`, funded 5,000,000
   credits (tx seq_no 25813); the `t3n_key_...` API key is stored in the
   Secure Vault (`custom.terminal3-agent`) and verified live via `whoami`.
3. **The org-delegation open question** — answered by the live proof: the
   member grant alone sufficed; no org-delegation grant was needed.
4. **Contract registration size cap** is unpublished; VeilSignal's artifact
   (198,935 bytes) registered fine (id 1221).

## Rollback / re-deploy

- Re-registering the same or a lower contract version fails; bump
  `version` in `tee-contract/Cargo.toml` (package version) and the WIT
  world, rebuild, re-register, then update both maps' ACLs to the new
  `contractId` via `maps.update`.
- To revoke all subscriber access: `member-delegation-update` with
  `grants: []`, or `revokeMemberDelegationForOrg(orgTid)`.
- To wipe the creator's config: self-call `forget-config` (deletes config
  and summary).
