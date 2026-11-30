// VeilSignal — LOCAL T3N simulator.
// Implements the T3N surface with IDENTICAL semantics to the real delegation
// model (SPEC + docs/RECON_NOTES.md §7), labelled LOCAL everywhere.
// It is a development stand-in ONLY: no real TEE, no real credits, no real DIDs.
// Every audit entry carries mode: "local". Never present LOCAL results as T3N evidence.

import { createHash } from "node:crypto";
import {
  evaluateStrategy,
  validateConfig,
  ERR_NO_CONFIG,
  type Candle,
  type EvaluateResult,
  type StrategyConfig,
} from "./strategy.ts";
import { PUBLIC_METADATA, CONTRACT_TAIL, CONTRACT_VERSION } from "./fixtures.ts";

export const LOCAL_MODE = "local" as const;

export type AuditOutcome = "success" | "denied" | "error";

export interface AuditEntry {
  seq: number;
  ts: number;
  actor: string;
  on_behalf_of: string;
  contract: string;
  function: string;
  outcome: AuditOutcome;
  mode: "local";
}

export interface Grant {
  granteeDid: string;
  contractId: string;
  functionName: string;
  validUntilSecs?: number;
}

export interface ExecutionSummary {
  total: number;
  buys: number;
  sells: number;
  holds: number;
  vol_guard_trips: number;
  last_signal: string | null;
  last_timestamp_ms: number | null;
}

/** Thrown when a delegated call lacks a grant — mirrors InvokeError 403. */
export class InvokeError403 extends Error {
  status = 403;
  reason = "function_not_delegated";
  constructor(message?: string) {
    super(message ?? "invoke request failed: server returned HTTP 403");
    this.name = "InvokeError403";
  }
}

function sha256Hex(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

/** Deterministic, clearly-fake local DID: did:t3n:local-<40 hex>. */
export function localDid(identity: string): string {
  return `did:t3n:local-${sha256Hex(`veilsignal-local:${identity}`).slice(0, 40)}`;
}

/** Tenant id: the 40-hex suffix of a did:t3n:... (local- prefix stripped). */
export function tidOf(did: string): string {
  const m = /^did:t3n:(?:local-)?([0-9a-f]{40})$/.exec(did);
  if (!m) throw new Error(`invalid did: ${did}`);
  return m[1];
}

/** Contract-side caller key: hex(calling_user_did()) — hex of the DID string bytes. */
export function callerKeyHex(did: string): string {
  return Buffer.from(did, "utf8").toString("hex");
}

export function canonicalContractName(ownerDid: string, tail: string): string {
  return `z:${tidOf(ownerDid)}:${tail}`;
}

const SELF_ONLY_FUNCTIONS = new Set(["store-config", "forget-config"]);
const DELEGATABLE_FUNCTIONS = new Set([
  "evaluate-strategy",
  "get-execution-summary",
  "validate-subscription",
  "get-public-metadata",
]);

interface RegisteredContract {
  name: string;
  tail: string;
  version: string;
  contract_id: number;
  ownerDid: string;
}

export interface ExecuteArgs {
  callerDid: string;
  contractId: string;
  functionName: string;
  input?: unknown;
}

export interface AgentInvokeArgs {
  agentDid: string;
  contractId: string;
  functionName: string;
  piiDid: string;
  input?: unknown;
}

function emptySummary(): ExecutionSummary {
  return {
    total: 0,
    buys: 0,
    sells: 0,
    holds: 0,
    vol_guard_trips: 0,
    last_signal: null,
    last_timestamp_ms: null,
  };
}

export class LocalT3 {
  readonly mode = LOCAL_MODE;
  private nextContractId = 1000;
  private contractsByName = new Map<string, RegisteredContract>();
  private contractsById = new Map<number, RegisteredContract>();
  private maps = new Map<string, { readers: number[]; writers: number[] }>();
  private configs = new Map<string, StrategyConfig>();
  private summaries = new Map<string, ExecutionSummary>();
  private grants = new Map<string, Grant>();
  private audit: AuditEntry[] = [];
  private seq = 0;

  connect(identity: string): { did: string } {
    return { did: localDid(identity) };
  }

  registerContract(
    ownerDid: string,
    opts: { tail?: string; version?: string; wasm?: Uint8Array } = {},
  ): { name: string; contract_id: number } {
    const tail = opts.tail ?? CONTRACT_TAIL;
    const version = opts.version ?? CONTRACT_VERSION;
    const name = canonicalContractName(ownerDid, tail);
    const existing = this.contractsByName.get(name);
    if (existing && existing.version === version) return { name, contract_id: existing.contract_id };
    if (existing) throw new Error(`version ${version} is not higher than current version ${existing.version}`);
    const contract_id = this.nextContractId++;
    const rec: RegisteredContract = { name, tail, version, contract_id, ownerDid };
    this.contractsByName.set(name, rec);
    this.contractsById.set(contract_id, rec);
    return { name, contract_id };
  }

  getContractId(name: string): number | null {
    return this.contractsByName.get(name)?.contract_id ?? null;
  }

  createConfigMap(ownerDid: string, contractId: number): { configMap: string; stateMap: string } {
    for (const tail of ["strategy-config", "strategy-state"]) {
      const key = `${ownerDid}:${tail}`;
      if (this.maps.has(key)) throw new Error("map already exists");
      this.maps.set(key, { readers: [contractId], writers: [contractId] });
    }
    return { configMap: "strategy-config", stateMap: "strategy-state" };
  }

  /** Owner-only map check used by the demo bootstrap; never returns config values. */
  mapExists(ownerDid: string, tail: string): boolean {
    return this.maps.has(`${ownerDid}:${tail}`);
  }

  storeConfig(ownerDid: string, config: StrategyConfig): { stored: boolean } {
    validateConfig(config);
    this.configs.set(callerKeyHex(ownerDid), { ...config });
    return { stored: true };
  }

  hasConfig(ownerDid: string): boolean {
    return this.configs.has(callerKeyHex(ownerDid));
  }

  /** Owner-only read, for the demo bootstrap / tests. NEVER expose via the API. */
  getConfigVersion(ownerDid: string): string | null {
    return this.configs.get(callerKeyHex(ownerDid))?.version ?? null;
  }

  grant(opts: {
    ownerDid: string;
    granteeDid: string;
    functionName: string;
    contractId: string;
    validUntilSecs?: number;
  }): Grant {
    const g: Grant = {
      granteeDid: opts.granteeDid,
      contractId: opts.contractId,
      functionName: opts.functionName,
      validUntilSecs: opts.validUntilSecs,
    };
    this.grants.set(grantKey(g), g);
    this.log({
      actor: opts.ownerDid,
      on_behalf_of: opts.ownerDid,
      contract: opts.contractId,
      function: `grant:${opts.functionName}`,
      outcome: "success",
    });
    return g;
  }

  revoke(opts: {
    ownerDid: string;
    granteeDid: string;
    functionName: string;
    contractId: string;
  }): { revoked: boolean } {
    const key = `${opts.granteeDid}|${opts.contractId}|${opts.functionName}`;
    const revoked = this.grants.delete(key);
    this.log({
      actor: opts.ownerDid,
      on_behalf_of: opts.ownerDid,
      contract: opts.contractId,
      function: `revoke:${opts.functionName}`,
      outcome: "success",
    });
    return { revoked };
  }

  hasGrant(granteeDid: string, contractId: string, functionName: string): boolean {
    const g = this.grants.get(`${granteeDid}|${contractId}|${functionName}`);
    if (!g) return false;
    if (g.validUntilSecs !== undefined && Date.now() / 1000 > g.validUntilSecs) return false;
    return true;
  }

  listGrants(): Grant[] {
    return [...this.grants.values()].map((g) => ({ ...g }));
  }

  /** Self call (owner calling their own contract). No grant needed. */
  execute(args: ExecuteArgs): unknown {
    const contract = this.contractsByName.get(args.contractId);
    if (!contract) {
      this.log({ actor: args.callerDid, on_behalf_of: args.callerDid, contract: args.contractId, function: args.functionName, outcome: "error" });
      throw new Error(`contract_not_registered: ${args.contractId}`);
    }
    try {
      const out = this.dispatch({
        callerDid: args.callerDid,
        delegated: false,
        contract,
        functionName: args.functionName,
        input: args.input,
      });
      this.log({ actor: args.callerDid, on_behalf_of: args.callerDid, contract: args.contractId, function: args.functionName, outcome: "success" });
      return out;
    } catch (err) {
      this.log({ actor: args.callerDid, on_behalf_of: args.callerDid, contract: args.contractId, function: args.functionName, outcome: "error" });
      throw err;
    }
  }

  /** Delegated agent call — the cross-tenant path. Requires a grant. */
  agentInvoke(args: AgentInvokeArgs): unknown {
    if (!this.hasGrant(args.agentDid, args.contractId, args.functionName)) {
      this.log({ actor: args.agentDid, on_behalf_of: args.piiDid, contract: args.contractId, function: args.functionName, outcome: "denied" });
      throw new InvokeError403(
        `Forbidden (function_not_delegated): ${args.agentDid} not permitted to act on behalf of ${args.piiDid} for ${args.contractId} ${args.functionName}`,
      );
    }
    const contract = this.contractsByName.get(args.contractId);
    if (!contract) {
      this.log({ actor: args.agentDid, on_behalf_of: args.piiDid, contract: args.contractId, function: args.functionName, outcome: "error" });
      throw new Error(`contract_not_registered: ${args.contractId}`);
    }
    try {
      const out = this.dispatch({
        callerDid: args.piiDid,
        delegated: true,
        contract,
        functionName: args.functionName,
        input: args.input,
      });
      this.log({ actor: args.agentDid, on_behalf_of: args.piiDid, contract: args.contractId, function: args.functionName, outcome: "success" });
      return out;
    } catch (err) {
      const outcome: AuditOutcome = err instanceof InvokeError403 ? "denied" : "error";
      this.log({ actor: args.agentDid, on_behalf_of: args.piiDid, contract: args.contractId, function: args.functionName, outcome });
      throw err;
    }
  }

  private dispatch(opts: {
    callerDid: string;
    delegated: boolean;
    contract: RegisteredContract;
    functionName: string;
    input?: unknown;
  }): unknown {
    const { callerDid, delegated, functionName, input } = opts;
    const key = callerKeyHex(callerDid);

    if (functionName === "get-public-metadata") {
      return { ...PUBLIC_METADATA };
    }
    if (SELF_ONLY_FUNCTIONS.has(functionName) && delegated) {
      // Contract-level second line: store/forget refuse every delegated call,
      // even if a grant for them somehow existed.
      throw new InvokeError403(
        `Forbidden (function_not_delegated): delegated calls may not invoke ${functionName}`,
      );
    }
    if (functionName === "store-config") {
      const config = input as StrategyConfig;
      validateConfig(config);
      this.configs.set(key, { ...config });
      return { stored: true };
    }
    if (functionName === "forget-config") {
      this.configs.delete(key);
      this.summaries.delete(`summary:${key}`);
      return { forgotten: true };
    }
    if (functionName === "validate-subscription") {
      const config = this.configs.get(key);
      return {
        authorized: config !== undefined,
        delegated,
        strategy_id: config?.strategy_id ?? null,
      };
    }
    if (functionName === "get-execution-summary") {
      return { ...(this.summaries.get(`summary:${key}`) ?? emptySummary()) };
    }
    if (functionName === "evaluate-strategy") {
      const config = this.configs.get(key);
      if (!config) throw new Error(ERR_NO_CONFIG);
      const evalInput = input as { symbol: string; candles: Candle[]; request_id?: string };
      const result: EvaluateResult = evaluateStrategy(config, evalInput, {
        callerKey: key,
        timestampMs: Date.now(),
      });
      const summary = this.summaries.get(`summary:${key}`) ?? emptySummary();
      summary.total += 1;
      if (result.signal === "BUY") summary.buys += 1;
      else if (result.signal === "SELL") summary.sells += 1;
      else summary.holds += 1;
      if (result.vol_guard_triggered) summary.vol_guard_trips += 1;
      summary.last_signal = result.signal;
      summary.last_timestamp_ms = result.timestamp_ms;
      this.summaries.set(`summary:${key}`, summary);
      return result;
    }
    if (!DELEGATABLE_FUNCTIONS.has(functionName)) {
      throw new Error(`unknown function: ${functionName}`);
    }
    throw new Error(`unknown function: ${functionName}`);
  }

  getActivityLog(): AuditEntry[] {
    // Newest first, like the real getActivityLog.
    return [...this.audit].sort((a, b) => b.seq - a.seq);
  }

  /** Simulated usage — no real T3N credits exist in LOCAL mode. */
  getUsage(): {
    mode: "local";
    credits: "simulated";
    note: string;
    executions: number;
    grants: number;
  } {
    return {
      mode: "local",
      credits: "simulated",
      note: "Simulated usage — no real T3N credits consumed.",
      executions: this.audit.filter((e) => e.outcome === "success").length,
      grants: this.grants.size,
    };
  }

  private log(entry: Omit<AuditEntry, "seq" | "ts" | "mode">): void {
    this.seq += 1;
    this.audit.push({ seq: this.seq, ts: Date.now(), mode: "local", ...entry });
  }
}

function grantKey(g: Grant): string {
  return `${g.granteeDid}|${g.contractId}|${g.functionName}`;
}
