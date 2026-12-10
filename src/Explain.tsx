import { useState } from 'react'
import type { FlowDetail, FlowSummary, ShownStep } from '../server/flows.ts'
import type { StartRequest } from './Runs.tsx'
import { sharedPath, typeOf } from './explain.ts'
import { button, useJson } from './ui.tsx'

const show = (v: unknown) => JSON.stringify(v, null, 1)?.replace(/\n\s*/g, ' ') ?? 'undefined'
// The other examples' dashed lanes, in the same colours as Tracks' lanes.
const LANES = ['var(--color-a2)', 'var(--color-a3)']

function Step({ step, stale, types, lanes, follows }: { step: ShownStep; stale: string; types: boolean; lanes: { name: string; on: boolean; leaves: boolean }[]; follows: string }) {
  return (
    <li className="grid grid-cols-1 gap-2 border-t border-rule py-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,22rem)]">
      <div className="min-w-0">
        <p className="text-[12px] text-ink-2">
          <span className="font-mono">{step.file}:{step.line}</span>
          {stale && <b className="ml-2 rounded-sm bg-since px-1 text-ink">{stale}</b>}
        </p>
        {step.code ? (
          <pre className="overflow-x-auto font-mono text-[13px] leading-5">
            {step.code.lines.map((l, i) => {
              const n = step.code!.start + i
              return <div key={n} className={n === step.line ? 'bg-panel font-semibold' : 'text-ink-2'}><span aria-hidden className="mr-3 inline-block w-8 text-right text-ink-2 select-none">{n}</span>{l}</div>
            })}
          </pre>
        ) : (
          <p className="text-sm text-ink-2">{step.note}</p>
        )}
      </div>
      <div aria-hidden className="hidden items-stretch gap-1 md:flex">
        <span className="relative w-5 border-l-[3px] border-a1"><span className="absolute top-3 -left-[9px] size-4 rounded-full border-[3px] border-a1 bg-sheet" /></span>
        {lanes.map((lane, i) => <span key={lane.name} className="w-2" style={lane.on ? { borderLeft: `3px dashed ${LANES[i]}` } : undefined} />)}
      </div>
      <div className={`min-w-0 self-start rounded-sm border px-2 py-1 ${step.changed ? 'border-l-4 border-run' : 'border-ink-2'}`}>
        <p className="font-medium">
          {step.label ?? follows}
          {step.changed && <span className="ml-2 text-sm font-normal text-ink-2">changed here</span>}
        </p>
        <p className="font-mono text-[13px] break-all">{types ? typeOf(step) : show(step.value)}</p>
        {lanes.filter((l) => l.on && l.leaves).map((l) => <p key={l.name} className="mt-1 text-sm text-ink-2">{l.name} leaves here</p>)}
      </div>
    </li>
  )
}

function FlowView({ path, slug }: { path: string; slug: string }) {
  const { data: flow, error } = useJson<FlowDetail>(`/api/flow?path=${encodeURIComponent(path)}&slug=${slug}`, 15_000)
  const [pick, setPick] = useState(0)
  const [types, setTypes] = useState(false)
  if (error) return <p className="p-5" role="alert">{error}</p>
  if (!flow) return <p className="p-5 text-ink-2">Reading the flow</p>
  const shown = flow.examples[pick] ?? flow.examples[0]
  const others = flow.examples.filter((ex) => ex !== shown).map((ex) => ({ name: ex.name, path: sharedPath(shown.steps, ex.steps) }))
  const STALE = { same: '', changed: 'changed since this flow', gone: 'gone from this checkout' }
  return (
    <div className="grid min-h-0 grid-cols-1 xl:grid-cols-[minmax(0,1fr)_260px]">
      <section className="min-w-0 p-5 xl:overflow-y-auto">
        <h1 className="text-xl font-semibold">{flow.title}</h1>
        <p className="text-ink-2">Follows <code className="font-mono">{flow.follows}</code> with {shown.name}, at commit <span className="font-mono">{flow.commit.slice(0, 7)}</span>. Input <code className="font-mono text-[13px] break-all">{show(shown.input)}</code></p>
        <ol className="mt-3">
          {shown.steps.map((s, i) => (
            <Step key={i} step={s} stale={STALE[flow.files[s.file]]} types={types} follows={flow.follows}
              lanes={others.map((o) => ({ name: o.name, on: Boolean(o.path?.rows.includes(i)), leaves: Boolean(o.path?.splits.includes(i)) }))} />
          ))}
        </ol>
      </section>
      <aside className="border-t border-rule p-5 xl:overflow-y-auto xl:border-t-0 xl:border-l">
        <fieldset>
          <legend className="font-semibold">Example</legend>
          {flow.examples.map((ex, i) => (
            <label key={i} className="mt-2 flex items-baseline gap-2">
              <input type="radio" name="example" checked={ex === shown} onChange={() => setPick(i)} />
              <span className="min-w-0">
                <span className="block font-medium">{ex.name}</span>
                <span className="block font-mono text-[12px] break-all text-ink-2">{show(ex.input)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <fieldset className="mt-4">
          <legend className="font-semibold">Show</legend>
          {(['Values', 'Types'] as const).map((label) => (
            <label key={label} className="mr-4 inline-flex items-center gap-1">
              <input type="radio" name="show" checked={types === (label === 'Types')} onChange={() => setTypes(label === 'Types')} />
              {label}
            </label>
          ))}
        </fieldset>
        <h2 className="mt-4 font-semibold">Key</h2>
        <ul className="text-sm">
          <li className="flex items-center gap-2"><span className="w-6 border-t-[3px] border-a1" />this example's value</li>
          {others.map((o, i) => (
            <li key={o.name} className="flex items-center gap-2">
              <span className="w-6" style={{ borderTop: `3px dashed ${LANES[i]}` }} />
              {o.path ? `${o.name} runs the same lines` : `${o.name} shares no lines with this one`}
            </li>
          ))}
          <li className="flex items-center gap-2"><span className="w-6 border-t-4 border-run" />value changed here, also said in words</li>
        </ul>
      </aside>
    </div>
  )
}

function WriteFlow({ path, onStart }: { path: string; onStart: (request: StartRequest) => void }) {
  const [what, setWhat] = useState('')
  const start = () => onStart({
    repo: path,
    agent: { scope: 'built-in', name: 'explainer' },
    task: `Write a flow that explains ${what.trim()}. Save it in .omni/flows as the explainer instructions say.`,
  })
  return (
    <form className="mt-4 border-t border-rule pt-3" onSubmit={(e) => (e.preventDefault(), start())}>
      <label className="flex flex-col gap-1 text-sm font-medium">
        What should a flow explain?
        <input value={what} onChange={(e) => setWhat(e.target.value)} placeholder="how ticking a to-do reaches TODO.md" className="rounded-sm border border-ink-2 bg-transparent px-2 py-0.5 font-normal" />
      </label>
      <button disabled={!what.trim()} className={`${button} mt-2`}>Write a flow</button>
    </form>
  )
}

export function ExplainView({ path, onStart }: { path: string; onStart: (request: StartRequest) => void }) {
  const { data: flows, error } = useJson<FlowSummary[]>(`/api/flows?path=${encodeURIComponent(path)}`, 15_000)
  const [picked, setPicked] = useState<string>()
  const slug = picked ?? flows?.find((f) => !f.error)?.slug
  const current = flows?.find((f) => f.slug === slug)
  return (
    <div className="grid min-h-0 min-w-0 grid-cols-1 lg:grid-cols-[200px_minmax(0,1fr)]">
      <nav aria-label="Flows" className="min-w-0 border-b border-rule p-4 lg:overflow-y-auto lg:border-r lg:border-b-0">
        <h2 className="font-semibold">Flows</h2>
        {error && <p className="mt-1" role="alert">{error}</p>}
        {flows?.length === 0 && <p className="mt-1 text-sm text-ink-2">No flows in this project yet.</p>}
        <ul className="mt-1">
          {flows?.map((f) => (
            <li key={f.slug}>
              <button onClick={() => setPicked(f.slug)} aria-current={f.slug === slug} className={`w-full rounded-sm px-2 py-1 text-left ${f.slug === slug ? 'bg-panel font-medium' : ''}`}>
                <span className="block truncate">{f.title ?? f.slug}</span>
                {f.error && <span className="block text-sm font-normal text-ink-2">Can't be read: {f.error}</span>}
              </button>
            </li>
          ))}
        </ul>
        {flows?.length !== 0 && <WriteFlow path={path} onStart={onStart} />}
      </nav>
      {current?.error ? <p className="p-5" role="alert">{current.slug}.json can't be read: {current.error}</p> : slug ? <FlowView key={slug} path={path} slug={slug} /> : flows?.length === 0 ? (
        <section className="max-w-xl p-5">
          <h1 className="text-xl font-semibold">Explain code</h1>
          <p className="mt-1 text-ink-2">A flow follows one value through the code with a few small examples.</p>
          <WriteFlow path={path} onStart={onStart} />
        </section>
      ) : <div />}
    </div>
  )
}
