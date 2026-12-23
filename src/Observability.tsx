import { createContext, useState } from 'react'
import type { observability } from '../server/observability/index.ts'
import type { Metrics, RuntimeComparison } from '../server/observability/metrics.ts'
import { button, post, primary, useJson } from './ui.tsx'
import { historical, scores, stats } from './runtime-models.ts'

type Data = Awaited<ReturnType<typeof observability>>
const periods = { 1: 'Last hour', 24: 'Last day', 168: 'Last 7 days', 720: 'Last 30 days' }
const panel = 'space-y-3 rounded-xl border border-rule bg-sheet p-4'
const field = 'grid min-w-0 gap-1 font-medium'
const labels = { p95: 'P95 latency', errors: 'Error rate', rps: 'Throughput', memory: 'Memory', p50: 'P50 latency', p99: 'P99 latency', cpu: 'CPU' }
const units = { p95: 'ms', p50: 'ms', p99: 'ms', errors: '%', rps: 'req/s', memory: 'MB', cpu: '%' }
const number = (n: number) => n.toLocaleString('en', { maximumFractionDigits: 2 })
function delta({ before, after }: RuntimeComparison, key: keyof Metrics) {
  const a = before[key], b = after[key]
  if (a == null || b == null) return 'No comparison'
  const points = key === 'errors' || key === 'cpu'
  const value = points || !a ? b - a : (b - a) * 100 / a
  const worse = key === 'rps' ? value < 0 : value > 0
  return <span className={worse ? 'font-bold' : 'text-ink-2'}>{value > 0 ? '+' : ''}{number(value)} {points ? 'pp' : a ? '%' : units[key]}{worse && ' · regression'}</span>
}

function Overview({ data }: { data: Data }) {
  const r = data.runtime
  if (!data.selected || !data.configured) return <p>Open Settings to connect Grafana Cloud and map this project.</p>
  if (!r) return <p role="alert">{data.failure}</p>
  if (!Object.keys(r.after).length) return <p>No telemetry for this service, environment and period. Check label names in Settings.</p>
  return <>
    <p className="text-ink-2">{data.selected.service} · Compared with the previous period · Updated {new Date(r.to).toLocaleTimeString()}</p>
    {r.after.rps === 0 && <p>No request activity during this period.</p>}
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
      {(Object.keys(labels) as (keyof Metrics)[]).map(key => {
        const value = r.after[key]
        return <article className={panel} key={key}>
          <h3 className="font-semibold">{labels[key]}</h3>
          <div className="text-xl font-bold tabular-nums">{value == null ? 'No data' : <>{number(value)} <small>{units[key]}</small></>}</div>
          {delta(r, key)}
        </article>
      })}
    </div>
  </>
}

export const OpenObservability = createContext<(repo: string, revision?: string) => void>(() => {})
type Open = (view: 'tracks' | 'roster' | 'agents', id: string) => void
type Act = (action: string, values?: Record<string, unknown>) => Promise<void>
function Changes({ data, open, initial, act, busy }: { data: Data; open: Open; initial?: string; act?: Act; busy: boolean }) {
  return <>
    {act && data.selected && <form className={panel} onSubmit={e => {
      e.preventDefault()
      const values = Object.fromEntries(new FormData(e.currentTarget))
      act('deploy', { ...values, at: Date.parse(String(values.at)), until: values.until ? Date.parse(String(values.until)) : undefined })
    }}>
      <h2 className="font-bold">Record deployment · {data.selected.environment}</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label className={field}>Commit or run fingerprint<input className="workspace-input min-w-0" name="revision" list="revisions" required defaultValue={initial} /></label>
        <datalist id="revisions">{data.revisions.map(r => <option key={r.id} value={r.result}>{r.id} · {r.model}</option>)}</datalist>
        <label className={field}>Deployed at<input className="workspace-input min-w-0" type="datetime-local" required name="at" /></label>
        <label className={field}>Ended at (optional)<input className="workspace-input min-w-0" type="datetime-local" name="until" /></label>
        <label className={field}>Task category<input className="workspace-input" name="category" required /></label>
        <label className={field}>Development cost (USD, optional)<input className="workspace-input" name="usd" type="number" step="any" min="0" /></label>
        <label className={field}>Cost source<select className="workspace-input" name="kind"><option value="actual">Actual</option><option value="estimated">Estimated</option></select></label>
      </div>
      <button disabled={busy} className={button}>Record deployment</button>
    </form>}
    <h2 className="text-base font-bold">Recent changes</h2>
    {!data.changes.length && <p className="text-ink-2">No deployments in this period. Record a deployment in Changes to compare revisions.</p>}
    {data.changes.slice(0, act ? undefined : 3).map(d => <article key={d.id} className={panel}>
      <div className="flex flex-wrap items-center gap-3">
        <code title={d.revision}>{d.revision.slice(0, 12)}</code>
        <b>{d.category}</b><time>{new Date(d.at).toLocaleString()}</time>
        <span>{d.cost ? `$${number(d.cost.usd)} · ${d.cost.kind}` : 'Cost unknown'}</span>
        {!d.revision.startsWith('tree-') && <button className={button} onClick={() => open('tracks', d.revision)}>Tracks</button>}
        {d.comparison?.link && <a className={button} href={d.comparison.link} target="_blank" rel="noreferrer">Grafana evidence</a>}
      </div>
      {d.contributors.map(r => <div key={r.id} className="flex flex-wrap items-center gap-2">
        <span title={r.worktree}>{r.agent} · {r.model || 'Unknown model'} {r.effort} · run {r.id} · base {r.base.slice(0, 8)}</span>
        {r.tokens && <span>{number(r.tokens.input + r.tokens.output)} tokens</span>}
        <button className={button} onClick={() => open('roster', r.id)}>Roster</button>
        <button className={button} onClick={() => open('agents', r.id)}>Reports</button>
      </div>)}
      {!!d.warnings.length && <p className="font-semibold">{d.warnings.join(' · ')}</p>}
      {d.failure && <p role="alert">{d.failure}</p>}
      {d.comparison && <div className="flex flex-wrap gap-3">
        <span>Before / after · {number(d.duration / 60000)} min each</span>
        {(Object.keys(labels) as (keyof Metrics)[]).map(key => <span key={key}>{labels[key]} {delta(d.comparison!, key)}</span>)}
      </div>}
    </article>)}
  </>
}

function Trials({ data, act, open, busy }: { data: Data; act?: Act; open: Open; busy: boolean }) {
  const [tool, setTool] = useState('Claude Code')
  const groups = historical(data.changes)
  return <>
    {act ? <form className={panel} onSubmit={e => {
      e.preventDefault()
      const v = Object.fromEntries(new FormData(e.currentTarget))
      act('trial', { ...v, approved: v.approved === 'on', tool, models: [v.first, v.second], budget: tool === 'Codex' ? 2 : Number(v.budget), base: data.head })
    }}>
      <h2 className="font-bold">Controlled trial · {data.head.slice(0, 10)}</h2>
      <p>Two isolated worktrees, identical task and permissions. Five alternating k6 rounds per implementation and baseline. The base commit must contain .omni/benchmark.mjs.</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label className={field}>Tool<select className="workspace-input" value={tool} onChange={e => setTool(e.target.value)}><option>Claude Code</option><option>Codex</option></select></label>
        <label className={field}>First model<input className="workspace-input" required name="first" /></label>
        <label className={field}>Second model<input className="workspace-input" required name="second" /></label>
        <label className={field}>Task category<input className="workspace-input" required name="category" /></label>
        {tool === 'Claude Code' && <label className={field}>Total estimated budget (USD)<input className="workspace-input" type="number" min="0.01" step="0.01" required name="budget" /></label>}
      </div>
      <label className={field}>Shared task<textarea className="workspace-input" required name="task" /></label>
      <label className="block"><input type="checkbox" required name="approved" /> I approve {tool === 'Codex' ? 'two Codex launches without a dollar cap' : 'two launches splitting this budget equally (billing can exceed estimates)'} and trust the harness and generated code to run locally.</label>
      <button className={primary} disabled={busy || data.running || !data.selected}>Launch trial</button>
    </form> : <div className={panel}>
      <h2 className="font-bold">Historical comparisons · observational evidence</h2>
      <p>Grouped by agent, model, task and cost source for this project. Excludes ambiguous or incomplete attribution.</p>
      {!groups.length && <p>No attributable P95 comparisons for this period.</p>}
      {groups.map(g => {
        const gain = stats(g.gains)!
        return <p key={g.name}><b>{g.name}</b> · {gain.n} deployments · mean P95 improvement {number(gain.mean)}% · SD {gain.sd == null ? '—' : number(gain.sd)} · {g.gains.filter(n => n > 0).length}/{gain.n} improved
          {g.costs.length > 0 && <> · mean cost ${number(stats(g.costs)!.mean)}</>}
          {g.values.length > 0 && <> · {number(stats(g.values)!.mean)} pp/$</>}</p>
      })}
    </div>}
    <h2 className="text-base font-bold">Controlled results</h2>
    {!data.benchmarks.length && <p>No benchmarks in this period.</p>}
    {data.benchmarks.map(b => {
      const rows = scores(b)
      const base = rows[0].values
      return <article key={b.id} className={panel}>
      <h3 className="font-bold">{b.tool} · {b.category} · {b.task}</h3>
      <p>Base {b.base.slice(0, 10)} · controls {b.controls.slice(0, 10)} · {b.failure || (b.finished ? 'Complete' : data.running ? 'Running' : 'Interrupted')}</p>
      <div className="grid gap-3 xl:grid-cols-3">
        {rows.map((c, i) => <div key={i} className="min-w-0 space-y-1 rounded-lg bg-panel p-3 tabular-nums">
          <b>{c.model}</b>
          <p>{c.failure || (c.passed ? 'Tests passed' : 'Unverified')} · {c.samples.length}/5 rounds passed{b.finished && ` (${c.samples.length * 20}%)`}</p>
          {i > 0 && <p>{c.cost ? `$${number(c.cost.usd)} · ${c.cost.kind}` : 'Cost unknown'}</p>}
          {c.values && <>
            <p>P95 {number(c.values.latency.mean)} ms · SD {number(c.values.latency.sd!)}</p>
            <p>{number(c.values.rps.mean)} req/s · {number(c.values.memory.mean)} MB peak RSS</p>
            {i > 0 && base && <p>Saved {number(base.latency.mean - c.values.latency.mean)} ms and {number(base.memory.mean - c.values.memory.mean)} MB · throughput change {number(c.values.rps.mean - base.rps.mean)} req/s</p>}
            {i > 0 && c.improvement != null && <p>P95 improvement {number(c.improvement)}%</p>}
            {c.value != null && <p>{number(c.value)} pp/$</p>}
          </>}
          {c.run && <button className={button} onClick={() => open('roster', c.run!)}>Run {c.run}</button>}
          {act && c.run && b.finished && <details>
            <summary className="cursor-pointer">Record cost</summary>
            <form className="grid gap-2" onSubmit={e => {
              e.preventDefault()
              act('cost', { id: b.id, run: c.run, ...Object.fromEntries(new FormData(e.currentTarget)) })
            }}>
              <label className={field}>USD<input type="number" step="any" min="0" required name="usd" className="workspace-input" /></label>
              <select aria-label="Cost source" name="kind" className="workspace-input"><option value="actual">Actual</option><option value="estimated">Estimated</option></select>
              <button disabled={busy} className={button}>Save cost</button>
            </form>
          </details>}
        </div>)}
      </div>
    </article>})}
  </>
}

function Automation({ data, act, busy }: { data: Data; act: Act; busy: boolean }) {
  const rule = data.rule
  return <form className={panel} onSubmit={e => {
    e.preventDefault()
    const v = Object.fromEntries(new FormData(e.currentTarget))
    act('automate', { model: v.model, base: data.head, approved: v.approved === 'on', threshold: Number(v.threshold),
      cooldown: Number(v.cooldown), limit: Number(v.limit), remaining: Number(v.remaining), budget: Number(v.budget) })
  }}>
    <h2 className="font-bold">Automatic investigations · {rule ? rule.environment : 'Off'}</h2>
    {rule ? <>
      <p>{rule.status} · {rule.remaining} incidents left · {rule.model} · P95 +{rule.threshold}% · ${rule.budget} estimated per incident</p>
      <button type="button" className={button} disabled={busy} onClick={() => act('automate', { enabled: false, environment: rule.environment })}>Disable automation</button>
    </> : <>
      <p>Check new deployments every minute for this server session. Each incident starts a read-only Claude Code run, then an isolated candidate and k6 verification. Merge manually.</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label className={field}>Claude model<input className="workspace-input" name="model" required /></label>
        <label className={field}>P95 increase (%)<input className="workspace-input" type="number" min="1" defaultValue="20" name="threshold" required /></label>
        <label className={field}>Cooldown (minutes)<input className="workspace-input" type="number" min="1" defaultValue="60" name="cooldown" required /></label>
        <label className={field}>Concurrent investigations on this PC<input className="workspace-input" type="number" min="1" defaultValue="1" name="limit" required /></label>
        <label className={field}>Maximum incidents<input className="workspace-input" type="number" min="1" defaultValue="1" name="remaining" required /></label>
        <label className={field}>Budget per incident (USD)<input className="workspace-input" type="number" min="0.01" step="0.01" name="budget" required /></label>
      </div>
      <label className="block"><input type="checkbox" name="approved" required /> I approve these paid runs and trust the local harness at {data.head.slice(0, 10)} and generated code to execute on this PC. Billing can exceed estimates.</label>
      <button className={button} disabled={!data.selected || busy || !data.configured}>Enable automation</button>
    </>}
  </form>
}

function CandidateReview({ item, act, busy }: { item: Data['investigations'][number]; act: Act; busy: boolean }) {
  const { data, error } = useJson<{ diff: string }>('/api/runs/review?id=' + encodeURIComponent(item.candidate!))
  return <details>
    <summary className="cursor-pointer">Review candidate {item.verified?.slice(0, 14)}</summary>
    {error && <p role="alert">{error}</p>}
    <pre className="my-3 max-h-96 overflow-auto rounded-lg bg-panel p-3">{data?.diff || 'No diff available'}</pre>
    {!item.approved && <button className={primary} disabled={busy || !data?.diff} onClick={() => act('approve', { id: item.id, revision: item.verified, approved: true })}>Approve reviewed revision</button>}
  </details>
}

function Investigations({ data, act, open, busy }: { data: Data; act: Act; open: Open; busy: boolean }) {
  const [tool, setTool] = useState('Claude Code')
  const [model, setModel] = useState('')
  const launch = (action: string, id: string) => {
    const prompt = action === 'verify' ? 'Run the trusted benchmark harness and candidate code on this PC?' :
      `Approve one potentially paid ${tool} run using ${model} to ${action === 'investigate' ? 'investigate read-only' : 'prepare an isolated candidate'}?`
    if (window.confirm(prompt)) act(action, { tool, model, approved: true, id, deployment: id })
  }
  return <>
    <div className={panel}>
      <h2 className="font-bold">Investigate a deployment</h2>
      <p>Start read-only. Review findings in Reports before requesting a candidate. Only a measured improvement counts as verified.</p>
      <div className="flex flex-wrap gap-3">
        <label className={field}>Tool<select className="workspace-input" value={tool} onChange={e => setTool(e.target.value)}><option>Claude Code</option><option>Codex</option></select></label>
        <label className={field}>Model<input className="workspace-input" value={model} onChange={e => setModel(e.target.value)} /></label>
      </div>
      {!data.changes.length && <p>Record a deployment in Changes first.</p>}
      {data.changes.map(d => <div key={d.id} className="flex flex-wrap items-center gap-3">
        <code>{d.revision.slice(0, 10)}</code><span>{new Date(d.at).toLocaleString()}</span>
        {d.comparison ? <span>P95 {delta(d.comparison, 'p95')}</span> : d.failure || 'No comparable evidence'}
        <button className={button} disabled={busy || !model || !d.comparison || d.revision.startsWith('tree-')} onClick={() => launch('investigate', d.id)}>Investigate</button>
      </div>)}
    </div>
    {data.investigations.map(i => <article key={i.id} className={panel}>
      <h3 className="font-bold">{i.revision.slice(0, 10)} · {i.state}</h3>
      {i.requested && <p>Agent requested a benchmark.</p>}
      {i.failure && <p role="alert">{i.failure}</p>}
      <div className="flex flex-wrap gap-2">
        {i.review && <button className={button} onClick={() => open('agents', i.review!)}>Findings in Reports</button>}
        {i.candidate && <button className={button} onClick={() => open('agents', i.candidate!)}>Candidate report</button>}
        {i.state === 'Findings ready' && <button className={button} disabled={busy || !model} onClick={() => launch('candidate', i.id)}>Prepare candidate</button>}
        {i.candidate && !i.verified && ['Awaiting verification', 'Stopped', 'Improvement not verified'].includes(i.state) && <button className={button} disabled={busy || data.running} onClick={() => launch('verify', i.id)}>Approve benchmark</button>}
      </div>
      {i.verified && <CandidateReview item={i} act={act} busy={busy} />}
    </article>)}
  </>
}

export function Observability({ path, initial, open }: { path: string; initial?: string; open: Open }) {
  const [environment, setEnvironment] = useState('')
  const [hours, setHours] = useState('168')
  const [tab, setTab] = useState(initial ? 'Changes' : 'Overview')
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const params = new URLSearchParams({ path, environment, hours, tab, refresh: String(refresh) })
  const { data, error } = useJson<Data>('/api/observability?' + params, tab === 'Benchmarks' ? 10000 : tab === 'Investigations' ? 30000 : 0)
  const selected = data?.selected
  async function act(action: string, values: Record<string, unknown> = {}) {
    setBusy(true)
    setMessage('')
    try {
      const result = await post<{ message: string }>('/api/observability/' + action, { repo: path, environment: selected?.environment, ...values })
      setMessage(result.message)
      if (action === 'map') setEnvironment(String(values.environment))
      setRefresh(n => n + 1)
    } catch (e) { setMessage((e as Error).message) }
    finally { setBusy(false) }
  }
  return <section className="min-w-0 space-y-4 p-4 text-sm [overflow-wrap:anywhere] lg:overflow-y-auto lg:p-6">
    <div className="flex flex-wrap items-end gap-3">
      <h1 className="mr-auto text-xl font-bold">Observability</h1>
      {selected && <label className={field}>Environment<select className="workspace-input" value={selected.environment} onChange={e => setEnvironment(e.target.value)}>
        {data.config.mappings.map(m => <option key={m.environment}>{m.environment}</option>)}
      </select></label>}
      <label className={field}>Period<select className="workspace-input" value={hours} onChange={e => setHours(e.target.value)}>
        {Object.entries(periods).map(([n, label]) => <option key={n} value={n}>{label}</option>)}
      </select></label>
      {data?.link && <a className={button} href={data.link} target="_blank" rel="noreferrer">View in Grafana</a>}
      <button className={button} onClick={() => { setMessage(''); setRefresh(n => n + 1) }}>Refresh</button>
    </div>
    <nav aria-label="Observability" className="grid grid-cols-3 border-b border-rule sm:flex sm:flex-wrap">
      {['Overview', 'Changes', 'Benchmarks', 'Models', 'Investigations', 'Settings'].map(name =>
        <button key={name} className="workspace-tab" aria-current={tab === name ? 'page' : undefined} onClick={() => { setTab(name); setMessage('') }}>{name}</button>)}
    </nav>
    <p role="status">{error || message || (!data ? 'Loading…' : '')}</p>
    {data && tab === 'Overview' && <Overview data={data} />}
    {data && tab === 'Investigations' && <Investigations data={data} act={act} open={open} busy={busy} />}
    {data && tab === 'Investigations' && <Automation data={data} act={act} busy={busy} />}
    {data && (tab === 'Models' || tab === 'Benchmarks') && <Trials data={data} open={open} act={tab === 'Benchmarks' ? act : undefined} busy={busy} />}
    {data && (tab === 'Changes' || tab === 'Overview') && <Changes data={data} open={open} initial={initial} act={tab === 'Changes' ? act : undefined} busy={busy} />}
    {data && tab === 'Settings' && <div className="grid gap-4 xl:grid-cols-2">
      <div className={panel}>
        <h2 className="text-base font-bold">Settings · Grafana Cloud Metrics</h2>
        <p>{data.configured ? 'Server credentials configured.' : 'Connection not configured.'}</p>
        <p className="text-ink-2">Set <code>OMNI_GRAFANA_ENDPOINT</code> (query URL), <code>OMNI_GRAFANA_INSTANCE</code> and <code>OMNI_GRAFANA_TOKEN</code> in the server process. Use a dedicated <code>metrics:read</code> token. Restart the server after changes.</p>
        <button className={button} disabled={busy} onClick={() => act('test')}>Test connection</button>
      </div>
      <form className={panel} key={selected?.environment} onSubmit={e => {
        e.preventDefault()
        const values = Object.fromEntries(new FormData(e.currentTarget))
        act('map', { ...values, names: values })
      }}>
        <h2 className="text-base font-bold">Project mapping</h2>
        <label className={field}>Service (job)<input className="workspace-input" required name="service" defaultValue={selected?.service} /></label>
        <label className={field}>Environment label<input className="workspace-input" required name="environment" defaultValue={selected?.environment} /></label>
        <label className={field}>Dashboard URL (optional)<input className="workspace-input" type="url" name="dashboard" defaultValue={selected?.dashboard} /></label>
        <details><summary className="cursor-pointer">Prometheus labels and metrics</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {Object.entries(selected?.names ?? data.defaults).map(([key, value]) => <label key={key} className={field}>
              {({ job: 'Service label', env: 'Environment label name', status: 'HTTP status label', duration: 'Duration histogram (seconds)', cpu: 'CPU counter (seconds)', memory: 'Memory gauge (bytes)' } as Record<string, string>)[key]}
              <input className="workspace-input min-w-0" name={key} defaultValue={value} />
            </label>)}
          </div>
        </details>
        <p className="text-ink-2">Enter another environment to add a mapping.</p>
        <button className={primary} disabled={busy}>Save mapping</button>
      </form>
    </div>}
  </section>
}
