import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Commit, Compared, Worktree } from '../server/git.ts'
import type { MapActivity } from '../server/used.ts'
import type { Overlap } from '../server/overlaps.ts'
import type { Session } from '../server/sessions.ts'
import type { Setup } from '../server/setup.ts'
import { standing } from './lanes.ts'
import { AgentInfo, Names, SessionList, agentRows, usedHere } from './parts.tsx'
import { HALO, LAMP_LABEL, Lamp, ago, modelName, sessionName, useJson } from './ui.tsx'

type Repo = { name: string; path: string; branch: string; changed: number; sessions: Session[]; worktrees: Worktree[]; instructions: string[]; compared?: Compared; commits: Commit[]; activity?: MapActivity[] }
type MapData = {
  stack: { languages: { name: string; files: number }[]; manifests: { file: string; dependencies: string[] }[] }
  remotes: { name: string; url: string; only: string[]; tips?: Record<string, string> }[]
}
// note is shown on hover and read out with the name, such as how a worktree's branch stands against main.
type Leaf = { id: string; label: string; sub: string; live?: MapActivity['state']; note?: string }

const HUB = { x: 515, y: 330 }
const TOOL_X = 330
const LEAF_X = 104
const runCount = (n: number) => n === 1 ? '1 run' : `${n} runs`
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

function Node({ id, x, y, r, label, sub, live, dim, selected, onSelect, labelAt = 'below', accent = 'var(--color-ink)', name }: { id: string; x: number; y: number; r: number; label: string; sub?: string; live?: MapActivity['state']; dim?: boolean; selected: string; onSelect: (id: string) => void; labelAt?: 'below' | 'right'; accent?: string; name?: string }) {
  const key = (e: KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect(id))
  const tx = labelAt === 'right' ? x + r + 8 : x
  const ty = labelAt === 'right' ? y + 4 : y + r + 18
  const active = selected === id
  return (
    <g role="button" data-node={id} data-label={name ?? label} tabIndex={0} aria-label={name ?? `${label}${sub ? `, ${sub}` : ''}`} aria-pressed={active} onClick={() => onSelect(id)} onKeyDown={key} className="map-node" opacity={dim ? 0.7 : 1}>
      <circle cx={x} cy={y} r={r + 6} fill="transparent" stroke={accent} className="map-node-ring" />
      <circle cx={x} cy={y} r={r} fill={active ? accent : 'var(--color-sheet)'} stroke={accent} strokeWidth="2" strokeDasharray={dim ? '4 3' : undefined} />
      {live && <circle cx={x} cy={y} r={r > 10 ? 5 : 3} fill={live === 'wait' ? 'var(--color-wait)' : 'var(--color-run)'} stroke="var(--color-sheet)" strokeWidth="1.5" />}
      <text x={tx} y={ty} textAnchor={labelAt === 'right' ? 'start' : 'middle'} fontSize="14" fontWeight="700" fill="var(--color-ink)" {...HALO}>{label}</text>
      {sub && <text x={tx} y={ty + 16} textAnchor={labelAt === 'right' ? 'start' : 'middle'} fontSize="12" fill="var(--color-ink-2)" {...HALO}>{sub}</text>}
    </g>
  )
}

function Branch({ id, y, label, sub, color, leaves, live, dim, selected, onSelect }: { id: string; y: number; label: string; sub: string; color: string; leaves: Leaf[]; live?: MapActivity['state']; dim?: boolean; selected: string; onSelect: (id: string) => void }) {
  const selectedLeaf = leaves.find((leaf) => leaf.id === selected)
  const shown = selectedLeaf && leaves.indexOf(selectedLeaf) >= 4 ? [...leaves.slice(0, 3), selectedLeaf] : leaves.slice(0, 4)
  const spread = (i: number) => y + (i - (shown.length - 1) / 2) * 36
  return (
    <g>
      <path d={`M${TOOL_X} ${y}H390C450 ${y} 445 ${HUB.y} ${HUB.x} ${HUB.y}`} fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" opacity={dim ? 0.4 : 0.78} strokeDasharray={dim ? '6 8' : undefined} />
      {shown.map((leaf, i) => (
        <g key={leaf.id}>
          <path d={`M${TOOL_X} ${y}H264C229 ${y} 230 ${spread(i)} 196 ${spread(i)}H${LEAF_X}`} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" opacity="0.62" />
          <Node id={leaf.id} x={LEAF_X} y={spread(i)} r={8} label={cut(leaf.label, 16)} sub={cut(leaf.sub, 18)} name={[leaf.label, leaf.sub, leaf.note].filter(Boolean).join(', ')} accent={color} live={leaf.live} selected={selected} onSelect={onSelect} labelAt="right" />
        </g>
      ))}
      {leaves.length > 4 && <text x={LEAF_X - 60} y={spread(3) + 34} fontSize="12" fill="var(--color-ink-2)">and {leaves.length - 4} more</text>}
      <Node id={id} x={TOOL_X} y={y} r={17} label={label} sub={sub} accent={color} live={live} dim={dim} selected={selected} onSelect={onSelect} />
    </g>
  )
}

function counted(sessions: Session[]) {
  const by = new Map<string, number>()
  for (const s of sessions) if (modelName(s)) by.set(modelName(s), (by.get(modelName(s)) ?? 0) + 1)
  return [...by].sort((a, b) => b[1] - a[1])
}

// Files changed in two places at once. Shown here only: file names stay out of desktop notifications, which can show on the lock screen.
function SameFiles({ overlaps, sessions, tree }: { overlaps?: Overlap[]; sessions: Session[]; tree?: string }) {
  const shown = (overlaps ?? []).filter((o) => !tree || o.places.some((p) => p.path === tree))
  if (!shown.length) return null
  const chat = (id: string) => {
    const s = sessions.find((x) => x.id === id)
    return s ? `${sessionName(s)} (${s.tool})` : `Chat ${id.slice(0, 8)}`
  }
  return (
    <section aria-label="Files changed in more than one place" className="mt-3 rounded-lg border-2 border-wait p-3">
      <h3 className="font-semibold">Changed in more than one place</h3>
      <p className="text-sm text-ink-2">These can conflict when the work meets. A chat is named when its log shows it editing the file there.</p>
      <ul className="mt-2 space-y-2 text-sm">{shown.map((o) => (
        <li key={o.file}>
          <span className="font-mono text-code [overflow-wrap:anywhere]">{o.file}</span>
          <ul className="text-ink-2">{o.places.map((p) => <li key={p.path} className="[overflow-wrap:anywhere]">{p.branch || 'detached'}{p.chats.length > 0 && `: ${p.chats.map(chat).join(', ')}`}</li>)}</ul>
        </li>
      ))}</ul>
    </section>
  )
}

function CommitLine({ repo, head }: { repo: Repo; head: string }) {
  const commit = repo.commits?.find((c) => c.sha === head)
  return (
    <p className="text-sm">
      <code className="font-mono font-semibold">{head.slice(0, 8)}</code>
      {commit && <> {cut(commit.subject, 92)} <span className="text-ink-2">· {commit.agent || commit.author}, {ago(commit.date)}</span></>}
    </p>
  )
}

function Checkout({ repo, tree }: { repo: Repo; tree: Worktree }) {
  const comparison = standing(repo.compared, tree.branch)
  return (
    <div className="grid gap-0.5">
      <p className="font-semibold">{tree.branch || 'Detached HEAD'}</p>
      {tree.head ? <CommitLine repo={repo} head={tree.head} /> : <p className="text-ink-2">{tree.head === '' ? 'No commits yet' : 'Commit unavailable'}</p>}
      {comparison && <p className="text-sm text-ink-2">{comparison}</p>}
      <p className="font-mono text-xs text-ink-2">{tree.path}</p>
    </div>
  )
}

type Rows = ReturnType<typeof agentRows>

function activityAt(id: string, repo: Repo) {
  const items = repo.activity ?? []
  if (id.startsWith('wt:')) return items.filter((a) => `wt:${a.path}` === id)
  if (id.startsWith('tool:')) return items.filter((a) => `tool:${a.tool}` === id)
  if (id.startsWith('agent:')) return items.filter((a) => `agent:${a.tool}:${a.agent}` === id)
  return items
}

function Activity({ id, repo, compact }: { id: string; repo: Repo; compact?: boolean }) {
  const items = activityAt(id, repo)
  const tree = id === 'repo' ? repo.worktrees[0] : repo.worktrees.find((w) => `wt:${w.path}` === id)
  const visible = compact ? items.slice(0, 2) : items
  return (
    <div className="grid gap-2 text-sm [overflow-wrap:anywhere]">
      {tree && <Checkout repo={repo} tree={tree} />}
      {id === 'repo' && <p className="text-ink-2">{repo.changed ? `${repo.changed} uncommitted ${repo.changed === 1 ? 'file' : 'files'}` : 'Clean checkout'}</p>}
      {visible.map((a) => {
        const checkout = repo.worktrees.find((w) => w.path === a.path)
        return (
          <div key={a.key} className="grid gap-1 border-t border-rule pt-2">
            <div className="flex flex-wrap items-center gap-x-2">
              <Lamp state={a.state} />
              <b>{a.agent || a.tool}</b>
              <span className="text-ink-2">{LAMP_LABEL[a.state]}</span>
            </div>
            <p className="text-ink-2">{[a.agent && a.tool, modelName(a), ago(a.at)].filter(Boolean).join(' · ')}</p>
            {a.title && <p>{cut(a.title, compact ? 72 : 150)}</p>}
            {checkout && checkout === tree && id === 'repo' && <p className="font-mono text-xs">{checkout.branch || 'Detached HEAD'} · {checkout.head?.slice(0, 8)}</p>}
            {checkout && checkout !== tree && <Checkout repo={repo} tree={checkout} />}
            {!checkout && <p className="text-ink-2">Checkout no longer listed</p>}
          </div>
        )
      })}
      {items.length > visible.length && <p>+{items.length - visible.length} more in details</p>}
      {!items.length && repo.activity && <p className="text-ink-2">No active agents</p>}
    </div>
  )
}

type PreviewTarget = { id: string; node: SVGGElement }

function Preview({ target, repo, rows, map }: { target: PreviewTarget; repo: Repo; rows: Rows; map?: MapData }) {
  const card = useRef<HTMLDivElement>(null)
  const { node, id } = target
  useLayoutEffect(() => {
    const box = card.current!
    const place = () => {
      const rect = node.getBoundingClientRect()
      const left = rect.right + 12 + box.offsetWidth <= innerWidth ? rect.right + 12 : rect.left - 12 - box.offsetWidth
      box.style.left = `${Math.max(8, left)}px`
      box.style.top = `${Math.max(8, Math.min(rect.top, innerHeight - box.offsetHeight - 8))}px`
    }
    place()
    node.setAttribute('aria-describedby', box.id)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      node.removeAttribute('aria-describedby')
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [node, repo, map, rows])

  const row = rows.find((r) => `agent:${r.key}` === id)
  const remote = map?.remotes.find((r) => id === `remote:${r.name}` || id.startsWith(`remote:${r.name}/`))
  const branch = remote && id.slice(`remote:${remote.name}/`.length)
  const head = branch && remote?.tips?.[branch]
  const title = id === 'repo' ? repo.name : id.startsWith('wt:') ? 'Worktree' : row?.name ?? node.dataset.label
  return (
    <div ref={card} role="tooltip" id="map-preview" className="pointer-events-none fixed z-50 grid max-h-[calc(100dvh-1rem)] w-88 max-w-[calc(100vw-1rem)] gap-2 overflow-hidden rounded-xl border border-rule bg-sheet p-4 text-sm shadow-xl [overflow-wrap:anywhere]">
      <p className="text-base font-semibold">{title}</p>
      {remote ? (
        <>
          <p className="text-ink-2">{remote.url}</p>
          {head && <CommitLine repo={repo} head={head} />}
          <p>{branch ? `Remote branch on ${remote.name} at last fetch` : `${remote.only.length} remote-only ${remote.only.length === 1 ? 'branch' : 'branches'} at last fetch`}</p>
        </>
      ) : id === 'local' || id === 'other' ? <p>{id === 'local' ? 'Local models are not connected.' : 'Activity on other machines is unavailable.'}</p> : (
        <>
          {row && <p className="text-ink-2">{row.tool} · {row.def?.from ?? 'No local definition'}{row.runs.length > 0 && ` · ${runCount(row.runs.length)}`}</p>}
          {id === 'worktrees' && <p>{repo.worktrees.length} checkouts including the primary checkout</p>}
          <Activity id={id} repo={repo} compact />
        </>
      )}
    </div>
  )
}

function Panel({ id, repo, rows, setup, map, overlaps, onSelect }: { id: string; repo: Repo; rows: Rows; setup?: Setup; map?: MapData; overlaps?: Overlap[]; onSelect: (id: string) => void }) {
  const top = repo.sessions.filter((s) => !s.parent)
  const activity = <Activity id={id} repo={repo} />

  if (id.startsWith('tool:')) {
    const tool = id.slice(5)
    const mine = top.filter((s) => s.tool === tool)
    const scope = tool === 'Codex' ? setup?.codex : setup?.claude
    return (
      <>
        <h2 className="text-xl font-semibold">{tool}</h2>
        {activity}
        <p className="text-ink-2">{mine.length === 1 ? '1 chat' : `${mine.length} chats`} in this project on this PC{mine[0] && `, last ${ago(mine[0].last)}`}.</p>
        <h3 className="mt-3 font-semibold">Models used here</h3>
        {counted(mine).length === 0 && <p className="text-ink-2">None recorded yet.</p>}
        <ul className="text-ink-2">{counted(mine).map(([m, n]) => <li key={m}>{m}, {n === 1 ? '1 chat' : `${n} chats`}</li>)}</ul>
        <h3 className="mt-3 font-semibold">Agents</h3>
        <ul>{rows.filter((r) => r.tool === tool).map((r) => <li key={r.key}><button onClick={() => onSelect(`agent:${r.key}`)} className="underline">{r.name}</button> <span className="text-ink-2">{runCount(r.runs.length)}</span></li>)}</ul>
        {setup && scope && (
          <>
            <h3 className="mt-3 font-semibold">What it can touch</h3>
            <div className="space-y-1 text-sm">
              {tool === 'Codex' ? (
                <dl className="text-ink-2">
                  <dd>Sandbox: {setup.codex.sandbox || 'its default'}, approvals: {setup.codex.approval || 'not set'}{setup.codex.network && `, network ${setup.codex.network === 'true' ? 'on' : 'off'}`}</dd>
                  <dd>This project: {setup.codex.trust || 'not trusted yet'}</dd>
                </dl>
              ) : (
                <p className="text-ink-2">{setup.claude.rules.length ? `Permission rules from ${setup.claude.rules.map((r) => r.from).join(', ')}.` : 'No permission rules, so it asks before each edit or command.'} The Tracks view lists them in full.</p>
              )}
              <Names items={scope.mcp} label="MCP servers" />
              <Names items={scope.skills} label="skills" />
              <Names items={scope.plugins.map((name) => ({ name, from: 'enabled' }))} label="plugins" />
            </div>
          </>
        )}
        <h3 className="mt-3 font-semibold">Recent chats</h3>
        <SessionList runs={mine} />
      </>
    )
  }
  if (id.startsWith('agent:')) {
    const row = rows.find((r) => `agent:${r.key}` === id)
    if (!row) return <p className="text-ink-2">That agent isn't here any more.</p>
    return (
      <>
        <h2 className="text-xl font-semibold">{row.name}</h2>
        {activity}
        <p className="text-ink-2">{row.def ? `${row.def.tool} agent, from ${row.def.from}` : `${row.tool}, no local definition file`}</p>
        <div className="mt-2 text-sm"><AgentInfo def={row.def} runs={row.runs} /></div>
      </>
    )
  }
  if (id === 'local') {
    return (
      <>
        <h2 className="text-xl font-semibold">Local models</h2>
        <p className="mt-1 text-ink-2">Not connected yet. Step 10 adds a local model through OpenCode and Ollama as a third tool, for coding first. Asset generation can follow the same way.</p>
      </>
    )
  }
  if (id === 'worktrees' || id.startsWith('wt:')) {
    const selected = repo.worktrees.find((w) => `wt:${w.path}` === id)
    return (
      <>
        <h2 className="break-words text-xl font-semibold">{selected ? 'Worktree' : 'Worktrees'}</h2>
        {id.startsWith('wt:') && !selected ? <p className="text-sm text-ink-2">This worktree is no longer listed.</p> : activity}
        <SameFiles overlaps={overlaps} sessions={repo.sessions} tree={selected?.path} />
        <ul className="mt-3 max-h-36 overflow-y-auto text-sm lg:max-h-none">{repo.worktrees.map((w) => (
          <li key={w.path} className="border-t border-rule py-2 [overflow-wrap:anywhere]">
            <button onClick={() => onSelect(`wt:${w.path}`)} aria-current={w === selected} className="max-w-full text-left font-semibold underline underline-offset-2">{w.branch || 'detached'}</button>
            {w !== selected && <span className="block text-ink-2">{w.path}</span>}
          </li>
        ))}</ul>
      </>
    )
  }
  if (id.startsWith('remote:')) {
    const remote = map?.remotes.find((r) => `remote:${r.name}` === id || id.startsWith(`remote:${r.name}/`))
    if (!remote) return null
    const branch = id.slice(`remote:${remote.name}/`.length)
    const head = remote.tips?.[branch]
    return (
      <>
        <h2 className="text-xl font-semibold">{branch ? `${remote.name}/${branch}` : remote.name}</h2>
        {head && <CommitLine repo={repo} head={head} />}
        <p className="break-all text-ink-2">{remote.url}</p>
        <p className="mt-2 text-ink-2">Cloud agents and other machines reach this project through here. Their logs stay where they ran, so what shows here is what they pushed.</p>
        <h3 className="mt-3 font-semibold">Branches only on {remote.name}</h3>
        {remote.only.length === 0 ? <p className="text-ink-2">None, as of the last fetch.</p> : <ul className="font-mono text-code">{remote.only.map((b) => <li key={b}>{b}</li>)}</ul>}
      </>
    )
  }
  if (id === 'other') {
    return (
      <>
        <h2 className="text-xl font-semibold">Other machines</h2>
        <p className="mt-1 text-ink-2">Not visible yet. At step 14 each machine pushes a small status ref, and it appears here with its agents, with no server in between.</p>
      </>
    )
  }
  return (
    <>
      <h2 className="text-xl font-semibold">{repo.name}</h2>
      {activity}
      <SameFiles overlaps={overlaps} sessions={repo.sessions} />
      <h3 className="mt-3 font-semibold">Built with</h3>
      {!map && <p className="text-ink-2">Reading the project</p>}
      {map && map.stack.languages.length === 0 && <p className="text-ink-2">No source files recognised.</p>}
      {map && <p className="text-ink-2">{map.stack.languages.map((l) => `${l.name} (${l.files})`).join(', ')}</p>}
      {map?.stack.manifests.map((m) => (
        <details key={m.file} className="mt-1 text-sm">
          <summary className="cursor-pointer"><span className="font-mono text-code">{m.file}</span>{m.dependencies.length > 0 && `, ${m.dependencies.length} dependencies`}</summary>
          <p className="break-words text-ink-2">{m.dependencies.join(', ') || 'Dependencies in this file are not read yet.'}</p>
        </details>
      ))}
      <h3 className="mt-3 font-semibold">What agents read here</h3>
      {repo.instructions.length === 0 ? <p className="text-ink-2">No instruction files.</p> : <ul className="text-ink-2">{repo.instructions.map((f) => <li key={f} className="break-all">{f}</li>)}</ul>}
    </>
  )
}

export function MapView({ path, initialWorktree }: { path: string; initialWorktree?: string }) {
  const q = encodeURIComponent(path)
  const { data: repo, error } = useJson<Repo>(`/api/repo?path=${q}&map=1`, 5000)
  const { data: setup } = useJson<Setup>(`/api/setup?path=${q}`)
  const { data: map } = useJson<MapData>(`/api/map?path=${q}`)
  const { data: overlaps } = useJson<Overlap[]>(`/api/overlaps?path=${q}`, 30000)
  const [selected, setSelected] = useState(initialWorktree ? `wt:${initialWorktree}` : 'repo')
  const [preview, setPreview] = useState<PreviewTarget>()
  const show = (target: EventTarget) => {
    const node = target instanceof Element && target.closest<SVGGElement>('[data-node]')
    setPreview(node && node.dataset.node ? { node, id: node.dataset.node } : undefined)
  }
  useEffect(() => {
    if (!preview) return
    const dismiss = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setPreview(undefined)
    }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [preview])
  const details = useRef<HTMLElement>(null)
  const loaded = Boolean(repo)
  useEffect(() => {
    if (loaded && initialWorktree) details.current?.focus()
  }, [loaded, initialWorktree])
  if (error) return <p className="p-5">{error}</p>
  if (!repo) return <p className="p-5 text-ink-2">Reading {path}</p>

  const top = repo.sessions.filter((s) => !s.parent)
  const rows = agentRows(setup?.agents ?? [], repo.sessions, repo.activity)
  const live = (id: string) => activityAt(id, repo)[0]?.state
  // Agents from user-level plugins are offered in every project, so only ones defined here or with runs here go on the map.
  const activeFirst = (a: Leaf, b: Leaf) => Number(!!b.live) - Number(!!a.live)
  const leavesOf = (tool: string): Leaf[] => usedHere(rows).filter((r) => r.tool === tool).map((r) => {
    const id = `agent:${r.key}`
    const state = live(id)
    return { id, label: r.name, sub: state ? LAMP_LABEL[state] : runCount(r.runs.length), live: state }
  }).sort(activeFirst)
  const toolSub = (tool: string) => {
    const current = repo.activity?.find((a) => a.tool === tool)
    if (current) return cut(modelName(current) || LAMP_LABEL[current.state], 26)
    const models = counted(top.filter((s) => s.tool === tool))
    return models.length ? cut(models[0][0], 26) : 'no chats here yet'
  }
  const others = repo.worktrees.slice(1).map((w) => ({
    id: `wt:${w.path}`, label: w.branch || 'detached', sub: w.path.split(/[\\/]/).pop() ?? '',
    live: live(`wt:${w.path}`), note: standing(repo.compared, w.branch),
  })).sort(activeFirst)
  const remotes = (map?.remotes ?? []).slice(0, 2)

  return (
    <div className="grid min-h-0 min-w-0 content-start grid-cols-[minmax(0,1fr)] gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_minmax(250px,320px)] lg:content-stretch lg:gap-4 lg:p-4">
      <h1 className="sr-only">Map of {repo.name}</h1>
      <aside ref={details} tabIndex={-1} aria-label="Map details" className="overview-surface min-w-0 break-words p-4 lg:col-start-2 lg:row-start-1 lg:overflow-y-auto lg:p-5" aria-live="polite">
        <Panel id={selected} repo={repo} rows={rows} setup={setup} map={map} overlaps={overlaps} onSelect={setSelected} />
      </aside>
      <section className="overview-surface map-canvas flex min-w-0 flex-col overflow-auto lg:col-start-1 lg:row-start-1" aria-label={`Map of ${repo.name}`}>
        <svg viewBox="0 0 1000 660" className="my-auto block w-full min-w-[760px] shrink-0" role="group" aria-label="The project in the middle, with each place that works on it around it. Select a node for details."
          onPointerOver={(e) => { if (e.pointerType !== 'touch') show(e.target) }}
          onPointerLeave={() => setPreview(undefined)}
          onFocus={(e) => { if (e.target.matches(':focus-visible')) show(e.target) }}
          onBlur={() => setPreview(undefined)} onClick={() => setPreview(undefined)}>
          <defs><pattern id="map-grid" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="var(--color-rule)" opacity="0.68" /></pattern></defs>
          <rect width="1000" height="660" fill="url(#map-grid)" />
          <rect x="16" y="16" width="450" height="628" rx="18" className="map-zone" />
          <text x="36" y="48" fontSize="20" fontWeight="600" fill="var(--color-ink)">This PC</text>
          <rect x="566" y="16" width="418" height="300" rx="18" className="map-zone" />
          <text x="586" y="48" fontSize="20" fontWeight="600" fill="var(--color-ink)">Cloud and remotes</text>
          <rect x="566" y="344" width="418" height="300" rx="18" className="map-zone" strokeDasharray="5 6" />
          <text x="586" y="376" fontSize="20" fontWeight="600" fill="var(--color-ink)">Other machines</text>

          <Branch id="worktrees" y={123} color="var(--color-a1)" label="Worktrees" sub={others.length === 1 ? '1 beside main' : `${others.length} beside main`} leaves={others} live={live('worktrees')} selected={`wt:${repo.worktrees[0]?.path}` === selected ? 'worktrees' : selected} onSelect={setSelected} />
          <Branch id="tool:Claude Code" y={270} color="var(--color-claude)" label="Claude Code" sub={toolSub('Claude Code')} leaves={leavesOf('Claude Code')} live={live('tool:Claude Code')} selected={selected} onSelect={setSelected} />
          <Branch id="tool:Codex" y={420} color="var(--color-a3)" label="Codex" sub={toolSub('Codex')} leaves={leavesOf('Codex')} live={live('tool:Codex')} selected={selected} onSelect={setSelected} />
          <Branch id="local" y={565} color="var(--color-a4)" label="Local models" sub="Not connected" leaves={[]} dim selected={selected} onSelect={setSelected} />

          {remotes.length === 0 && <text x="586" y="170" fontSize="14" fill="var(--color-ink-2)">{map ? 'No remote, so cloud agents can’t reach this project.' : ''}</text>}
          {remotes.map((r, i) => {
            const y = 120 + i * 110
            return (
              <g key={r.name}>
                <path d={`M${HUB.x} ${HUB.y}C600 ${HUB.y} 590 ${y} 670 ${y}H740`} fill="none" stroke="var(--color-a2)" strokeWidth="4" opacity="0.76" />
                {r.only.slice(0, 3).map((b, j) => (
                  <g key={b}>
                    <path d={`M740 ${y}Q796 ${y} 810 ${y - 36 + j * 36}H850`} fill="none" stroke="var(--color-a2)" strokeWidth="2.5" opacity="0.62" />
                    <Node id={`remote:${r.name}/${b}`} x={850} y={y - 36 + j * 36} r={8} label={cut(b, 14)} name={b} accent="var(--color-a2)" selected={selected} onSelect={setSelected} labelAt="right" />
                  </g>
                ))}
                <Node id={`remote:${r.name}`} x={740} y={y} r={17} label={r.name} sub={r.only.length ? `${r.only.length} ${r.only.length === 1 ? 'branch' : 'branches'} only there` : 'nothing new there'} accent="var(--color-a2)" selected={selected} onSelect={setSelected} />
              </g>
            )
          })}
          <path d={`M${HUB.x} ${HUB.y}C600 ${HUB.y} 590 494 665 494H720`} fill="none" stroke="var(--color-ink-2)" strokeWidth="3" strokeDasharray="5 7" opacity="0.4" />
          <Node id="other" x={720} y={494} r={17} label="Not connected" dim selected={selected} onSelect={setSelected} />

          <g data-node="repo" role="button" tabIndex={0} aria-label={`${repo.name}, the project`} aria-pressed={selected === 'repo'} onClick={() => setSelected('repo')} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setSelected('repo'))} className="map-node">
            <circle cx={HUB.x} cy={HUB.y} r="61" fill="transparent" stroke="var(--color-ink)" className="map-node-ring" />
            <circle cx={HUB.x} cy={HUB.y} r="54" fill="var(--color-ink)" stroke="var(--color-sheet)" strokeWidth="2" />
            <text x={HUB.x} y={HUB.y - 2} textAnchor="middle" fontSize="13" fontWeight="800" fill="var(--color-sheet)">{cut(repo.name, 15)}</text>
            <text x={HUB.x} y={HUB.y + 16} textAnchor="middle" fontSize="12" fill="var(--color-sheet)">{cut(repo.branch || 'detached', 15)}</text>
          </g>
        </svg>
        {preview && <Preview target={preview} repo={repo} rows={rows} map={map} />}
      </section>
    </div>
  )
}
