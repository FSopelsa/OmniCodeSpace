import { useContext, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from 'react'
import { OpenObservability } from './Observability.tsx'
import type { Agent, Where } from '../server/agents.ts'
import type { Order } from '../server/orders.ts'
import type { Rating } from '../server/ratings.ts'
import type { Line, Run, Tool } from '../server/runs.ts'
import type { project } from '../server/project.ts'
import type { PlanUsage } from '../server/used.ts'
import { OUTCOME_ASK } from '../server/outcome.ts'
import { SCOPE, TOOLS, fullName, keyOf, standaloneTools, toolOf, versionOf, whereOf } from './agents.ts'
import { RunReportReader } from './ReportReader.tsx'
import { PANEL_DEFAULT, PANEL_MIN, panelMax } from './panel-width.ts'
import { byProject } from './roster.ts'
import { confirmRunRemoval } from './run-actions.ts'
import { DraftTasks } from './Projects.tsx'
import { Reminder } from './Todo.tsx'
import { RunTerminal } from './Terminal.tsx'
import { Lamp, ago, button, clock, modelName, post, primary, useJson } from './ui.tsx'

type Repo = { name: string; path: string }
export type StartRequest = { repo?: string; task?: string; agent?: Where; baseRef?: string }
type Review = { commits: string[]; uncommitted: string[]; diff: string; merge: { into: string; conflicts: string[] } | null; findings: string; docs: string[] }

const STATUS: Record<Run['status'], string> = { running: 'Working', waiting: 'Waiting for you', finished: 'Finished', failed: 'Failed', stopped: 'Stopped' }
const lampOf = (run: Run) => (run.status === 'waiting' ? 'wait' : run.status === 'running' ? 'run' : 'off')
const code = 'font-mono text-code'
// The agent without its scope, or the tool when the run works as no particular agent.
const agentName = (run: Run) => (run.agent ?? run.template)?.replace(/^[^/]+\//, '') || run.tool

// With an order, the project and the task come from the order. With after, the run carries on in that run's folder.
export function StartDialog({ repos, current, order, after, agent, initialTask = '', baseRef, onClose, onStarted }: { repos: Repo[]; current?: string; order?: Order; after?: Run; agent?: Where; initialTask?: string; baseRef?: string; onClose: () => void; onStarted: (run: Run) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [repo, setRepo] = useState(order?.repo ?? after?.repo ?? current ?? repos[0]?.path ?? '')
  // A fix starts with Claude Code, not the reviewer's tool: the bug fixer commits, and Codex can't.
  const [tool, setTool] = useState<Tool>(order?.to ?? 'Claude Code')
  const [model, setModel] = useState(order?.model ?? '')
  const [effort, setEffort] = useState('')
  // Deleting review.md once all is fixed keeps the report off the branch, and a later Review stops offering a fix.
  // The last paragraph is the report the server reads for the review card. Check asks for the same.
  const [task, setTask] = useState(after ? `Fix the findings in review.md, most severe first. Don't commit review.md. Delete it once every finding is fixed.\n\n${OUTCOME_ASK}` : initialTask)
  const [picked, setPicked] = useState(agent ? keyOf(agent) : after ? keyOf({ scope: 'built-in', name: 'bug-fixer' }) : '')
  const all = useJson<Agent[]>(order ? null : '/api/agents').data ?? []
  // Another project's agents can't run here.
  const agents = all.filter((a) => a.scope !== 'project' || a.repo === repo)
  const chosen = agents.find((a) => keyOf(a) === picked)
  const selectedVersion = chosen && versionOf(chosen, tool)
  const allowedTools = chosen ? standaloneTools(chosen) : TOOLS
  const blocked = Boolean(picked && (!chosen || !allowedTools.includes(tool)))
  // An agent suggests a tool and model. They fill the fields, which you can still change.
  // Its model replaces the old one, so a model never outlives the agent or tool it belongs to.
  const pick = (key: string) => {
    setPicked(key)
    const a = agents.find((x) => keyOf(x) === key)
    if (a?.scope === 'built-in' && a.name === 'researcher') setInteractive(false)
    const preferred = a && toolOf(a)
    const available = a ? standaloneTools(a) : []
    const suggested = preferred && available.includes(preferred) ? preferred : available[0]
    if (suggested) setTool(suggested)
    setModel(a && suggested ? (versionOf(a, suggested)?.model ?? '') : '')
  }
  // Model names belong to one tool, such as sonnet to Claude Code, so a new tool starts from the agent's model for it, or the default.
  const switchTool = (t: Tool) => (setTool(t), setModel(chosen ? (versionOf(chosen, t)?.model ?? '') : ''))
  // A fix starts as the bug fixer, and a started agent is picked already, so their suggested tool and model apply once the agents have loaded.
  const loaded = all.length > 0
  useEffect(() => {
    if ((after || agent) && loaded) pick(picked)
  }, [loaded])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [interactive, setInteractive] = useState(false)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  const name = order?.project ?? after?.project ?? repos.find((r) => r.path === repo)?.name ?? 'the project'

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (blocked) return
    setBusy(true)
    setError('')
    try {
      onStarted(await (order ? post<Run>('/api/orders/run', { repo, branch: order.branch, sha: order.sha, tool, model }) : post<Run>('/api/runs', { repo, tool, model, effort, task, agent: chosen && whereOf(chosen), after: after?.id, interactive, baseRef })))
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="start-title" className="m-auto max-h-none w-[min(40rem,calc(100%-1.5rem))] max-w-none overflow-hidden rounded-xl border border-rule bg-sheet text-ink backdrop:bg-black/55">
      <form onSubmit={submit} className="grid max-h-[calc(100dvh-1.5rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
        <h2 id="start-title" className="border-b border-rule px-4 py-3 text-xl font-semibold sm:px-6 sm:py-4">{order ? 'Run this order' : after ? 'Fix these findings' : 'Start an agent'}</h2>
        <div className="grid min-w-0 gap-3 overflow-y-auto p-4 sm:px-6">
          {order ? (
            <p><span className="font-semibold">Project</span> {order.project}, from {order.author}</p>
          ) : after ? (
            <p><span className="font-semibold">Project</span> {after.project}</p>
          ) : (
            <label className="grid gap-1 font-semibold">
              Project
              <select value={repo} disabled={Boolean(baseRef)} onChange={(e) => (setRepo(e.target.value), setPicked(''))} className="workspace-input min-w-0 font-normal">
                {repos.map((r) => <option key={r.path} value={r.path}>{r.name}</option>)}
              </select>
            </label>
          )}
          {!order && (
            <label className="grid gap-1 font-semibold">
              Agent <span className="text-sm font-normal text-ink-2">The instructions, tools and model the run works with. Pick none to give it the task alone.</span>
              <select value={picked} onChange={(e) => pick(e.target.value)} className="workspace-input min-w-0 font-normal">
                <option value="">None</option>
                {agents.map((a) => {
                  const tools = standaloneTools(a)
                  return tools.length || keyOf(a) === picked ? <option key={keyOf(a)} value={keyOf(a)}>{fullName(a)}, {SCOPE[a.scope]} ({tools.join(', ') || 'unavailable for direct runs'})</option> : null
                })}
              </select>
              {picked && loaded && <span className="text-sm font-normal text-ink-2">{blocked ? selectedVersion?.launchHint ?? chosen?.claude?.launchHint ?? chosen?.codex?.launchHint ?? 'This agent is unavailable. Choose another agent or None.' : selectedVersion?.description}</span>}
            </label>
          )}
          <fieldset className="flex flex-wrap gap-4">
            <legend className="mb-1 font-semibold">Tool</legend>
            {TOOLS.map((t) => (
              <label key={t} className="flex items-center gap-1.5">
                <input type="radio" name="tool" value={t} checked={tool === t} disabled={Boolean(chosen && !allowedTools.includes(t))} onChange={() => switchTool(t)} /> {t}
              </label>
            ))}
          </fieldset>
          <label className="grid gap-1 font-semibold">
            Model <span className="text-sm font-normal text-ink-2">Leave empty for the tool's default, or write one such as sonnet, haiku or gpt-6.1-terra.</span>
            <input value={model} onChange={(e) => setModel(e.target.value)} className="workspace-input min-w-0 font-normal" />
          </label>
          {!order && <label className="grid gap-1 font-semibold">Effort
            <select value={effort} onChange={(e) => setEffort(e.target.value)} className="workspace-input min-w-0 font-normal">
              <option value="">Agent or tool default</option>
              {['low', 'medium', 'high', 'xhigh', 'max'].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>}
          {order ? (
            <div className="grid gap-1">
              <p className="font-semibold">The order, as its sender wrote it</p>
              <pre className="max-h-72 overflow-auto border border-rule p-2 font-mono text-code whitespace-pre-wrap">{order.text}</pre>
            </div>
          ) : (
            <label className="grid gap-1 font-semibold">
              Task {picked && <span className="text-sm font-normal text-ink-2">Optional with an agent. Left empty, the agent does what its instructions describe.</span>}
              <textarea required={!picked} value={task} onChange={(e) => setTask(e.target.value)} rows={5} className="workspace-input min-w-0 font-normal" />
            </label>
          )}
          {!order && (
            <label className="flex items-center gap-1.5 font-semibold">
              <input type="checkbox" checked={interactive} disabled={chosen?.scope === 'built-in' && chosen.name === 'researcher'} onChange={(e) => setInteractive(e.target.checked)} /> Interactive: you type to the agent in a terminal
            </label>
          )}
          <div className="workspace-rail rounded-lg p-3 text-sm [overflow-wrap:anywhere]">
            <p className="font-semibold">What happens</p>
            {order ? (
              <p>The agent works on the order's own branch, <span className={code}>{order.branch}</span>, in a new folder beside the project: <span className={code}>{name}.worktrees</span>. Your own checkout isn't touched.</p>
            ) : after ? (
              <p>The agent carries on in the earlier run's folder and branch, <span className={code}>{after.branch}</span>, with that run's changes still there. Review then shows both runs' changes together. Your own checkout isn't touched.</p>
            ) : (
              <p>A new branch, <span className={code}>omni/…</span>, starts from {name}'s current commit, in a new folder beside it: <span className={code}>{name}.worktrees</span>. Your own checkout isn't touched.</p>
            )}
            {order?.ask ? (
              <p className="mt-1">This is a question, so {tool} can only read: it works in {order.ask}'s own checkout{tool === 'Claude Code' ? ' with just its Read, Grep and Glob tools' : ', in its read-only sandbox, which can also read outside the project'}. Its answer becomes report.md on the order's branch.</p>
            ) : tool === 'Claude Code' ? (
              <p className="mt-1">Claude Code edits and commits there without asking. Other commands follow your Claude Code permission rules, and any they don't allow are refused. A push waits for your click here.</p>
            ) : (
              <p className="mt-1">Codex works in its workspace-write sandbox with the network off, so it can't push. The sandbox keeps .git read-only, so its changes stay uncommitted for you to review. Codex also marks the project as trusted in your Codex settings.</p>
            )}
            <p className="mt-1">It uses your own {tool} login and usage.</p>
          </div>
        </div>
        <div className="border-t border-rule px-4 py-3 sm:px-6">
          {error && <p role="alert" className="mb-2 text-sm font-semibold text-stop [overflow-wrap:anywhere]">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => ref.current?.close()} className={button}>Cancel</button>
            <button disabled={busy || !repo || blocked} className={primary}>{busy ? 'Starting' : 'Start'}</button>
          </div>
        </div>
      </form>
    </dialog>
  )
}

export function RunList({ selected, onSelect }: { selected?: string; onSelect: (id: string) => void }) {
  const { data: runs } = useJson<Run[]>('/api/runs', 3000)
  if (!runs?.length) return null
  const isActive = (r: Run) => r.status === 'running' || r.status === 'waiting'
  const active = runs.filter(isActive)
  const history = runs.filter((r) => !isActive(r))
  const list = (items: Run[]) => byProject(items).map(([project, group]) => (
    <div key={project} className="mt-3">
      <h3 className="mb-1 break-words font-semibold">{project}</h3>
      <ul className="grid gap-x-8 sm:grid-cols-2 xl:grid-cols-3">
        {group.map((r) => (
          <li key={r.id} className="border-t border-rule">
            <button onClick={() => onSelect(r.id)} aria-current={r.id === selected} className={`flex w-full items-baseline gap-2 py-3 text-left ${r.id === selected ? 'bg-panel' : ''}`}>
              <Lamp state={lampOf(r)} />
              <span className="min-w-0">
                <b className="block truncate font-semibold">{r.task}</b>
                <span className="block break-words text-ink-2"><span aria-hidden="true">🤖 </span><span className="font-semibold text-ink">{agentName(r)}</span>{agentName(r) !== r.tool && ` · ${r.tool}`}{r.trial ? ' · Read-only trial' : <>, on <span className={code}>{r.branch}</span></>}</span>
                <span className="block text-ink-2">{STATUS[r.status]}, started {ago(r.started)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  ))
  return (
    <section className="px-5 pb-4 sm:px-7" aria-label="Started from here">
      <h2 className="text-lg font-semibold">Started from here</h2>
      {list(active)}
      {history.length > 0 && (
        <details className="overview-surface mt-2 px-3" open={history.some((r) => r.id === selected)}>
          <summary className="cursor-pointer rounded-lg py-2 text-sm font-semibold">Run history <span className="ml-1 font-normal text-ink-2">{history.length}</span></summary>
          {list(history)}
        </details>
      )}
    </section>
  )
}

const LINE_STYLE: Record<Line['kind'], string> = { say: 'whitespace-pre-wrap', tool: `${code} text-ink-2 break-all`, error: 'font-semibold text-stop break-words', note: 'text-ink-2' }

function RunRating({ run }: { run: Run }) {
  const { data: ratings, error: loadError } = useJson<Record<string, Rating>>('/api/ratings')
  const [saved, setSaved] = useState<Rating>()
  const [pendingStars, setPendingStars] = useState<number>()
  const [error, setError] = useState('')
  const pending = useRef(Promise.resolve())
  const rating = saved ?? ratings?.[run.id]
  const used = rating ?? run.used ?? { model: run.model, effort: run.effort ?? '' }
  const stars = pendingStars ?? rating?.stars ?? 0

  function rate(stars: number) {
    setPendingStars(stars)
    const write = pending.current.then(() => post<Rating>('/api/runs/rate', { id: run.id, stars })).then(
      (rating) => { setSaved(rating); setError('') },
      (e) => setError(e.message),
    )
    pending.current = write
    void write.then(() => { if (pending.current === write) setPendingStars(undefined) })
  }

  return (
    <fieldset className="mt-3 border border-rule px-2 pb-2">
      <legend className="px-1 font-semibold">How good was the result?</legend>
      <div className="flex">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="cursor-pointer">
            <input type="radio" name={`rating-${run.id}`} aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`} className="peer sr-only" checked={stars === n} onChange={() => rate(n)} />
            <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-sm text-2xl peer-focus-visible:outline">{n <= stars ? '★' : '☆'}</span>
          </label>
        ))}
      </div>
      <div className="text-sm text-ink-2" role="status">
        {rating && <p>Rated {rating.stars} on {new Date(rating.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p>}
        <p>{used.model ? `Ran ${modelName(used)}` : 'model not recorded'}</p>
      </div>
      {(error || (!saved && loadError)) && <p role="alert" className="mt-2 text-sm font-semibold text-stop">{error || loadError}</p>}
    </fieldset>
  )
}

// The panel's left edge. Dragging or Left and Right change the width, and a double-click resets it.
function PanelHandle({ width, onWidth, panel, at }: { width: number; onWidth: (w: number) => void; panel: React.RefObject<HTMLElement | null>; at: 'lg' | 'xl' }) {
  const drag = (e: PointerEvent) => e.buttons === 1 && panel.current && onWidth(panel.current.getBoundingClientRect().right - e.clientX)
  const key = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0
    if (step) (e.preventDefault(), onWidth(width + step))
  }
  return (
    <div
      role="separator" aria-orientation="vertical" aria-label="Resize the run panel" aria-valuenow={width} aria-valuemin={PANEL_MIN} aria-valuemax={panelMax(window.innerWidth)} tabIndex={0}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={drag} onKeyDown={key} onDoubleClick={() => onWidth(PANEL_DEFAULT)}
      className={`absolute inset-y-0 left-0 z-10 hidden w-2 cursor-col-resize touch-none hover:bg-rule focus-visible:bg-rule ${at === 'lg' ? 'lg:block' : 'xl:block'}`}
    />
  )
}

export function useRunStream(id: string) {
  const [run, setRun] = useState<Run>()
  const [lines, setLines] = useState<Line[]>([])
  const [gone, setGone] = useState(false)

  useEffect(() => {
    if (!id) return
    setGone(false)
    const source = new EventSource(`/api/runs/events?id=${encodeURIComponent(id)}`)
    // The server sends every line again after a reconnect.
    source.onopen = () => setLines([])
    source.onmessage = (e) => {
      const message = JSON.parse(e.data)
      if (message.line) setLines((l) => [...l, message.line])
      if (message.run) setRun(message.run)
    }
    source.onerror = () => source.readyState === EventSource.CLOSED && setGone(true)
    return () => source.close()
  }, [id])
  return { run: run?.id === id ? run : undefined, lines, gone }
}

// The drafted profile is already in the checkout, so approving it shares that file, as Projects does.
function ProfileShare({ repo }: { repo: string }) {
  const [version, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { data } = useJson<Awaited<ReturnType<typeof project>>>(`/api/project?path=${encodeURIComponent(repo)}&v=${version}`, 5000)
  const share = () => {
    setBusy(true)
    setError('')
    post('/api/project/share', { repo }).catch((e) => setError(e.message)).finally(() => (setBusy(false), refresh((v) => v + 1)))
  }
  return <>
    {data?.share && <Reminder list={{ file: '.omni/project.md', share: data.share }} busy={busy} onShare={share} />}
    {error && <p role="alert" className="mt-2 text-sm font-semibold text-stop">{error}</p>}
  </>
}

export function RunPanel({ id, onClose, onSent, onOpen, width, onWidth, at = 'lg' }: { id: string; onClose: () => void; onSent?: () => void; onOpen?: (id: string) => void; width?: number; onWidth?: (w: number) => void; at?: 'lg' | 'xl' }) {
  const observe = useContext(OpenObservability)
  const panel = useRef<HTMLElement>(null)
  const { run, lines, gone } = useRunStream(id)
  const [fixing, setFixing] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState('')
  const [reading, setReading] = useState(false)
  const [pushing, setPushing] = useState(false)
  const [pushed, setPushed] = useState('')
  const [version, setVersion] = useState(0)
  const end = useRef<HTMLLIElement>(null)
  const over = run && ['finished', 'failed', 'stopped'].includes(run.status)
  useEffect(() => {
    if (over === false && !run?.interactive) end.current?.scrollIntoView({ block: 'nearest' })
  }, [lines.length, over, run?.interactive])
  // Opening an ended run marks it seen, so its review card stops showing as new.
  useEffect(() => {
    if (over && run?.seen === '') post('/api/runs/seen', { id }).catch(() => {})
  }, [over])
  const { data: review } = useJson<Review>(over && !run.trial ? `/api/runs/review?id=${encodeURIComponent(id)}&v=${version}` : null)
  const { data: usage, error: usageError } = useJson<PlanUsage | null>(over && !run.trial ? `/api/runs/usage?id=${encodeURIComponent(id)}` : null)
  const act = (path: string, body: object) => post(path, { id, ...body }).catch((e) => setError(e.message))
  const approve = () => {
    setPushing(true)
    post<{ note: string }>('/api/runs/push', { id }).then((r) => setPushed(r.note), (e) => setPushed(e.message)).finally(() => (setPushing(false), setVersion((v) => v + 1)))
  }
  const send = (r: Run) => post('/api/orders/send', { repo: r.repo, branch: r.branch }).then(() => (setSent('Sent.'), onSent?.()), (e) => setSent(e.message))

  if (gone) return <aside className="border-t border-rule p-5 lg:border-t-0 lg:border-l">This run is no longer listed. Its branch is still there.</aside>
  if (!run) return <aside className="border-t border-rule p-5 text-ink-2 lg:border-t-0 lg:border-l">Connecting to the run</aside>
  const remove = () => confirmRunRemoval(run.worktree, () => post('/api/runs/remove', { id }).then(onClose, (e) => setError(e.message)))
  return (
    <div className="relative min-h-0 min-w-0">
    {width && onWidth && <PanelHandle width={width} onWidth={onWidth} panel={panel} at={at} />}
    <aside ref={panel} className="h-full min-h-0 min-w-0 border-t border-rule bg-sheet p-5 lg:overflow-y-auto lg:border-t-0 lg:border-l" aria-label="Run">
      <div className="flex items-start gap-2">
        <h2 className="line-clamp-3 text-xl leading-tight font-semibold">{run.task}</h2>
        <button onClick={onClose} className={`${button} ml-auto`} aria-label="Close the run">Close</button>
      </div>
      <p className="mt-2 flex items-center gap-2 font-semibold"><Lamp state={lampOf(run)} /> {STATUS[run.status]}</p>
      <dl className="mt-2 text-sm text-ink-2">
        <dd>{run.tool}{run.model && `, ${run.model}`}, in {run.project}{(run.agent ?? run.template) && `, as ${run.agent ?? run.template}`}</dd>
        {run.trial ? <dd>Read-only trial{run.trialTokens != null && ` · ${run.trialTokens.toLocaleString()} tokens`}</dd> : <dd>Branch <span className={code}>{run.branch}</span></dd>}
        {(run.result || run.investigation) && <dd><button className="underline" onClick={() => observe(run.repo, run.result || run.base)}>Runtime changes · {(run.result || run.base).slice(0, 12)}</button></dd>}
        <dd className="break-all">Folder {run.trial ? run.repo : run.worktree}</dd>
        <dd>Started {clock(run.started)}{run.ended && `, ended ${clock(run.ended)}`}</dd>
      </dl>
      {over && !run.trial && (
        <>
          <section aria-label="Observed plan usage" className="overview-surface mt-3 p-3">
            <h3 className="font-semibold">Observed plan usage</h3>
            <dl className="mt-1 grid grid-cols-2 gap-3 text-sm">
              {([['5-hour window', usage?.fiveHour], ['Weekly window', usage?.week]] as const).map(([label, percent]) => (
                <div key={label}>
                  <dt className="text-ink-2">{label}</dt>
                  <dd className={percent === undefined ? 'font-semibold' : 'text-xl leading-tight font-semibold tabular-nums'}>{percent === undefined ? (usage === undefined && !usageError ? 'Loading…' : 'Unavailable') : `${percent}%`}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-xs text-ink-2">{usage
              ? run.tool === 'Codex' ? 'Between readings in this run’s log. May include other activity.' : 'From account readings available for this run. May include other activity.'
              : usageError || 'Two readings from the same reset window are required.'}</p>
          </section>
          <RunRating run={run} />
          <button onClick={() => setReading(true)} className={`${primary} mt-3`}>Read report</button>
          {reading && <RunReportReader id={id} title={run.task} onClose={() => setReading(false)} />}
        </>
      )}

      {run.status === 'waiting' && (
        <div className="mt-3 border-2 border-wait p-3">
          <p className="font-semibold">The agent wants to run:</p>
          <p className={`${code} mt-1 break-all`}>{run.ask}</p>
          <div className="mt-2 flex gap-2">
            <button onClick={() => act('/api/runs/answer', { allow: true })} className={primary}>Allow push</button>
            <button onClick={() => act('/api/runs/answer', { allow: false })} className={button}>Refuse</button>
          </div>
        </div>
      )}
      {(run.status === 'running' || run.status === 'waiting') && (
        <button onClick={() => act('/api/runs/stop', {})} className={`${button} mt-3`}>Stop the agent</button>
      )}
      {error && <p role="alert" className="mt-2 font-semibold text-stop">{error}</p>}

      {run.interactive && <RunTerminal run={run} />}
      <details className="mt-4" open={!over || run.trial}>
        <summary className="cursor-pointer rounded-sm font-semibold">Run log <span className="font-normal text-ink-2">{lines.length || ''}</span></summary>
        <ol className="mt-1 space-y-1 text-sm" aria-live={over ? 'off' : 'polite'}>
          {lines.map((l, i) => <li key={i} className={LINE_STYLE[l.kind]}>{l.text}</li>)}
          <li ref={end} />
        </ol>
      </details>

      {review && (
        <>
          <h3 className="mt-4 font-semibold">Review</h3>
          <p className="text-sm text-ink-2">{review.commits.length === 1 ? '1 commit on the branch' : `${review.commits.length || 'No'} commits on the branch`}{review.uncommitted.length > 0 && `, ${review.uncommitted.length} files not committed`}. {run.draftProfile ? 'Review the result and keep any suggestions you want before removing this draft.' : run.order ? 'Send back pushes this branch to origin.' : review.docs.length ? 'Only docs changed.' : "Merge or push it yourself once you're happy."}</p>
          {run.draftProfile && run.status === 'finished' && <DraftTasks key={id} repo={run.repo} runId={id} />}
          {run.draftProfile && !run.agent && run.status === 'finished' && <ProfileShare repo={run.repo} />}
          {review.docs.length > 0 && (
            <div className="mt-3 border-2 border-wait p-3">
              <p className="font-semibold">Approve these docs changes?</p>
              <ul className={`${code} mt-1 break-all`}>{review.docs.map((f) => <li key={f}>{f}</li>)}</ul>
              <p className="mt-1 text-sm text-ink-2">Read them under Commits and changes. Approving commits what's left and pushes {run.branch}. It doesn't merge the branch.</p>
              <button onClick={approve} disabled={pushing} className={`${primary} mt-2`}>Commit and push</button>
            </div>
          )}
          {pushed && <p role="status" className="mt-2 text-sm">{pushed}</p>}
          {review.merge && (
            <p className={`mt-1 text-sm ${review.merge.conflicts.length ? 'font-semibold' : ''}`}>
              {review.merge.conflicts.length ? `Conflicts with ${review.merge.into} in: ${review.merge.conflicts.join(', ')}. Merge it yourself and decide each one.` : `Merges cleanly into ${review.merge.into}.`}
            </p>
          )}
          <div className="mt-2 flex gap-2">
            {!run.order && review.findings &&<button onClick={() => setFixing(true)} className={primary}>Fix these findings</button>}
            {run.draftRevision ? <button className={button} onClick={() => {
              if (window.confirm(`Delete reviewed draft ${run.branch}, its folder and run record?\n\nAny suggestions you haven't added will be discarded. The copied profile and tasks added to main will stay.`)) {
                post('/api/runs/remove', { id, reviewedDraft: run.draftRevision }).then(onClose, (e) => setError(e.message))
              }
            }}>Delete reviewed draft</button> : <button onClick={remove} className={button}>Remove folder</button>}
          </div>
          {fixing && <StartDialog repos={[]} after={run} onClose={() => setFixing(false)} onStarted={(r) => (setFixing(false), onOpen?.(r.id))} />}
          {run.order && (
            <div className="mt-2 flex items-center gap-2">
              <button onClick={() => send(run)} disabled={sent === 'Sent.'} className={primary}>Send back</button>
              {sent && <span role="status" className={sent === 'Sent.' ? '' : 'font-semibold text-stop'}>{sent}</span>}
            </div>
          )}
          {(review.commits.length > 0 || review.uncommitted.length > 0 || review.diff) && (
            <details className="mt-2" open={review.docs.length > 0 || undefined}>
              <summary className="cursor-pointer rounded-sm font-semibold">Commits and changes</summary>
              <ul className={`${code} mt-1 break-words`}>{review.commits.map((c) => <li key={c}>{c}</li>)}</ul>
              {review.uncommitted.length > 0 && <ul className={`${code} mt-1 break-words text-ink-2`}>{review.uncommitted.map((c) => <li key={c}>{c}</li>)}</ul>}
              {review.diff && <pre className={`${code} mt-2 max-h-96 overflow-auto border border-rule p-2 text-xs whitespace-pre`}>{review.diff}</pre>}
            </details>
          )}
        </>
      )}
    </aside>
    </div>
  )
}
