import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  abbrevDid, api, fmtTs, fmtUsd,
  type AuditEntry, type ConfigStatus, type ExecuteResult, type PaperPortfolio,
  type Status, type Strategy,
} from './api'

type Tab = 'landing' | 'creator' | 'marketplace' | 'terminal' | 'audit'

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'landing', label: 'Overview' },
  { id: 'creator', label: 'Creator Dashboard' },
  { id: 'marketplace', label: 'Marketplace' },
  { id: 'terminal', label: 'Execution Terminal' },
  { id: 'audit', label: 'Security & Audit' },
]

const SYMBOLS = ['BTC/USD', 'ETH/USD', 'SOL/USD'] as const

function ModeBadge({ status }: { status: Status | null }) {
  if (!status) return <span className="mode-badge unknown"><span className="dot" />BACKEND UNREACHABLE</span>
  if (status.mode === 't3n-testnet')
    return <span className="mode-badge t3n" title={status.modeNote}><span className="dot" />T3N TESTNET — LIVE EVIDENCE</span>
  return <span className="mode-badge local" title={status.modeNote}><span className="dot" />LOCAL SIMULATION — NOT T3N EVIDENCE</span>
}

function BoundaryExplainer() {
  return (
    <section>
      <h2>Confidentiality boundary — what the TEE actually enforces</h2>
      <p className="muted">The boundary is enforced by Terminal 3's tenant-scoped private KV and the WASM contract's
        function-level delegation — not by this UI. Nothing below is a promise about side channels,
        output inference, a compromised host, or a malicious authorisation; see the threat model in the docs.</p>
      <div className="boundary">
        <div className="private-col">
          <h4>Stays private — inside the TEE / creator tenant</h4>
          <ul>
            <li><b>Strategy parameters</b> (EMA periods, volatility threshold, confidence floor, risk limits) — stored only in the creator's private KV map, readable only by the contract.</li>
            <li><b>Internal indicator values</b> and exact scores — never returned, never logged.</li>
            <li><b>Private KV contents</b> — subscribers have no read access to the creator's tenant maps.</li>
          </ul>
        </div>
        <div className="public-col">
          <h4>Leaves the TEE — minimised by design</h4>
          <ul>
            <li><b>Signal only:</b> BUY / SELL / HOLD, plus a confidence <i>bucket</i> (low / medium / high), a risk class, and a volatility-guard flag.</li>
            <li><b>Execution metadata:</b> strategy id, version, symbol, execution id, timestamp.</li>
            <li><b>What the LLM sees:</b> exactly the minimised result above — never the configuration.</li>
            <li><b>What the subscriber sees:</b> the same minimised result, plus their own paper-trading outcome.</li>
            <li><b>What the owner controls:</b> who may call which function, and revocation at any time.</li>
          </ul>
        </div>
      </div>
    </section>
  )
}

function OutcomeTag({ outcome }: { outcome: string }) {
  const o = outcome.toLowerCase()
  if (o === 'success') return <span className="tag green">success</span>
  if (o === 'denied') return <span className="tag red">denied</span>
  return <span className="tag amber">{outcome}</span>
}

export default function App() {
  const [tab, setTab] = useState<Tab>('landing')
  const [status, setStatus] = useState<Status | null>(null)
  const [statusErr, setStatusErr] = useState<string | null>(null)
  const [strategies, setStrategies] = useState<Strategy[]>([])
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [configStatus, setConfigStatus] = useState<ConfigStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const s = await api.status()
      setStatus(s)
      setStatusErr(null)
      const [strats, aud, cfg] = await Promise.all([
        api.strategies().catch(() => [] as Strategy[]),
        api.audit().catch(() => [] as AuditEntry[]),
        api.configStatus().catch(() => null),
      ])
      setStrategies(strats)
      setAudit(aud)
      setConfigStatus(cfg)
    } catch (e) {
      setStatus(null)
      setStatusErr(e instanceof Error ? e.message : 'Backend unreachable')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const metrics = useMemo(() => {
    const success = audit.filter((a) => a.outcome.toLowerCase() === 'success').length
    const denied = audit.filter((a) => a.outcome.toLowerCase() === 'denied').length
    const executions = audit.filter((a) => a.function === 'evaluate-strategy' && a.outcome.toLowerCase() === 'success').length
    const creators = new Set(strategies.map((s) => s.creatorDid)).size
    return { total: audit.length, success, denied, executions, creators }
  }, [audit, strategies])

  const strategy = strategies[0] ?? null

  async function doGrant() {
    setActionMsg(null); setActionErr(null)
    try {
      const r = await api.grant()
      setActionMsg(`Access granted — function ${r.function} → ${abbrevDid(r.grantee)}.`)
      await refresh()
    } catch (e) { setActionErr(e instanceof Error ? e.message : 'Grant failed') }
  }
  async function doRevoke() {
    setActionMsg(null); setActionErr(null)
    try {
      const r = await api.revoke()
      setActionMsg(`Access revoked — function ${r.function} → ${abbrevDid(r.grantee)}. Further executions will be rejected with 403 function_not_delegated.`)
      await refresh()
    } catch (e) { setActionErr(e instanceof Error ? e.message : 'Revoke failed') }
  }

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <span className="logo">V</span>
          <b>VeilSignal</b>
          <span>Confidential strategy execution on Terminal&nbsp;3</span>
        </div>
        <ModeBadge status={status} />
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>{t.label}</button>
          ))}
        </nav>
      </header>

      <main>
        {statusErr && (
          <div className="notice err">
            <p><b>Backend unreachable.</b> {statusErr} — start the API server (<span className="mono">PORT=5174</span>) and reload. The pages below show their structure; no data is fabricated while the backend is down.</p>
          </div>
        )}
        {status && status.mode === 'local' && (
          <div className="notice warn">
            <p><b>Demo mode — local simulation.</b> {status.modeNote || 'Running against the local T3N simulator. Executions, DIDs and audit events on this page are simulated and are not T3N evidence.'} Metrics below are app-level counts from <span className="mono">/api/audit</span> only.</p>
          </div>
        )}
        {status && status.mode === 't3n-testnet' && (
          <div className="notice">
            <p><b>T3N testnet — live evidence.</b> {status.modeNote || 'Connected to Terminal 3 testnet. Executions below are real T3N contract calls.'} SDK <span className="mono">{status.sdkVersion}</span>, contract <span className="mono">v{status.contractVersion}</span>.</p>
          </div>
        )}

        {tab === 'landing' && (
          <Landing status={status} strategy={strategy} metrics={metrics} loading={loading} onGoTerminal={() => setTab('terminal')} />
        )}
        {tab === 'creator' && (
          <Creator status={status} strategy={strategy} configStatus={configStatus} audit={audit} metrics={metrics}
            actionMsg={actionMsg} actionErr={actionErr} onGrant={doGrant} onRevoke={doRevoke} onRefresh={refresh} />
        )}
        {tab === 'marketplace' && (
          <Marketplace strategies={strategies} loading={loading} onGoTerminal={() => setTab('terminal')} />
        )}
        {tab === 'terminal' && (
          <Terminal strategy={strategy} onExecuted={refresh} />
        )}
        {tab === 'audit' && (
          <AuditView audit={audit} metrics={metrics} status={status} />
        )}
      </main>

      <footer>
        VeilSignal — paper trading only. No live exchange orders, no deposits, no real funds. Simulated results are not
        live market performance and historical signals are not a guarantee of future returns. Strategy parameters are
        never exposed by the API or this UI. SDK <span className="mono">{status?.sdkVersion ?? '—'}</span> · contract <span className="mono">v{status?.contractVersion ?? '—'}</span>
      </footer>
    </>
  )
}

/* ---------------- Landing ---------------- */

function Landing({ status, strategy, metrics, loading, onGoTerminal }: {
  status: Status | null; strategy: Strategy | null
  metrics: { total: number; success: number; denied: number; executions: number; creators: number }
  loading: boolean; onGoTerminal: () => void
}) {
  return (
    <>
      <section className="hero">
        <h1>Proprietary strategies, executed in confidence. <em>Subscribers get the signal — never the secret.</em></h1>
        <p className="lede">
          Strategy creators publish trading logic for authorised subscribers to run — without handing over the
          parameters that make it valuable. Evaluation happens inside a <b>Terminal&nbsp;3 TEE contract</b>, reading
          private configuration from the creator's tenant-scoped KV. What comes out is a minimised result:
          <b> BUY / SELL / HOLD</b>, a confidence bucket, and a risk class. Nothing else.
        </p>
        <div className="btn-row">
          <button className="btn" onClick={onGoTerminal}>Run a sample execution →</button>
          <span className="muted small">Demo mode: one click, BTC/USD fixture, no credentials needed.</span>
        </div>
      </section>

      <section>
        <div className="grid c4">
          <div className="card stat"><div className="num">{loading ? '—' : metrics.executions}</div><div className="lbl">Successful executions</div><div className="sub">App-level count from /api/audit</div></div>
          <div className="card stat"><div className="num">{loading ? '—' : metrics.denied}</div><div className="lbl">Rejected executions</div><div className="sub">App-level count from /api/audit</div></div>
          <div className="card stat"><div className="num">{loading ? '—' : metrics.creators}</div><div className="lbl">Strategy creators</div><div className="sub">Distinct creator DIDs in /api/strategies</div></div>
          <div className="card stat"><div className="num">{loading ? '—' : metrics.total}</div><div className="lbl">Audit events</div><div className="sub">App-level count from /api/audit</div></div>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>
          No performance statistics are shown anywhere in VeilSignal — none are claimed, and none are fabricated.
          The numbers above are counts of events this application recorded, labelled as such.
        </p>
      </section>

      <section>
        <h2>How it works</h2>
        <div className="flow">
          <div className="step"><div className="num">01</div><h4>Creator</h4><p>Authenticates with a real <span className="mono">did:t3n</span>, registers a tenant, and stores strategy parameters in a private KV map only the contract can read.</p></div>
          <div className="step"><div className="num">02</div><h4>Private strategy</h4><p>A generic WASM interpreter — no strategy source in the artifact. Private config: EMA periods, volatility threshold, confidence floor, risk limits.</p></div>
          <div className="step"><div className="num">03</div><h4>TEE execution</h4><p>The contract validates the caller, reads private config, evaluates market data, applies risk limits, and returns only a minimised signal.</p></div>
          <div className="step"><div className="num">04</div><h4>Authorised subscriber</h4><p>Invokes one delegated function cross-tenant. No KV access, no config, no source — just BUY / SELL / HOLD and a paper-trading outcome.</p></div>
        </div>
      </section>

      <section>
        <h2>The problem</h2>
        <div className="grid c2">
          <div className="card">
            <h3>Sharing a strategy today means giving it away</h3>
            <p className="muted">Publish the parameters and anyone can copy them. Keep them secret and nobody can use them. Creators choose between exposure and obscurity — subscribers choose between blind trust and nothing at all.</p>
          </div>
          <div className="card">
            <h3>VeilSignal splits use from knowledge</h3>
            <p className="muted">The TEE is the only place where parameters and market data meet. Delegation is per-function and revocable. Every execution is logged with its outcome, so authorisation failures are visible — not silent.</p>
          </div>
        </div>
      </section>

      <section>
        <div className="card">
          <h3>Live strategy <span className="tag teal">{strategy ? 'available' : 'not loaded'}</span></h3>
          {strategy ? (
            <>
              <p><b>{strategy.name}</b> — {strategy.description}</p>
              <p className="muted small">Assets: {strategy.assets.join(', ')} · Risk: {strategy.riskCategory} · Version {strategy.version} · Creator <span className="mono">{abbrevDid(strategy.creatorDid)}</span> · Access: {strategy.accessStatus}</p>
            </>
          ) : (
            <p className="muted">Strategy metadata could not be loaded — check that the backend is running.</p>
          )}
          <p className="small muted">Mode: {status ? (status.mode === 't3n-testnet' ? 'T3N testnet (live evidence)' : 'Local simulation (not T3N evidence)') : 'unknown — backend unreachable'}</p>
        </div>
      </section>

      <BoundaryExplainer />

      <section>
        <h2>Demo script — 60 seconds</h2>
        <ol className="checklist">
          <li><b>Check the mode badge</b> (top right): LOCAL SIMULATION means the run is a simulator proof, not T3N evidence.</li>
          <li><b>Open Execution Terminal</b>, pick BTC/USD, press Execute — the fixture is deterministic and ends in a fast-over-slow crossover.</li>
          <li><b>Read the result:</b> signal, confidence bucket, risk class, execution id — and nothing about the parameters behind it.</li>
          <li><b>Open Creator Dashboard → Revoke access</b>, then execute again: the call is rejected with <span className="mono">403 function_not_delegated</span>.</li>
          <li><b>Grant access again</b> and re-execute; then check <b>Security &amp; Audit</b> for the denied and successful events.</li>
        </ol>
      </section>
    </>
  )
}

/* ---------------- Creator ---------------- */

function Creator({ status, strategy, configStatus, audit, metrics, actionMsg, actionErr, onGrant, onRevoke, onRefresh }: {
  status: Status | null; strategy: Strategy | null; configStatus: ConfigStatus | null
  audit: AuditEntry[]; metrics: { total: number; success: number; denied: number; executions: number; creators: number }
  actionMsg: string | null; actionErr: string | null
  onGrant: () => void; onRevoke: () => void; onRefresh: () => void
}) {
  const recent = audit.slice(-8).reverse()
  return (
    <>
      <section>
        <h1>Creator Dashboard</h1>
        <p className="muted">Your tenant, your strategy, your access list. Private parameters are stored sealed — this dashboard never displays them, because the API never returns them.</p>
      </section>

      {actionMsg && <div className="notice"><p>{actionMsg}</p></div>}
      {actionErr && <div className="notice err"><p>{actionErr}</p></div>}

      <section className="grid c2">
        <div className="card">
          <h3>Tenant identity</h3>
          <div className="kv"><span className="k">Creator DID</span><span className="v">{status?.creatorDid ? abbrevDid(status.creatorDid) : '—'}</span></div>
          <div className="kv"><span className="k">Full DID</span><span className="v">{status?.creatorDid ?? '—'}</span></div>
          <div className="kv"><span className="k">Contract ID</span><span className="v">{status?.contractId ?? '—'}</span></div>
          <div className="kv"><span className="k">Contract version</span><span className="v">v{status?.contractVersion ?? '—'}</span></div>
          <div className="kv"><span className="k">SDK</span><span className="v">{status?.sdkVersion ?? '—'}</span></div>
          <div className="kv"><span className="k">Mode</span><span className="v">{status?.mode ?? 'unknown'}</span></div>
        </div>
        <div className="card">
          <h3>Strategy status</h3>
          <div className="kv"><span className="k">Strategy</span><span className="v">{strategy?.name ?? '—'}</span></div>
          <div className="kv"><span className="k">Strategy ID</span><span className="v">{strategy?.strategyId ?? '—'}</span></div>
          <div className="kv"><span className="k">Version</span><span className="v">{strategy?.version ?? '—'}</span></div>
          <div className="kv"><span className="k">Risk category</span><span className="v">{strategy?.riskCategory ?? '—'}</span></div>
          <div className="kv"><span className="k">Availability</span><span className="v">{strategy ? (strategy.available ? 'available' : 'unavailable') : '—'}</span></div>
          <div className="kv"><span className="k">Subscriber access</span><span className="v">{strategy?.accessStatus ?? '—'}</span></div>
        </div>
      </section>

      <section className="grid c2">
        <div className="card">
          <h3>Private configuration <span className="tag teal">sealed</span></h3>
          <div className="kv"><span className="k">Configured</span><span className="v">{configStatus ? (configStatus.configured ? 'yes' : 'no') : '—'}</span></div>
          <div className="kv"><span className="k">Config version</span><span className="v">{configStatus?.version ?? '—'}</span></div>
          <p className="small muted" style={{ marginTop: 10 }}>
            Configuration values (EMA periods, volatility threshold, confidence floor, risk limits) are stored in the
            creator's private KV map and readable only by the contract. They are never returned by any API endpoint
            and never appear in this UI, in logs, or in LLM prompts.
          </p>
        </div>
        <div className="card">
          <h3>Usage — app-level counts</h3>
          <div className="grid c3" style={{ marginTop: 6 }}>
            <div className="stat"><div className="num">{metrics.executions}</div><div className="lbl">Executions</div></div>
            <div className="stat"><div className="num">{metrics.success}</div><div className="lbl">Successful</div></div>
            <div className="stat"><div className="num">{metrics.denied}</div><div className="lbl">Rejected</div></div>
          </div>
          <p className="small muted">Counts are derived from /api/audit events recorded by this application — not platform-wide T3N usage.</p>
        </div>
      </section>

      <section className="card">
        <h3>Access management — demo subscriber</h3>
        <p className="muted">Grant or revoke the demo subscriber's permission to call <span className="mono">evaluate-strategy</span>. This exercises the real delegation path (T3N member delegation on testnet; the identical grant check in the local simulator). Revocation takes effect immediately — the next execution is rejected.</p>
        <div className="btn-row">
          <button className="btn" onClick={onGrant}>Grant evaluate-strategy</button>
          <button className="btn danger" onClick={onRevoke}>Revoke evaluate-strategy</button>
          <button className="btn secondary" onClick={() => void onRefresh()}>Refresh</button>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>Only the delegated function is granted. The subscriber can never call <span className="mono">store-config</span> — that function is self-only and delegated calls are rejected with 403.</p>
      </section>

      <section className="card">
        <h3>Recent activity</h3>
        {recent.length === 0 ? <p className="empty">No audit events yet — run an execution from the terminal.</p> : (
          <div className="tablewrap"><table>
            <thead><tr><th>#</th><th>Time</th><th>Function</th><th>Actor</th><th>Outcome</th></tr></thead>
            <tbody>
              {recent.map((a) => (
                <tr key={a.seq}>
                  <td className="mono">{a.seq}</td><td className="mono">{fmtTs(a.ts)}</td>
                  <td className="mono">{a.function}</td><td className="mono">{abbrevDid(a.actor)}</td>
                  <td><OutcomeTag outcome={a.outcome} /></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>
    </>
  )
}

/* ---------------- Marketplace ---------------- */

function Marketplace({ strategies, loading, onGoTerminal }: {
  strategies: Strategy[]; loading: boolean; onGoTerminal: () => void
}) {
  return (
    <>
      <section>
        <h1>Strategy Marketplace</h1>
        <p className="muted">Strategies you can execute — without ever seeing how they work inside. One strategy per creator in this MVP. No performance statistics are published: none are claimed, none are fabricated.</p>
      </section>
      {loading && <p className="muted">Loading strategies…</p>}
      {!loading && strategies.length === 0 && (
        <div className="notice warn"><p>No strategies available. The backend may be unreachable, or no strategy has been published yet.</p></div>
      )}
      <section className="grid c2">
        {strategies.map((s) => (
          <article className="card" key={s.strategyId}>
            <h3>{s.name} <span className="tag violet">{s.riskCategory} risk</span></h3>
            <p className="muted">{s.description}</p>
            <div className="kv"><span className="k">Strategy ID</span><span className="v">{s.strategyId}</span></div>
            <div className="kv"><span className="k">Creator DID</span><span className="v">{abbrevDid(s.creatorDid)}</span></div>
            <div className="kv"><span className="k">Assets</span><span className="v">{s.assets.join(', ')}</span></div>
            <div className="kv"><span className="k">Version</span><span className="v">{s.version}</span></div>
            <div className="kv"><span className="k">Availability</span><span className="v">{s.available ? 'available' : 'unavailable'}</span></div>
            <div className="kv"><span className="k">Your access</span><span className="v">{s.accessStatus}</span></div>
            <div className="btn-row" style={{ marginTop: 14 }}>
              <button className="btn" disabled={!s.available} onClick={onGoTerminal}>Execute in terminal →</button>
              {!s.available && <span className="small muted">Currently unavailable.</span>}
            </div>
          </article>
        ))}
      </section>
      <section>
        <div className="card">
          <h3>How access works</h3>
          <p className="muted">Access is granted per function by the strategy owner through T3N member delegation — not by a local allow-list in this app. A grant covers exactly one function (<span className="mono">evaluate-strategy</span>). The owner can revoke it at any time; revocation is enforced on the next call, which fails with <span className="mono">403 function_not_delegated</span>. Requesting access in this demo is a single grant action on the Creator Dashboard.</p>
        </div>
      </section>
    </>
  )
}

/* ---------------- Terminal ---------------- */

function Terminal({ strategy, onExecuted }: { strategy: Strategy | null; onExecuted: () => void }) {
  const [symbol, setSymbol] = useState<string>('BTC/USD')
  const [result, setResult] = useState<ExecuteResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [paper, setPaper] = useState<PaperPortfolio | null>(null)
  const [resetMsg, setResetMsg] = useState<string | null>(null)

  async function execute(sym?: string) {
    const s = sym ?? symbol
    setBusy(true); setError(null); setResult(null); setResetMsg(null)
    try {
      const r = await api.execute(s)
      setResult(r)
      const p = await api.paper().catch(() => null)
      setPaper(p)
      onExecuted()
    } catch (e) {
      const err = e as Error & { status?: number }
      if (err.status === 403) setError('403 — function_not_delegated. Access to evaluate-strategy has been revoked (or was never granted). Ask the creator to grant access, then try again. No execution took place and no fallback ran.')
      else if (err.status === 429) setError('429 — rate limited. The API allows 10 executions per minute per IP. Wait a moment and retry.')
      else setError(err.message || 'Execution failed.')
    } finally { setBusy(false) }
  }

  async function resetPaper() {
    setResetMsg(null)
    try {
      const p = await api.paperReset()
      setPaper(p); setResetMsg('Paper portfolio reset to $10,000 simulated cash.')
    } catch (e) { setResetMsg(e instanceof Error ? e.message : 'Reset failed') }
  }

  const position = paper && result ? paper.positions[result.symbol] : null

  return (
    <>
      <section>
        <h1>Execution Terminal</h1>
        <p className="muted">Execute an authorised strategy against a deterministic historical fixture. Paper trading only — no live orders, no real funds. The result is minimised by the contract: signal, confidence bucket, risk class, execution id. Nothing more leaves the TEE.</p>
      </section>

      <section className="grid c2">
        <div className="card">
          <div className="field">
            <label className="fld" htmlFor="strategy">Strategy</label>
            <select id="strategy" disabled value={strategy?.strategyId ?? ''} onChange={() => undefined}>
              <option value={strategy?.strategyId ?? ''}>{strategy ? `${strategy.name} — v${strategy.version}` : 'No strategy loaded'}</option>
            </select>
            <p className="small muted" style={{ marginTop: 6 }}>One strategy per creator in this MVP. {strategy ? strategy.description : ''}</p>
          </div>
          <div className="field">
            <label className="fld" htmlFor="symbol">Market</label>
            <select id="symbol" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
              {SYMBOLS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="field">
            <label className="fld">Market data</label>
            <select disabled value="fixture"><option value="fixture">Deterministic fixture — 60 candles (seeded, no network)</option></select>
            <p className="small muted" style={{ marginTop: 6 }}>Fixtures: BTC/USD trends up into a crossover, ETH/USD trends down, SOL/USD is flat/choppy. Live data is not wired in this MVP.</p>
          </div>
          <div className="btn-row">
            <button className="btn" disabled={busy || !strategy} onClick={() => void execute()}>{busy ? 'Executing…' : 'Execute strategy'}</button>
            <button className="btn secondary" disabled={busy} onClick={() => void execute('BTC/USD')}>▶ Sample execution (BTC/USD)</button>
          </div>
          {error && <div className="notice err" style={{ marginTop: 14 }}><p>{error}</p></div>}
        </div>

        <div className="card">
          <h3>Result {result && <span className="tag green">verified execution</span>}</h3>
          {!result && !error && <p className="empty">No execution yet. Press Execute — or run the one-click BTC/USD sample.</p>}
          {result && (
            <>
              <div className={`signal ${result.signal}`}>{result.signal}</div>
              <p className="muted" style={{ marginTop: 8 }}>
                {result.signal === 'BUY' && 'Fast EMA crossed above slow EMA and the volatility guard did not trip.'}
                {result.signal === 'SELL' && 'Fast EMA crossed below slow EMA and the volatility guard did not trip.'}
                {result.signal === 'HOLD' && 'No crossover, confidence below the floor, or the volatility guard tripped.'}
              </p>
              <div className="kv"><span className="k">Symbol</span><span className="v">{result.symbol}</span></div>
              <div className="kv"><span className="k">Confidence bucket</span><span className="v">{result.confidence_bucket}</span></div>
              <div className="kv"><span className="k">Risk class</span><span className="v">{result.risk_class}</span></div>
              <div className="kv"><span className="k">Volatility guard</span><span className="v">{result.vol_guard_triggered ? 'triggered — entry blocked' : 'not triggered'}</span></div>
              <div className="kv"><span className="k">Strategy / version</span><span className="v">{result.strategy_id} · v{result.version}</span></div>
              <div className="kv"><span className="k">Execution ID</span><span className="v">{result.execution_id}</span></div>
              <div className="kv"><span className="k">Timestamp</span><span className="v">{fmtTs(result.timestamp_ms)}</span></div>
            </>
          )}
        </div>
      </section>

      {result && (
        <section className="card">
          <h3>Paper-trading outcome <span className="tag amber">simulated</span></h3>
          <p className="muted small">BUY opens/extends with 10% of cash; SELL closes the position; HOLD does nothing. PnL is realised on close; drawdown is measured from peak equity. Simulated only — not live market performance.</p>
          <div className="grid c4">
            <div className="stat"><div className="num">{result.paper.action}</div><div className="lbl">Action</div></div>
            <div className="stat"><div className="num">{result.paper.qty}</div><div className="lbl">Quantity</div></div>
            <div className="stat"><div className="num">{fmtUsd(result.paper.price)}</div><div className="lbl">Price</div></div>
            <div className="stat"><div className="num" style={{ color: result.paper.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmtUsd(result.paper.pnl)}</div><div className="lbl">Realised PnL (this trade)</div></div>
            <div className="stat"><div className="num">{fmtUsd(result.paper.cash)}</div><div className="lbl">Cash</div></div>
            <div className="stat"><div className="num">{result.paper.position}</div><div className="lbl">Position ({result.symbol})</div></div>
            <div className="stat"><div className="num">{fmtUsd(result.paper.equity)}</div><div className="lbl">Equity</div></div>
            <div className="stat"><div className="num">{result.paper.drawdown_bps} bps</div><div className="lbl">Drawdown</div></div>
          </div>
          {position && <p className="small muted" style={{ marginTop: 10 }}>Open position: {position.qty} @ {fmtUsd(position.avgPrice)} avg.</p>}
          <div className="btn-row" style={{ marginTop: 12 }}>
            <button className="btn secondary" onClick={() => void resetPaper()}>Reset paper portfolio</button>
            {resetMsg && <span className="small muted">{resetMsg}</span>}
          </div>
        </section>
      )}

      <section>
        <h2>Demo script</h2>
        <ol className="checklist">
          <li><b>Sample execution:</b> press “Sample execution (BTC/USD)” — expect a BUY from the deterministic up-trend fixture.</li>
          <li><b>Try ETH/USD:</b> the down-trend fixture ends in a cross-down — expect SELL.</li>
          <li><b>Try SOL/USD:</b> the flat fixture — expect HOLD.</li>
          <li><b>Revocation check:</b> Creator Dashboard → Revoke, then Execute — expect <span className="mono">403 function_not_delegated</span> and no paper change.</li>
          <li><b>Restore:</b> Grant again, re-execute, and confirm the new execution id appears in Security &amp; Audit.</li>
        </ol>
      </section>
    </>
  )
}

/* ---------------- Audit ---------------- */

function AuditView({ audit, metrics, status }: {
  audit: AuditEntry[]; metrics: { total: number; success: number; denied: number; executions: number; creators: number }
  status: Status | null
}) {
  const [filter, setFilter] = useState<'all' | 'success' | 'denied' | 'error'>('all')
  const shown = audit.filter((a) => filter === 'all' ? true : a.outcome.toLowerCase() === filter).slice().reverse()
  return (
    <>
      <section>
        <h1>Security &amp; Audit</h1>
        <p className="muted">Every meaningful execution attempt is recorded with actor, function, outcome and mode.
          Source: <span className="mono">GET /api/audit</span> — app-level events from this deployment
          ({status?.mode === 't3n-testnet' ? 'backed by real T3N contract calls' : 'local simulator, labelled LOCAL — not T3N evidence'}).
          No fabricated users, credits, or platform-wide usage are shown.</p>
      </section>

      <section className="grid c4">
        <div className="card stat"><div className="num">{metrics.total}</div><div className="lbl">Total events</div></div>
        <div className="card stat"><div className="num">{metrics.success}</div><div className="lbl">Authorised</div></div>
        <div className="card stat"><div className="num">{metrics.denied}</div><div className="lbl">Rejected</div></div>
        <div className="card stat"><div className="num">{metrics.executions}</div><div className="lbl">evaluate-strategy successes</div></div>
      </section>

      <BoundaryExplainer />

      <section className="card">
        <h3>Event log</h3>
        <div className="btn-row" style={{ marginBottom: 12 }}>
          {(['all', 'success', 'denied', 'error'] as const).map((f) => (
            <button key={f} className={filter === f ? 'btn' : 'btn secondary'} onClick={() => setFilter(f)}>{f}</button>
          ))}
        </div>
        {shown.length === 0 ? <p className="empty">No events match this filter yet.</p> : (
          <div className="tablewrap"><table>
            <thead><tr><th>#</th><th>Time</th><th>Actor</th><th>On behalf of</th><th>Contract</th><th>Function</th><th>Outcome</th><th>Mode</th></tr></thead>
            <tbody>
              {shown.map((a) => (
                <tr key={a.seq}>
                  <td className="mono">{a.seq}</td>
                  <td className="mono">{fmtTs(a.ts)}</td>
                  <td className="mono">{abbrevDid(a.actor)}</td>
                  <td className="mono">{a.on_behalf_of ? abbrevDid(a.on_behalf_of) : '—'}</td>
                  <td className="mono">{a.contract}</td>
                  <td className="mono">{a.function}</td>
                  <td><OutcomeTag outcome={a.outcome} /></td>
                  <td><span className="tag">{a.mode}</span></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <p className="small muted" style={{ marginTop: 12 }}>
          What is enforced where: authorisation and revocation are enforced by T3N delegation (or, in local mode, by the
          simulator's identical grant check). Rate limiting (10 executions/min/IP) and input validation are enforced by the
          API server. Residual risks — repeated-query inference of parameters, side channels, compromised hosts — are
          documented honestly in <span className="mono">docs/THREAT_MODEL.md</span>; the TEE does not make them impossible.
        </p>
      </section>
    </>
  )
}
