import { useEffect, useRef, useState } from 'react'
import type { Agent, Version } from '../server/agents.ts'
import type { SourceData } from '../server/benchmarks.ts'
import type { Tool } from '../server/runs.ts'
import type { Focus, Row, Weights, WeightsEntry } from '../server/suggest.ts'
import { pluginWarning, weightsKeyOf, whereOf } from './agents.ts'
import { applyPick } from './apply-pick.ts'
import { button, post, useJson } from './ui.tsx'

const SOURCES = {
  aa: { label: 'Artificial Analysis', key: 'OMNI_AA_KEY' },
  openrouter: { label: 'OpenRouter', key: 'OMNI_OPENROUTER_KEY' },
} as const
type Source = keyof typeof SOURCES
type SuggestionsData = {
  weights: Weights
  rows: Row[]
  sources: Record<Source, SourceData & { hasKey: boolean }>
  applied?: WeightsEntry['applied']
}

const SLIDERS = { quality: 'Quality', cost: 'Cost', speed: 'Speed' } as const
const FOCUS: Record<Focus, string> = { general: 'General', engineering: 'Engineering', tooluse: 'Tool use', design: 'Design' }
const COLUMNS = [
  ['aa', 'intelligence', 'AA Intelligence'],
  ['aa', 'engineering', 'AA Engineering'],
  ['aa', 'costPerTask', 'AA cost/task'],
  ['aa', 'outputSpeed', 'AA tokens/sec'],
  ['openrouter', 'tau_bench_verified_airline', 'OpenRouter τ-bench'],
  ['openrouter', 'costPerTask', 'OpenRouter cost/task'],
  ['openrouter', 'codecategories', 'Design Arena code Elo'],
  ['openrouter', 'website', 'Design Arena website Elo'],
  ['openrouter', 'uicomponent', 'Design Arena UI Elo'],
] as const

const sourceNames = Object.keys(SOURCES) as Source[]
const dates = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const number = new Intl.NumberFormat('en-GB', { maximumSignificantDigits: 4 })
const cell = 'border-b border-rule px-2 py-1 align-top'

function DataDate({ at, stale = false }: { at?: string; stale?: boolean }) {
  const timestamp = Date.parse(at ?? '')
  if (!Number.isFinite(timestamp)) return 'no dated data'
  return <><time dateTime={at} title={at}>{dates.format(timestamp)}</time>{stale && Date.now() - timestamp > 30 * 86_400_000 && ' (may be stale)'}</>
}

function dataAsOf(row: Row) {
  // A pick can use several sources. Use the oldest date so fresher data cannot hide stale data.
  return row.numbers.reduce((oldest, { value, asOf }) =>
    value !== null && Number.isFinite(Date.parse(asOf)) && (!oldest || Date.parse(asOf) < Date.parse(oldest)) ? asOf : oldest, '')
}

export function Suggestions({ agent, tool, version, revision, onUpdated, onApplied, hasEdits }: {
  agent: Agent
  tool: Tool
  version: Version
  revision: number
  onUpdated: () => void
  onApplied: (notice?: string) => void
  hasEdits: () => boolean
}) {
  const key = weightsKeyOf(agent)
  const { data, error: loadError } = useJson<SuggestionsData>(`/api/suggestions?${new URLSearchParams({ agent: key, tool, v: String(revision) })}`)
  const last = useRef<SuggestionsData>(undefined)
  if (data) last.current = data
  const result = last.current
  const [sortByStars, setSortByStars] = useState(false)
  const [pendingWeights, setPendingWeights] = useState<Weights>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // A save gives the file a new stamp, so a "save your edits first" message no longer applies.
  useEffect(() => setError(''), [version.stamp])

  useEffect(() => {
    if (!pendingWeights || busy) return
    // Let slider drags settle before writing to disk or reranking.
    const timer = setTimeout(async () => {
      setBusy(true)
      setError('')
      try {
        const saved = await post<WeightsEntry>('/api/weights', { agent: key, weights: pendingWeights })
        if (last.current) last.current = { ...last.current, weights: saved.weights }
        onUpdated()
      } catch (e) {
        setError((e as Error).message)
      } finally {
        setPendingWeights((current) => current === pendingWeights ? undefined : current)
        setBusy(false)
      }
    }, 250)
    return () => clearTimeout(timer)
  }, [busy, key, onUpdated, pendingWeights])

  const refresh = async () => {
    setBusy(true)
    setError('')
    try {
      await post('/api/benchmarks/refresh', {})
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      onUpdated()
    }
  }

  const apply = async (row: Row, asOf: string) => {
    if (hasEdits()) {
      setError(`Save your ${tool} edits before applying a suggestion.`)
      return
    }
    const warning = agent.scope === 'plugin' ? `\n\n${pluginWarning(agent.plugin)}` : ''
    if (!confirm(`Write ${row.model}, ${row.effort} to ${version.file}?${warning}`)) return
    if (!row.usedHere && !confirm(`${row.model} hasn't been used on this PC yet. Write it anyway?`)) return

    setBusy(true)
    setError('')
    let saved = false
    try {
      await applyPick(async (fields) => {
        await post('/api/agents/save', { ...whereOf(agent), tool, fields, stamp: version.stamp })
        saved = true
      }, (applied) => post('/api/weights', { agent: key, applied }), version, { ...row, dataAsOf: asOf }, new Date().toISOString())
      onApplied('Suggestion applied.')
    } catch (e) {
      setError(saved ? `The agent file was saved, but recording the pick failed. ${(e as Error).message}` : (e as Error).message)
      if (saved) onApplied()
    } finally {
      if (saved) onUpdated()
      setBusy(false)
    }
  }

  const weights = pendingWeights ?? result?.weights
  // Cached data still ranks the rows without a key, so its columns and dates stay visible.
  const columns = COLUMNS.filter(([source]) => result?.sources[source].hasKey || result?.sources[source].asOf)
  const rows = result?.rows ?? []
  const ordered = sortByStars ? [...rows].sort((a, b) =>
    (b.stars?.avg ?? 0) - (a.stars?.avg ?? 0) || (b.stars?.count ?? 0) - (a.stars?.count ?? 0)) : rows
  const applied = result?.applied?.tool === tool ? result.applied : undefined
  const canApply = agent.scope !== 'built-in' && version.readable

  return (
    <section aria-label={`Suggestions for ${tool}`} className="grid min-w-0 gap-3 border-t border-rule pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-extrabold">Suggestions for {tool}</h3>
        <button type="button" className={button} disabled={busy} onClick={refresh}>Refresh</button>
      </div>
      {loadError && <p role="alert" className="text-stop">{loadError}</p>}
      {error && <p role="alert" className="text-stop">{error} {/changed on disk/.test(error) && <button className={button} onClick={() => { setError(''); onApplied(); onUpdated() }}>Reload</button>}</p>}
      {!result && !loadError && <p>Loading suggestions…</p>}
      {result && sourceNames.map((name) => {
        const source = result.sources[name]
        if (source.hasKey && !source.error) return null
        return <div key={name} className="text-sm">
          {!source.hasKey && <p>Set up {SOURCES[name].label} with <code>setx {SOURCES[name].key} &lt;your key&gt;</code>. Restart the server after setting it.</p>}
          {source.error && <p role="alert" className="text-stop">{SOURCES[name].label} failed. {source.error} {source.asOf ? <>Using data from <DataDate at={source.asOf} stale />.</> : 'No cached data is available.'}</p>}
        </div>
      })}
      {weights && <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        {(Object.keys(SLIDERS) as (keyof typeof SLIDERS)[]).map((metric) => (
          <label key={metric} className="grid font-semibold">
            <span>{SLIDERS[metric]} {weights[metric]}</span>
            <input type="range" min={0} max={10} value={weights[metric]} onChange={(e) => setPendingWeights({ ...weights, [metric]: e.target.valueAsNumber })} />
          </label>
        ))}
        <fieldset className="flex flex-wrap gap-x-3">
          <legend className="font-semibold">Focus</legend>
          {(Object.keys(FOCUS) as Focus[]).map((focus) => (
            <label key={focus}>
              <input type="checkbox" checked={weights.focus.includes(focus)} onChange={(e) => setPendingWeights({
                ...weights, focus: e.target.checked ? [...weights.focus, focus] : weights.focus.filter((entry) => entry !== focus),
              })} /> {FOCUS[focus]}
            </label>
          ))}
        </fieldset>
      </div>}
      {result && (ordered.length ? (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={`${tool} model rankings`}>
          <table className="w-full text-left text-sm">
            <thead><tr className="bg-panel">
              <th scope="col" className={cell}>Model, effort</th>
              <th scope="col" className={cell}>Score</th>
              {columns.map(([source, metric, label]) => (
                <th scope="col" key={`${source}-${metric}`} className={cell}>
                  {label}{source === 'openrouter' && ' (all efforts)'}<br /><DataDate at={result.sources[source].asOf} stale />
                </th>
              ))}
              <th scope="col" className={cell}>Your stars</th>
              {canApply && <th scope="col" className={cell}>Apply</th>}
            </tr></thead>
            <tbody>{ordered.map((row) => {
              const asOf = dataAsOf(row)
              const inFile = row.model === version.model && row.effort === version.effort
              return <tr key={`${row.model}:${row.effort}`}>
                <th scope="row" className={cell}>
                  {row.model}, {row.effort}
                  {row === rows[0] && <span className="block font-normal">Suggested</span>}
                  {!row.usedHere && <span className="block font-normal text-ink-2">not used here yet</span>}
                </th>
                <td className={cell}>{row.score.toFixed(2)}<br /><DataDate at={asOf} stale />{row.partial.length > 0 && <span className="block">partial data</span>}</td>
                {columns.map(([source, metric]) => {
                  const entry = row.numbers.find((item) => item.source === source && item.metric === metric)
                  return <td key={`${source}-${metric}`} className={cell}>
                    {entry?.value == null ? '—' : <>
                      {metric === 'costPerTask' && '$'}{number.format(entry.value)}
                      {entry.asOf && entry.asOf !== result.sources[source].asOf && <><br /><DataDate at={entry.asOf} stale /></>}
                    </>}
                  </td>
                })}
                <td className={cell}>{row.stars ? <>{row.stars.avg.toFixed(1)} ({row.stars.count}, latest <DataDate at={row.stars.latest} />)</> : 'not rated'}</td>
                {canApply && <td className={cell}>{inFile ? 'In file' : <button type="button" className={button} disabled={busy || !asOf} aria-label={`Apply ${row.model}, ${row.effort}`} onClick={() => apply(row, asOf)}>Apply</button>}</td>}
              </tr>
            })}</tbody>
          </table>
        </div>
      ) : <p>No ranked models yet, because no source has a quality score for this tool.</p>)}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {rows.length > 0 && <label><input type="checkbox" checked={sortByStars} onChange={(e) => setSortByStars(e.target.checked)} /> Sort by my ratings</label>}
        <p>Now in the file: {version.model || 'tool default model'}, {version.effort || 'tool default effort'}</p>
        {applied && <p>Applied <DataDate at={applied.at} />, from data of <DataDate at={applied.dataAsOf} stale /> ({applied.model}, {applied.effort})</p>}
      </div>
      <p className="text-sm text-ink-2">Data: Artificial Analysis (<a className="underline" href="https://artificialanalysis.ai/">artificialanalysis.ai</a>) · OpenRouter evals and Design Arena via <a className="underline" href="https://openrouter.ai/">openrouter.ai</a></p>
    </section>
  )
}
