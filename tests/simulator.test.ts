// Simulator grant-matrix tests — the delegation semantics the real T3N
// member-delegation flow enforces (403 function_not_delegated).
import test from "node:test";
import assert from "node:assert/strict";
import { LocalT3, InvokeError403, localDid, callerKeyHex } from "../src/simulator.ts";
import { DEMO_CONFIG, fixtureFor } from "../src/fixtures.ts";

function setup() {
  const t3 = new LocalT3();
  const creatorDid = t3.connect("creator").did;
  const agentDid = t3.connect("subscriber-agent").did;
  const otherDid = t3.connect("outsider").did;
  const { name, contract_id } = t3.registerContract(creatorDid, {});
  t3.createConfigMap(creatorDid, contract_id);
  t3.execute({ callerDid: creatorDid, contractId: name, functionName: "store-config", input: { ...DEMO_CONFIG } });
  const input = { symbol: "BTC/USD", candles: fixtureFor("BTC/USD") };
  return { t3, creatorDid, agentDid, otherDid, contractId: name, numericId: contract_id, input };
}

function assert403(fn: () => unknown, label: string) {
  assert.throws(
    fn,
    (err: unknown) => {
      assert.ok(err instanceof InvokeError403, `${label}: not InvokeError403`);
      assert.equal((err as InvokeError403).status, 403);
      assert.equal((err as InvokeError403).reason, "function_not_delegated");
      return true;
    },
    label,
  );
}

test("local DIDs are deterministic and clearly fake", () => {
  assert.equal(localDid("creator"), localDid("creator"));
  assert.notEqual(localDid("creator"), localDid("subscriber"));
  assert.match(localDid("creator"), /^did:t3n:local-[0-9a-f]{40}$/);
});

test("grant matrix: no grant -> 403", () => {
  const s = setup();
  assert403(
    () => s.t3.agentInvoke({ agentDid: s.agentDid, contractId: s.contractId, functionName: "evaluate-strategy", piiDid: s.creatorDid, input: s.input }),
    "no grant",
  );
});

test("grant matrix: wrong function granted -> 403 on evaluate", () => {
  const s = setup();
  s.t3.grant({ ownerDid: s.creatorDid, granteeDid: s.agentDid, functionName: "get-execution-summary", contractId: s.contractId });
  assert403(
    () => s.t3.agentInvoke({ agentDid: s.agentDid, contractId: s.contractId, functionName: "evaluate-strategy", piiDid: s.creatorDid, input: s.input }),
    "wrong function",
  );
  // ...but the granted function works.
  const summary = s.t3.agentInvoke({ agentDid: s.agentDid, contractId: s.contractId, functionName: "get-execution-summary", piiDid: s.creatorDid, input: {} });
  assert.deepEqual(summary, { total: 0, buys: 0, sells: 0, holds: 0, vol_guard_trips: 0, last_signal: null, last_timestamp_ms: null });
});

test("grant matrix: granted evaluate succeeds, result has no config fields", () => {
  const s = setup();
  s.t3.grant({ ownerDid: s.creatorDid, granteeDid: s.agentDid, functionName: "evaluate-strategy", contractId: s.contractId });
  const result = s.t3.agentInvoke({ agentDid: s.agentDid, contractId: s.contractId, functionName: "evaluate-strategy", piiDid: s.creatorDid, input: s.input }) as Record<string, unknown>;
  assert.equal(result.signal, "BUY");
  assert.equal(result.symbol, "BTC/USD");
  const text = JSON.stringify(result);
  for (const k of ["fast_period", "slow_period", "vol_threshold_bps", "min_confidence_bps", "max_position_bps"]) {
    assert.ok(!text.includes(k), `result leaked ${k}`);
  }
  // Summary increments for the creator (on_behalf_of), not the agent.
  const summary = s.t3.execute({ callerDid: s.creatorDid, contractId: s.contractId, functionName: "get-execution-summary" }) as Record<string, unknown>;
  assert.equal(summary.total, 1);
  assert.equal(summary.buys, 1);
});

test("grant matrix: revoked grant -> 403", () => {
  const s = setup();
  s.t3.grant({ ownerDid: s.creatorDid, granteeDid: s.agentDid, functionName: "evaluate-strategy", contractId: s.contractId });
  s.t3.agentInvoke({ agentDid: s.agentDid, contractId: s.contractId, functionName: "evaluate-strategy", piiDid: s.creatorDid, input: s.input });
  const { revoked } = s.t3.revoke({ ownerDid: s.creatorDid, granteeDid: s.agentDid, functionName: "evaluate-strategy", contractId: s.contractId });
  assert.equal(revoked, true);
  assert403(
    () => s.t3.agentInvoke({ agentDid: s.agentDid, contractId: s.contractId, functionName: "evaluate-strategy", piiDid: s.creatorDid, input: s.input }),
    "revoked",
  );
});

test("grant matrix: a different agent without a grant -> 403", () => {
  const s = setup();
  s.t3.grant({ ownerDid: s.creatorDid, granteeDid: s.agentDid, functionName: "evaluate-strategy", contractId: s.contractId });
  assert403(
    () => s.t3.agentInvoke({ agentDid: s.otherDid, contractId: s.contractId, functionName: "evaluate-strategy", piiDid: s.creatorDid, input: s.input }),
    "other agent",
  );
});

test("delegated store-config is refused even if granted (contract self-only)", () => {
  const s = setup();
  s.t3.grant({ ownerDid: s.creatorDid, granteeDid: s.agentDid, functionName: "store-config", contractId: s.contractId });
  assert403(
    () => s.t3.agentInvoke({ agentDid: s.agentDid, contractId: s.contractId, functionName: "store-config", piiDid: s.creatorDid, input: { ...DEMO_CONFIG } }),
    "delegated store-config",
  );
  // And without any grant it is also 403.
  const s2 = setup();
  assert403(
    () => s2.t3.agentInvoke({ agentDid: s2.agentDid, contractId: s2.contractId, functionName: "store-config", piiDid: s2.creatorDid, input: { ...DEMO_CONFIG } }),
    "delegated store-config without grant",
  );
});

test("self execute needs no grant; no config -> 'no strategy configured'", () => {
  const t3 = new LocalT3();
  const creatorDid = t3.connect("creator").did;
  const { name, contract_id } = t3.registerContract(creatorDid, {});
  t3.createConfigMap(creatorDid, contract_id);
  assert.throws(
    () => t3.execute({ callerDid: creatorDid, contractId: name, functionName: "evaluate-strategy", input: { symbol: "BTC/USD", candles: fixtureFor("BTC/USD") } }),
    /no strategy configured/,
  );
  const meta = t3.execute({ callerDid: creatorDid, contractId: name, functionName: "get-public-metadata" }) as Record<string, unknown>;
  assert.equal(meta.strategy_id, "veil-ma-crossover");
});

test("audit log records denied + success with mode local", () => {
  const s = setup();
  assert403(
    () => s.t3.agentInvoke({ agentDid: s.agentDid, contractId: s.contractId, functionName: "evaluate-strategy", piiDid: s.creatorDid, input: s.input }),
    "denied",
  );
  s.t3.grant({ ownerDid: s.creatorDid, granteeDid: s.agentDid, functionName: "evaluate-strategy", contractId: s.contractId });
  s.t3.agentInvoke({ agentDid: s.agentDid, contractId: s.contractId, functionName: "evaluate-strategy", piiDid: s.creatorDid, input: s.input });
  const log = s.t3.getActivityLog();
  assert.ok(log.some((e) => e.outcome === "denied" && e.function === "evaluate-strategy"));
  assert.ok(log.some((e) => e.outcome === "success" && e.function === "evaluate-strategy"));
  assert.ok(log.every((e) => e.mode === "local"));
  // Newest first.
  for (let i = 1; i < log.length; i++) assert.ok(log[i - 1].seq > log[i].seq);
});

test("usage is labelled simulated", () => {
  const s = setup();
  const u = s.t3.getUsage();
  assert.equal(u.mode, "local");
  assert.equal(u.credits, "simulated");
  assert.match(u.note, /Simulated/);
});

test("caller key is hex of the DID string bytes", () => {
  assert.equal(callerKeyHex("did:t3n:local-aa"), Buffer.from("did:t3n:local-aa", "utf8").toString("hex"));
});
