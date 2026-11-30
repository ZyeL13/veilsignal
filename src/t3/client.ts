// VeilSignal — REAL T3N client.
// Every method below was verified against the installed
// node_modules/@terminal3/t3n-sdk/dist/index.d.ts (SDK 5.44.1) and
// node_modules/@terminal3/t3n-client/dist/index.d.ts.
// See src/t3/README.md for the verified signatures and the deviations from
// the original SPEC sketches. All functions throw a clear error when env
// keys are absent; keys are NEVER logged.
//
// NOTE: no live T3N key has been claimed for this project yet, so these
// functions are UNTESTED against the live testnet. The LOCAL simulator in
// src/simulator.ts mirrors the same delegation semantics for development.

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
  invoke,
  discoverCheckDelegation,
  discoverWhoami,
  getContractVersion,
  createUsageReportClientFromSession,
  NODE_URLS,
  type BoundGrant,
} from "@terminal3/t3n-sdk";

export const SDK_VERSION = "5.44.1";
export const CONTRACT_TAIL = "veil-strategy";
export const CONTRACT_VERSION = "0.1.0";
export const STRATEGY_FUNCTIONS = [
  "get-public-metadata",
  "evaluate-strategy",
  "get-execution-summary",
  "validate-subscription",
] as const;

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing required env var: ${name} (no T3N key configured)`);
  return v;
}

export interface TenantSession {
  t3n: InstanceType<typeof T3nClient>;
  tenant: InstanceType<typeof TenantClient>;
  tenantDid: string;
  environment: "testnet";
  baseUrl: string;
}

/**
 * Authenticate as a tenant (SIWE via eth key). Verified flow (RECON §2):
 * setEnvironment("testnet") -> loadWasmComponent -> eth_get_address ->
 * T3nClient{trustAnchor: resolveTrustAnchor("testnet"), wasmComponent,
 * handlers:{EthSign: metamask_sign(address, undefined, key)}} ->
 * handshake -> authenticate(createEthAuthInput(address)) -> did.value.
 */
export async function connectTenant(privateKey: string): Promise<TenantSession> {
  if (!privateKey) throw new Error("missing required env var: T3N private key (no T3N key configured)");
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
  const tenantDid = did.value; // did:t3n:... — never construct it by hand
  const baseUrl = NODE_URLS.testnet ?? getNodeUrl();
  // TenantClient takes a CONFIG OBJECT { t3n, tenantDid, environment, baseUrl }.
  const tenant = new TenantClient({ t3n, tenantDid, environment: "testnet", baseUrl });
  await tenant.tenant.me(); // throws if the session/tenant is wrong
  return { t3n, tenant, tenantDid, environment: "testnet", baseUrl };
}

/** Canonical z-name for a tail under a tenant DID. */
export function canonicalName(tenantDid: string, tail: string): string {
  const tid = tenantDid.replace(/^did:t3n:/, "");
  return `z:${tid}:${tail}`;
}

/**
 * Register the WASM component. Returns { name, contract_id } — persist the
 * numeric contract_id; there is no by-tail lookup for it later.
 * Verified: tenant.contracts.register({ tail, version, wasm }) -> ContractRegisterResult.
 */
export async function registerContract(
  tenant: InstanceType<typeof TenantClient>,
  wasmBytes: Uint8Array,
  tail: string = CONTRACT_TAIL,
  version: string = CONTRACT_VERSION,
): Promise<{ name: string; contract_id: number }> {
  return await tenant.contracts.register({ tail, version, wasm: wasmBytes });
}

/**
 * Create the private strategy-config (+ strategy-state) maps with
 * contract-only ACLs. On "already exists", update the ACLs instead.
 * Verified: maps.create({ tail, visibility, writers, readers }) and
 * maps.update(tail, patch). NOTE: maps.list() does NOT exist in 5.44.1.
 */
export async function ensureConfigMap(
  tenant: InstanceType<typeof TenantClient>,
  contractId: number,
): Promise<{ configMap: string; stateMap: string }> {
  for (const tail of ["strategy-config", "strategy-state"]) {
    try {
      await tenant.maps.create({
        tail,
        visibility: "private",
        writers: { only: [contractId] },
        readers: { only: [contractId] },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/already exists/i.test(msg)) {
        await tenant.maps.update(tail, {
          readers: { only: [contractId] },
          writers: { only: [contractId] },
        });
      } else {
        throw err;
      }
    }
  }
  return { configMap: "strategy-config", stateMap: "strategy-state" };
}

/**
 * Store the private config THROUGH the contract's self-only store-config
 * (never via maps.entrySet). Verified: contracts.execute(tail,
 * { version, functionName, input }) with input as a plain object.
 */
export async function storeConfig(
  tenant: InstanceType<typeof TenantClient>,
  config: Record<string, unknown>,
  version: string = CONTRACT_VERSION,
): Promise<unknown> {
  return await tenant.contracts.execute(CONTRACT_TAIL, {
    version,
    functionName: "store-config",
    input: config,
  });
}

export async function evaluateSelf(
  tenant: InstanceType<typeof TenantClient>,
  input: Record<string, unknown>,
  version: string = CONTRACT_VERSION,
): Promise<unknown> {
  return await tenant.contracts.execute(CONTRACT_TAIL, {
    version,
    functionName: "evaluate-strategy",
    input,
  });
}

export async function getExecutionSummary(
  tenant: InstanceType<typeof TenantClient>,
  version: string = CONTRACT_VERSION,
): Promise<unknown> {
  return await tenant.contracts.execute(CONTRACT_TAIL, {
    version,
    functionName: "get-execution-summary",
    input: {},
  });
}

/**
 * Grant ONE function to one agent DID via the member-delegation edge.
 * Verified .d.ts: fanOutGrant<T extends { function: string }>(
 *   base: Omit<T, "function">, functions: string[]) — the base must NOT
 * carry `function`; updateMemberDelegation(grant) read-merge-writes.
 * scopes: readOnlyScopes([]) == [] (the contract reads only its own map,
 * no profile paths — same as the vault walkthrough).
 */
export async function grantFunction(
  t3n: InstanceType<typeof T3nClient>,
  granteeDid: string,
  contractId: string,
  functionName: string,
): Promise<{ preservedRows: string[] }> {
  const grants: BoundGrant[] = fanOutGrant(
    {
      grantee: granteeDid,
      contract_id: contractId,
      scopes: readOnlyScopes([]),
      allowed_hosts: [],
    },
    [functionName],
  );
  return await t3n.updateMemberDelegation(grants);
}

/**
 * Revoke one grantee's grant on one contract.
 * Verified .d.ts: removeMemberDelegationGrants(targets: RemoveTarget[])
 * dispatches member-delegation-remove-grants — a surgical removal with no
 * read-merge. (Full-doc alternative: memberDelegationUpdate(doc).)
 */
export async function revokeFunction(
  t3n: InstanceType<typeof T3nClient>,
  granteeDid: string,
  contractId: string,
): Promise<void> {
  await t3n.removeMemberDelegationGrants([{ grantee: granteeDid, contract_id: contractId }]);
}

/** Read back the caller's own delegation policy. Verified: getMemberDelegation() -> MemberDelegationDoc. */
export async function checkDelegation(
  t3n: InstanceType<typeof T3nClient>,
): Promise<{ grants: BoundGrant[]; discover_dids: string[] }> {
  return await t3n.getMemberDelegation();
}

/**
 * Stateless delegated invoke as an org agent (API key credential).
 * Verified: invoke({ baseUrl, apiKey, request: { contract_id,
 * contract_version, function_name, pii_did, input } }). A missing grant
 * surfaces as InvokeError status 403 (body dropped by the SDK).
 */
export async function agentInvoke(opts: {
  baseUrl: string;
  apiKey: string;
  contractId: string;
  version: string;
  functionName: string;
  piiDid: string;
  input?: unknown;
}): Promise<unknown> {
  return await invoke({
    baseUrl: opts.baseUrl,
    apiKey: opts.apiKey,
    request: {
      contract_id: opts.contractId,
      contract_version: opts.version,
      function_name: opts.functionName,
      pii_did: opts.piiDid,
      input: opts.input,
    },
  });
}

/**
 * Pre-flight a grant before invoking (disambiguates the bare 403: no grant
 * vs insufficient agent credit). Verified: discoverCheckDelegation(opts,
 * { contract, pii_did, functions, scopes }) — note the field is `contract`,
 * not `contract_id`.
 */
export async function checkDelegationForAgent(opts: {
  baseUrl: string;
  apiKey: string;
  contractId: string;
  piiDid: string;
  functions: string[];
}): Promise<{ authorised: boolean; disclosed: boolean; satisfied: unknown[]; missing: unknown[] }> {
  return await discoverCheckDelegation(
    { baseUrl: opts.baseUrl, apiKey: opts.apiKey },
    { contract: opts.contractId, pii_did: opts.piiDid, functions: opts.functions, scopes: [] },
  );
}

/** Resolve the DID an agent API key maps to. Verified: discoverWhoami({ baseUrl, apiKey }). */
export async function whoamiAgent(opts: { baseUrl: string; apiKey: string }): Promise<{ did: string }> {
  const r = await discoverWhoami({ baseUrl: opts.baseUrl, apiKey: opts.apiKey });
  return { did: r.did };
}

/** Resolve the currently registered version of a contract. Verified: getContractVersion(rpcUrl, contractId). */
export async function getRegisteredVersion(baseUrl: string, contractId: string): Promise<string> {
  return await getContractVersion(baseUrl, contractId);
}

/**
 * Org audit trail (metadata only). Verified: t3n.getActivityLog(opts?)
 * with cursor `before_seq` — there is NO `page` parameter.
 */
export async function getActivityLog(
  t3n: InstanceType<typeof T3nClient>,
  opts: { limit?: number; before_seq?: number; outcome?: "success" | "denied" | "error" } = {},
): Promise<unknown> {
  return await t3n.getActivityLog(opts);
}

/** Caller token usage feed (balance + ledger slice). Verified: tenant.token.getUsage(). */
export async function getUsage(
  tenant: InstanceType<typeof TenantClient>,
): Promise<unknown> {
  return await tenant.token.getUsage();
}

/**
 * Signed per-org usage report. Verified: createUsageReportClientFromSession(t3n, baseUrl)
 * -> SessionUsageReportClient.getOrgUsageReport({ orgDid, fromMs, toMs }).
 * Caller must be an org admin or the contract refuses with not_org_admin.
 */
export async function getOrgUsageReport(
  t3n: InstanceType<typeof T3nClient>,
  baseUrl: string,
  orgDid: string,
  fromMs: number,
  toMs: number,
): Promise<unknown> {
  const client = createUsageReportClientFromSession(t3n, baseUrl);
  return await client.getOrgUsageReport({ orgDid, fromMs, toMs });
}
