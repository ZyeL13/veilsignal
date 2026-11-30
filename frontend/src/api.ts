// VeilSignal API client — typed strictly to the backend contract in SPEC.md.
// No invented fields. No config values are ever requested or displayed.

export type Mode = 'local' | 't3n-testnet'

export interface Status {
  mode: Mode
  sdkVersion: string
  contractVersion: string
  contractId: string | null
  creatorDid: string | null
  modeNote: string
}

export interface Strategy {
  strategyId: string
  name: string
  description: string
  assets: string[]
  riskCategory: string
  version: string
  creatorDid: string
  available: boolean
  accessStatus: string
}

export interface PaperResult {
  action: string
  qty: number
  price: number
  pnl: number
  cash: number
  position: number
  equity: number
  drawdown_bps: number
}

export interface ExecuteResult {
  signal: 'BUY' | 'SELL' | 'HOLD'
  symbol: string
  confidence_bucket: string
  risk_class: string
  vol_guard_triggered: boolean
  strategy_id: string
  version: string
  execution_id: string
  timestamp_ms: number
  paper: PaperResult
}

export interface AuditEntry {
  seq: number
  ts: number | string
  actor: string
  on_behalf_of: string | null
  contract: string
  function: string
  outcome: string
  mode: string
}

export interface PaperPortfolio {
  cash: number
  positions: Record<string, { qty: number; avgPrice: number }>
  trades: Array<Record<string, unknown>>
  equityHistory: number[]
}

export interface ConfigStatus {
  configured: boolean
  version: string
}

export interface GrantResult {
  granted?: boolean
  revoked?: boolean
  function: string
  grantee: string
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error((body as { error?: string }).error ?? `Request failed (${res.status})`) as Error & { status: number; body: unknown }
    err.status = res.status
    err.body = body
    throw err
  }
  return body as T
}

export const api = {
  status: () => req<Status>('/api/status'),
  // The server returns { mode, strategies: [...] } with the wire's
  // snake_case metadata fields; normalize to the Strategy type here so
  // the server contract (asserted by tests/api.test.ts) stays untouched.
  strategies: async () => {
    const body = await req<{ strategies: Array<Record<string, unknown>> }>('/api/strategies')
    return body.strategies.map((s) => ({
      strategyId: s.strategy_id as string,
      name: s.name as string,
      description: s.description as string,
      assets: s.assets as string[],
      riskCategory: s.risk_category as string,
      version: s.version as string,
      creatorDid: s.creatorDid as string,
      available: s.availability === 'available',
      accessStatus: s.subscriberAccess as string,
    })) as Strategy[]
  },
  // The server returns { mode, result, paper } — flatten it, and normalize
  // the paper result: pnl is null on a BUY (nothing realised yet) and
  // position is the position object (or null); the UI needs a number qty.
  execute: async (symbol: string) => {
    const body = await req<{
      result: Omit<ExecuteResult, 'paper'>
      paper: { action: string; qty: number; price: number; pnl: number | null; cash: number; position: { qty: number; avgPrice: number } | null; equity: number; drawdown_bps: number }
    }>('/api/execute', { body: JSON.stringify({ symbol }), method: 'POST' })
    return {
      ...body.result,
      paper: { ...body.paper, pnl: body.paper.pnl ?? 0, position: body.paper.position?.qty ?? 0 },
    } as ExecuteResult
  },
  grant: async () => {
    const r = await req<{ granted?: boolean; functionName: string; granteeDid: string }>('/api/grant', { body: JSON.stringify({}), method: 'POST' })
    return { granted: r.granted, function: r.functionName, grantee: r.granteeDid }
  },
  revoke: async () => {
    const r = await req<{ revoked?: boolean; functionName: string; granteeDid: string }>('/api/revoke', { body: JSON.stringify({}), method: 'POST' })
    return { revoked: r.revoked, function: r.functionName, grantee: r.granteeDid }
  },
  // The server returns { mode, entries } — unwrap to the entry list.
  audit: async () => (await req<{ entries: AuditEntry[] }>('/api/audit')).entries,
  paper: () => req<PaperPortfolio>('/api/paper'),
  paperReset: () => req<PaperPortfolio>('/api/paper/reset', { body: JSON.stringify({}), method: 'POST' }),
  configStatus: () => req<ConfigStatus>('/api/config-status'),
}

export function abbrevDid(did: string | null | undefined): string {
  if (!did) return '—'
  if (did.length <= 20) return did
  return `${did.slice(0, 12)}…${did.slice(-6)}`
}

export function fmtTs(ts: number | string): string {
  const d = new Date(typeof ts === 'number' ? ts : ts)
  return Number.isNaN(d.getTime()) ? String(ts) : d.toLocaleString()
}

export function fmtUsd(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2, style: 'currency', currency: 'USD' })
}
