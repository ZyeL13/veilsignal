// VeilSignal — two-identity proof of concept.
// Mode: REAL T3N when T3N_CREATOR_KEY + T3N_SUBSCRIBER_AGENT_KEY are set
// (and the contract WASM exists at tee-contract/target/wasm32-wasip2/release/veil_strategy.wasm);
// otherwise LOCAL simulator with identical steps and a banner
// "LOCAL SIMULATION — not T3N evidence".
// Writes docs/PROOF.md with the run output (mode labelled).
// No key is ever logged. Config values are never printed.

import { writeFile, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { LocalT3, InvokeError403 } from "../src/simulator.ts";
import { DEMO_CONFIG, fixtureFor, CONTRACT_VERSION, CONTRACT_TAIL } from "../src/fixtures.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WASM_PATH = join(ROOT, "tee-contract", "target", "wasm32-wasip2", "release", "veil_strategy.wasm");

const lines = [];
const log = (s = "") => {
  lines.push(s);
  console.log(s);
};

function step(n, title) {
  log(`\n[Step ${n}] ${title}`);
}

function pass(msg) {
  log(`  PASS: ${msg}`);
}

function fail(msg) {
  log(`  FAIL: ${msg}`);
  process.exitCode = 1;
}

function assertNoConfigFields(obj, label) {
  const s = JSON.stringify(obj);
  const banned = ["fast_period", "slow_period", "vol_threshold_bps", "min_confidence_bps", "max_position_bps"];
  let leaked = false;
  for (const k of banned) {
    if (s.includes(k)) {
      fail(`${label} leaked config field ${k}`);
      leaked = true;
    }
  }
  if (!leaked) pass(`${label} contains no config fields`);
}

async function runLocal() {
  const mode = "LOCAL";
  log("VeilSignal two-identity PoC");
  log("Mode: LOCAL SIMULATION — not T3N evidence");
  log("Reason: no T3N API keys set (T3N_CREATOR_KEY / T3N_SUBSCRIBER_AGENT_KEY absent).");
  log("The same steps run against real T3N when keys + contract WASM are present.");

  const t3 = new LocalT3();
  step(1, "Creator connects (local identity)");
  const creator = t3.connect("creator");
  log(`  creator did: ${creator.did}`);
  pass("creator DID issued (local, clearly fake prefix)");

  step(2, "Creator registers contract veil-strategy v0.1.0");
  const reg = t3.registerContract(creator.did, {});
  log(`  contract: ${reg.name} (id ${reg.contract_id})`);
  pass("contract registered");

  step(3, "Creator creates private strategy-config map (contract-only ACL)");
  t3.createConfigMap(creator.did, reg.contract_id);
  pass("private map created (readers/writers: contract only)");

  step(4, "Creator stores config through self-only store-config");
  t3.execute({ callerDid: creator.did, contractId: reg.name, functionName: "store-config", input: { ...DEMO_CONFIG } });
  pass("config stored (values never printed)");

  step(5, "Subscriber connects (separate identity)");
  const subscriber = t3.connect("subscriber");
  const agent = t3.connect("subscriber-agent");
  log(`  subscriber did: ${subscriber.did}`);
  log(`  subscriber agent did: ${agent.did}`);
  pass("second identity issued");

  const candles = fixtureFor("BTC/USD");
  const input = { symbol: "BTC/USD", candles };

  step(6, "Subscriber agent invokes evaluate-strategy WITHOUT a grant (expect 403)");
  try {
    t3.agentInvoke({ agentDid: agent.did, contractId: reg.name, functionName: "evaluate-strategy", piiDid: creator.did, input });
    fail("invoke without grant unexpectedly succeeded");
  } catch (err) {
    if (err instanceof InvokeError403 && err.status === 403) {
      pass(`rejected with 403 function_not_delegated (${err.reason})`);
    } else {
      fail(`wrong error: ${err.message}`);
    }
  }

  step(7, "Creator grants evaluate-strategy to the subscriber agent (one function only)");
  t3.grant({ ownerDid: creator.did, granteeDid: agent.did, functionName: "evaluate-strategy", contractId: reg.name });
  pass("grant recorded");

  step(8, "Subscriber agent invokes evaluate-strategy WITH the grant (expect minimized result)");
  let result;
  try {
    result = t3.agentInvoke({ agentDid: agent.did, contractId: reg.name, functionName: "evaluate-strategy", piiDid: creator.did, input });
    log(`  result: ${JSON.stringify(result)}`);
    pass(`authorized invoke succeeded, signal=${result.signal}`);
  } catch (err) {
    fail(`granted invoke failed: ${err.message}`);
  }
  if (result) assertNoConfigFields(result, "evaluate result");

  step(9, "Subscriber agent invokes store-config (expect 403 — self-only + not granted)");
  try {
    t3.agentInvoke({ agentDid: agent.did, contractId: reg.name, functionName: "store-config", piiDid: creator.did, input: { ...DEMO_CONFIG } });
    fail("delegated store-config unexpectedly succeeded");
  } catch (err) {
    if (err instanceof InvokeError403) pass("delegated store-config refused with 403");
    else fail(`wrong error: ${err.message}`);
  }

  step(10, "Creator revokes the grant; subscriber invokes again (expect 403)");
  t3.revoke({ ownerDid: creator.did, granteeDid: agent.did, functionName: "evaluate-strategy", contractId: reg.name });
  try {
    t3.agentInvoke({ agentDid: agent.did, contractId: reg.name, functionName: "evaluate-strategy", piiDid: creator.did, input });
    fail("invoke after revoke unexpectedly succeeded");
  } catch (err) {
    if (err instanceof InvokeError403) pass("revoked invoke rejected with 403 function_not_delegated");
    else fail(`wrong error: ${err.message}`);
  }

  step(11, "Activity log (LOCAL audit trail)");
  for (const e of t3.getActivityLog()) {
    log(`  #${e.seq} ${e.function} actor=${e.actor.slice(0, 22)}… on_behalf_of=${e.on_behalf_of.slice(0, 22)}… outcome=${e.outcome} mode=${e.mode}`);
  }
  const denied = t3.getActivityLog().filter((e) => e.outcome === "denied").length;
  const ok = t3.getActivityLog().filter((e) => e.outcome === "success").length;
  pass(`audit log: ${ok} success, ${denied} denied entries`);

  return { mode, result };
}

async function runReal() {
  const mode = "T3N-TESTNET";
  log("VeilSignal two-identity PoC");
  log("Mode: REAL T3N TESTNET");
  const client = await import("../src/t3/client.ts");

  step(1, "Creator connects to T3N testnet (SIWE)");
  const creatorKey = process.env.T3N_CREATOR_KEY;
  const session = await client.connectTenant(creatorKey);
  log(`  creator did: ${session.tenantDid}`);
  log(`  node: ${session.baseUrl}`);
  pass("creator authenticated, tenant DID read from session");

  let wasmBytes;
  try {
    wasmBytes = await readFile(WASM_PATH);
  } catch {
    fail(`contract WASM not found at ${WASM_PATH} — build tee-contract first (cargo build --release --target wasm32-wasip2)`);
    return { mode, result: null };
  }
  step(2, "Creator registers contract veil-strategy v0.1.0");
  const reg = await client.registerContract(session.tenant, wasmBytes);
  log(`  contract: ${reg.name} (id ${reg.contract_id})`);
  pass("contract registered on testnet");

  step(3, "Creator creates private strategy-config map (contract-only ACL)");
  await client.ensureConfigMap(session.tenant, reg.contract_id);
  pass("private map created");

  step(4, "Creator stores config through self-only store-config");
  await client.storeConfig(session.tenant, { ...DEMO_CONFIG });
  pass("config stored (values never printed)");

  step(5, "Subscriber agent identity (API key credential)");
  const agentKey = process.env.T3N_SUBSCRIBER_AGENT_KEY;
  const who = await client.whoamiAgent({ baseUrl: session.baseUrl, apiKey: agentKey });
  const agentDid = who.did;
  log(`  subscriber agent did: ${agentDid}`);
  pass("agent DID resolved from its own credential");

  const candles = fixtureFor("BTC/USD");
  const input = { symbol: "BTC/USD", candles };
  const contractId = reg.name;

  step(6, "Subscriber agent invokes evaluate-strategy WITHOUT a grant (expect 403)");
  try {
    await client.agentInvoke({ baseUrl: session.baseUrl, apiKey: agentKey, contractId, version: CONTRACT_VERSION, functionName: "evaluate-strategy", piiDid: session.tenantDid, input });
    fail("invoke without grant unexpectedly succeeded");
  } catch (err) {
    if (err && (err.status === 403 || /403/.test(err.message ?? ""))) pass("rejected with 403 (function_not_delegated in dropped body)");
    else fail(`wrong error: ${err?.message ?? err}`);
  }

  step(7, "Creator grants evaluate-strategy to the subscriber agent (one function only)");
  await client.grantFunction(session.t3n, agentDid, contractId, "evaluate-strategy");
  pass("grant written via updateMemberDelegation(fanOutGrant(...))");

  step(8, "Subscriber agent invokes evaluate-strategy WITH the grant");
  let result = null;
  try {
    result = await client.agentInvoke({ baseUrl: session.baseUrl, apiKey: agentKey, contractId, version: CONTRACT_VERSION, functionName: "evaluate-strategy", piiDid: session.tenantDid, input });
    log(`  result: ${JSON.stringify(result)}`);
    pass(`authorized invoke succeeded, signal=${result?.signal}`);
  } catch (err) {
    fail(`granted invoke failed: ${err?.message ?? err}`);
  }
  if (result) assertNoConfigFields(result, "evaluate result");

  step(9, "Subscriber agent invokes store-config (expect 403)");
  try {
    await client.agentInvoke({ baseUrl: session.baseUrl, apiKey: agentKey, contractId, version: CONTRACT_VERSION, functionName: "store-config", piiDid: session.tenantDid, input: { ...DEMO_CONFIG } });
    fail("delegated store-config unexpectedly succeeded");
  } catch (err) {
    if (err && (err.status === 403 || /403/.test(err.message ?? ""))) pass("delegated store-config refused with 403");
    else fail(`wrong error: ${err?.message ?? err}`);
  }

  step(10, "Creator revokes the grant; subscriber invokes again (expect 403)");
  await client.revokeFunction(session.t3n, agentDid, contractId);
  try {
    await client.agentInvoke({ baseUrl: session.baseUrl, apiKey: agentKey, contractId, version: CONTRACT_VERSION, functionName: "evaluate-strategy", piiDid: session.tenantDid, input });
    fail("invoke after revoke unexpectedly succeeded");
  } catch (err) {
    if (err && (err.status === 403 || /403/.test(err.message ?? err))) pass("revoked invoke rejected with 403");
    else fail(`wrong error: ${err?.message ?? err}`);
  }

  step(11, "Activity log (T3N org audit trail)");
  try {
    const activity = await client.getActivityLog(session.t3n, { limit: 20 });
    log(`  ${JSON.stringify(activity).slice(0, 2000)}`);
    pass("activity log read");
  } catch (err) {
    fail(`activity log read failed: ${err?.message ?? err}`);
  }

  return { mode, result };
}

const hasRealKeys = Boolean(process.env.T3N_CREATOR_KEY && process.env.T3N_SUBSCRIBER_AGENT_KEY);
const started = new Date();
let outcome;
try {
  outcome = hasRealKeys ? await runReal() : await runLocal();
} catch (err) {
  fail(`PoC aborted: ${err?.message ?? err}`);
  outcome = { mode: hasRealKeys ? "T3N-TESTNET" : "LOCAL", result: null };
}

const finished = new Date();
const proof = [
  "# VeilSignal — two-identity proof of concept",
  "",
  `Run: ${started.toISOString()} – ${finished.toISOString()}`,
  `Mode: ${outcome.mode === "LOCAL" ? "LOCAL SIMULATION — not T3N evidence" : "REAL T3N TESTNET"}`,
  outcome.mode === "LOCAL"
    ? "No T3N API keys were set (T3N_CREATOR_KEY / T3N_SUBSCRIBER_AGENT_KEY absent), so the identical steps ran against the LOCAL simulator (src/simulator.ts). No key has been claimed; the real path is implemented in src/t3/client.ts and runs when keys + contract WASM are present."
    : "Run against live T3N testnet with real keys (keys never logged).",
  "",
  "## Steps",
  "",
  "```",
  ...lines,
  "```",
  "",
  `Result: ${process.exitCode ? "FAILED — see FAIL lines above" : "PASSED — all steps behaved as specified"}`,
  "",
  "Contract: `veil-strategy` v0.1.0. Strategy: EMA crossover with ATR volatility guard.",
  "No private config value appears in this document.",
  "",
].join("\n");

await writeFile(join(ROOT, "docs", "PROOF.md"), proof);
console.log(`\nWrote docs/PROOF.md (mode: ${outcome.mode})`);
