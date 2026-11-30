// VeilSignal — LIVE T3N proof, creator side (Termux-ready, standalone).
//
// Runs on the creator's own machine (Termux / laptop) with the creator's
// developer key. Depends ONLY on @terminal3/t3n-sdk + node builtins —
// no repo imports. Install once in the working dir first:
//   npm install @terminal3/t3n-sdk
//
// Env:
//   T3N_API_KEY   creator developer key (ETH private key, 0x + 64 hex).
//                 NEVER paste it in chat; export it in your own terminal.
//   AGENT_DID     subscriber agent DID (did:t3n:...), needed for GRANT=1.
//   WASM_PATH     path to veil_strategy.wasm (default ./veil_strategy.wasm).
//   CONTRACT_ID   numeric contract id from step 1 (needed for GRANT=1).
//
// Step 1 (default): connect -> register contract -> create private maps ->
//   store demo config through the contract's self-only store-config.
//   Prints the creator DID, contract name, and numeric contract_id.
//   KEEP the contract_id: T3N returns it only from register.
// Step 2 (GRANT=1): connect -> grant evaluate-strategy to AGENT_DID on
//   CONTRACT_ID (member-delegation edge) -> read back the delegation doc.
//   Run this ONLY after the ungranted invoke has been tested (expect 403).
// Step 3 (REVOKE=1): connect -> remove the agent's grant rows on
//   CONTRACT_ID -> read back the delegation doc (expect empty grants).
//   Run this ONLY after the granted invoke + the store-config 403 are done.

import { readFileSync } from "node:fs";
import {
  T3nClient,
  TenantClient,
  setEnvironment,
  getNodeUrl,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  fanOutGrant,
  readOnlyScopes,
  NODE_URLS,
} from "@terminal3/t3n-sdk";

const DEMO_CONFIG = {
  strategy_id: "veil-ma-crossover",
  version: "0.1.0",
  fast_period: 9,
  slow_period: 21,
  vol_threshold_bps: 250,
  min_confidence_bps: 15,
  max_position_bps: 1000,
};

const TAIL = "veil-strategy";
const VERSION = "0.1.0";
const GRANT_MODE = process.env.GRANT === "1";
const REVOKE_MODE = process.env.REVOKE === "1";

function reqEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`missing required env var: ${name}`);
  return v;
}

async function connectTenant(privateKey) {
  setEnvironment("testnet");
  const wasmComponent = await loadWasmComponent();
  const address = eth_get_address(privateKey);
  const t3n = new T3nClient({
    trustAnchor: await resolveTrustAnchor("testnet"),
    wasmComponent,
    handlers: { EthSign: metamask_sign(address, undefined, privateKey) },
  });
  await t3n.handshake();
  const did = await t3n.authenticate(createEthAuthInput(address));
  const tenantDid = did.value;
  const baseUrl = NODE_URLS.testnet ?? getNodeUrl();
  const tenant = new TenantClient({ t3n, tenantDid, environment: "testnet", baseUrl });
  await tenant.tenant.me();
  return { t3n, tenant, tenantDid };
}

async function ensureMaps(tenant, contractId) {
  for (const tail of ["strategy-config", "strategy-state"]) {
    try {
      await tenant.maps.create({
        tail,
        visibility: "private",
        writers: { only: [contractId] },
        readers: { only: [contractId] },
      });
      console.log(`map created: ${tail} (contract-only ACL)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/already exists/i.test(msg)) {
        await tenant.maps.update(tail, {
          readers: { only: [contractId] },
          writers: { only: [contractId] },
        });
        console.log(`map exists, ACL updated: ${tail}`);
      } else {
        throw err;
      }
    }
  }
}

async function main() {
  const privateKey = reqEnv("T3N_API_KEY");
  const { t3n, tenant, tenantDid } = await connectTenant(privateKey);
  console.log(`connected as creator: ${tenantDid}`);

  if (REVOKE_MODE) {
    const agentDid = reqEnv("AGENT_DID");
    const contractId = reqEnv("CONTRACT_ID");
    if (!contractId.startsWith("z:")) {
      throw new Error(
        `CONTRACT_ID must be the contract NAME (z:...), not the numeric id — got "${contractId}".`,
      );
    }
    await t3n.removeMemberDelegationGrants([{ grantee: agentDid, contract_id: contractId }]);
    console.log("grant revoked:", agentDid, "on", contractId);
    const doc = await t3n.getMemberDelegation();
    console.log("delegation read-back grants:", JSON.stringify(doc?.grants ?? doc));
    return;
  }

  if (GRANT_MODE) {
    const agentDid = reqEnv("AGENT_DID");
    // The grant binds to the contract NAME (z:...), NOT the numeric id:
    // the node rejects a numeric contract_id with "invalid contract_id".
    const contractId = reqEnv("CONTRACT_ID");
    if (!contractId.startsWith("z:")) {
      throw new Error(
        `CONTRACT_ID must be the contract NAME (z:...), not the numeric id — got "${contractId}". ` +
          `Re-run with CONTRACT_ID="z:<creator-tid>:veil-strategy".`,
      );
    }
    const grants = fanOutGrant(
      {
        grantee: agentDid,
        contract_id: contractId,
        scopes: readOnlyScopes([]),
        allowed_hosts: [],
      },
      ["evaluate-strategy"],
    );
    const res = await t3n.updateMemberDelegation(grants);
    console.log("grant applied: evaluate-strategy ->", agentDid);
    console.log("preserved rows:", JSON.stringify(res?.preservedRows ?? res));
    const doc = await t3n.getMemberDelegation();
    console.log("delegation read-back grants:", JSON.stringify(doc?.grants ?? doc));
    return;
  }

  const wasmPath = process.env.WASM_PATH ?? "./veil_strategy.wasm";
  const wasmBytes = readFileSync(wasmPath);
  console.log(`wasm loaded: ${wasmPath} (${wasmBytes.length} bytes)`);
  const reg = await tenant.contracts.register({ tail: TAIL, version: VERSION, wasm: wasmBytes });
  console.log("contract registered:");
  console.log(`  name: ${reg.name}`);
  console.log(`  contract_id: ${reg.contract_id}`);
  await ensureMaps(tenant, reg.contract_id);
  await tenant.contracts.execute(TAIL, {
    version: VERSION,
    functionName: "store-config",
    input: DEMO_CONFIG,
  });
  console.log("config stored through self-only store-config (values never printed)");
  console.log("---");
  console.log(`CREATOR_DID=${tenantDid}`);
  console.log(`CONTRACT_NAME=${reg.name}`);
  console.log(`CONTRACT_ID=${reg.contract_id}`);
  console.log("Send these three lines to yè. Do NOT run GRANT=1 yet.");
}

main().catch((err) => {
  console.error("FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
