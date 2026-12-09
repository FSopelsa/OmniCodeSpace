import { useState } from 'react'
import type { Done, State } from '../server/everywhere.ts'
import type { Where } from '../server/agents.ts'
import type { Card } from '../server/cards.ts'
import type { Commit, Worktree } from '../server/git.ts'
import type { Limits, Session } from '../server/sessions.ts'
import type { AgentDef, Named, Setup } from '../server/setup.ts'
import type { Run } from '../server/runs.ts'
import { AgentsView } from './Agents.tsx'
import { cardAlerts, chatAlerts, orderAlerts, runAlerts } from './alerts.ts'
import { NotifySwitch, useNotify, useNotifySetting } from './Notify.tsx'
import { needsYou } from './Reports.tsx'
import type { RosterSession } from './roster.ts'
import { DataView } from './Data.tsx'
import { ExplainView } from './Explain.tsx'
import { ProjectsView } from './Projects.tsx'
import { MapView } from './Map.tsx'
import { useOrders } from './Orders.tsx'
import { Roster } from './Roster.tsx'
import { StartDialog, type StartRequest } from './Runs.tsx'
import { TodoView } from './Todo.tsx'
import { Tracks } from './Tracks.tsx'
import { AgentInfo, Names, agentRows, usedHere } from './parts.tsx'
import { LAMP_LABEL, Lamp, THEMES, ago, applyTheme, busiest, button, count, modelName, post, primary, savedTheme, sessionLamp, sessionName, STATIC, useJson, type Theme } from './ui.tsx'

type Summary = { name: string; path: string; branch: string; last: string; changed: number; state: State }
type Detail = Summary & {
  commits: Commit[]
  worktrees: Worktree[]
  seen: { agent: string; sha: string }[]
  sessions: Session[]
  instructions: string[]
}
type Brief = { agent: string; seen: string; head: string; commits: number; files: number; briefTokens: number; projectTokens: number; shas: string[]; text: string }

// The brief is read once in RepoView, because Tracks shades the same commits it lists.
function CatchUp({ repo, agent, typed, onType, data, error }: { repo: Detail; agent: string; typed: string; onType: (v: string) => void; data?: Brief; error?: string }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    if (!data) return
    await navigator.clipboard.writeText(data.text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <section className="px-5 pt-4" aria-label="Catch up an agent">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 font-extrabold">
          Catching up
          <input
            value={typed}
            placeholder={agent}
            list="known-agents"
            onChange={(e) => onType(e.target.value)}
            className="w-40 rounded-sm border border-ink-2 bg-transparent px-2 py-0.5 font-normal"
          />
        </label>
        <datalist id="known-agents">{repo.seen.map((s) => <option key={s.agent} value={s.agent} />)}</datalist>
        {error && <span className="text-ink-2">{error}</span>}
        {data && !data.seen && <span className="text-ink-2">No visit on record yet. Run <code className="font-mono text-[13px]">omni seen --agent {agent}</code> to start tracking.</span>}
        {data?.seen && (
          <span className="text-ink-2">
            {data.commits === 0 ? 'Up to date' : `${count(data.commits)} commits and ${count(data.files)} files since ${data.seen.slice(0, 7)}`}. About {count(data.briefTokens)} tokens, against {count(data.projectTokens)} to read every tracked text file.
          </span>
        )}
        <span className="ml-auto flex gap-2">
          <button onClick={() => setOpen(!open)} aria-expanded={open} className="rounded-sm border-[1.5px] border-ink px-3 py-1 text-sm font-semibold">{open ? 'Hide brief' : 'Show brief'}</button>
          <button onClick={copy} disabled={!data} className="rounded-sm border-[1.5px] border-ink px-3 py-1 text-sm font-semibold">{copied ? 'Copied' : 'Copy brief'}</button>
        </span>
      </div>
      {open && data && <pre className="mt-3 max-h-72 overflow-auto border border-rule p-3 font-mono text-[13px] whitespace-pre-wrap">{data.text}</pre>}
    </section>
  )
}

function Agents({ defs, runs }: { defs: AgentDef[]; runs: Session[] }) {
  const [open, setOpen] = useState('')
  const all = agentRows(defs, runs)
  const rows = usedHere(all)

  return (
    <>
      <h2 className="mt-6 font-extrabold">Agents</h2>
      {rows.length === 0 && <p className="mt-1 text-ink-2">No agent definitions for this project, and no agent has run here.</p>}
      <ul className="mt-1">
        {rows.map(({ name, key, def, runs: mine }) => (
            <li key={key} className="border-t border-rule">
              <button onClick={() => setOpen(open === key ? '' : key)} aria-expanded={open === key} className="flex w-full items-baseline gap-2 py-2 text-left">
                <Lamp state={busiest(mine)} label={LAMP_LABEL[busiest(mine)]} />
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{name}</span>
                  <span className="block text-sm text-ink-2">
                    {def ? `${def.tool}, from ${def.from}` : 'Built in, no definition file'}, {mine.length === 1 ? '1 run' : `${mine.length} runs`} here
                  </span>
                </span>
              </button>
              {open === key && (
                <div className="pb-3 pl-5 text-sm">
                  <AgentInfo def={def} runs={mine} />
                </div>
              )}
            </li>
        ))}
      </ul>
      {all.length > rows.length && <p className="mt-1 text-sm text-ink-2">And {all.length - rows.length} more from your user settings and plugins, not used here.</p>}
    </>
  )
}

function Scope({ setup }: { setup: Setup }) {
  const { claude, codex } = setup
  const codexConfigUnreadable = codex.userConfigUnreadable || codex.project === 'unreadable'
  const rule = (label: string, items: string[]) => items.length > 0 && <dd className="break-all">{label}: {items.join(', ')}</dd>
  return (
    <>
      <h2 className="mt-6 font-extrabold">What agents can touch here</h2>
      <h3 className="mt-2 font-semibold">Claude Code</h3>
      <div className="space-y-1 text-sm">
        {claude.rules.length === 0 && <p className="text-ink-2">No permission rules, so Claude Code asks before each edit or command.</p>}
        {claude.rules.map((r) => (
          <dl key={r.from} className="text-ink-2">
            <dt className="font-semibold text-ink">From {r.from}</dt>
            {r.mode && <dd>Mode: {r.mode}</dd>}
            {rule('Allowed without asking', r.allow)}
            {rule('Always asks', r.ask)}
            {rule('Never allowed', r.deny)}
            {rule('Extra folders', r.dirs)}
          </dl>
        ))}
        <Names items={claude.mcp} label="MCP servers" />
        <Names items={claude.skills} label="skills" />
        <Names items={claude.plugins.map((name) => ({ name, from: 'enabled' }))} label="plugins" />
      </div>
      <h3 className="mt-3 font-semibold">Codex</h3>
      <dl className="text-sm text-ink-2">
        {codex.userConfigUnreadable && <dd role="status">Your .codex/config.toml could not be read.</dd>}
        {codex.project === 'unreadable' && <dd role="status">This project's .codex/config.toml could not be read.</dd>}
        <dd>Sandbox: {codexConfigUnreadable ? 'unknown' : codex.sandbox || 'not set, so Codex picks its default'}</dd>
        <dd>Asks for approval: {codexConfigUnreadable ? 'unknown' : codex.approval || 'not set'}</dd>
        {!codexConfigUnreadable && codex.network && <dd>Network inside the sandbox: {codex.network === 'true' ? 'on' : 'off'}</dd>}
        <dd>This project: {codex.userConfigUnreadable ? 'trust unknown' : codex.trust || 'not trusted yet'}</dd>
        {codex.project === 'ignored' && !codex.userConfigUnreadable && <dd>This project's .codex/config.toml is ignored until Codex trusts the project.</dd>}
      </dl>
      <div className="space-y-1 text-sm">
        <Names items={codex.mcp} label="MCP servers" />
        <Names items={codex.skills} label="skills" />
        <Names items={codex.plugins.map((name) => ({ name, from: 'enabled' }))} label="plugins" />
      </div>
      <p className="mt-2 text-[12px] text-ink-2">Read from each tool's settings files, including managed settings. Connectors added in claude.ai, the managed-settings.d folder and registry policies aren't included.</p>
    </>
  )
}

function Inspector({ repo, commit }: { repo: Detail; commit?: Commit }) {
  const [openId, setOpenId] = useState('')
  const { data: setup, error } = useJson<Setup>(`/api/setup?path=${encodeURIComponent(repo.path)}`)
  const sessions = repo.sessions.filter((s) => !s.parent)
  return (
    <aside className="border-t border-rule p-5 lg:overflow-y-auto lg:border-t-0 lg:border-l">
      {commit && (
        <div className="mb-6">
          <h2 className="text-xl leading-tight font-extrabold">{commit.subject}</h2>
          <dl className="mt-2 text-ink-2">
            <dd className="font-mono text-[13px]">{commit.sha.slice(0, 12)}</dd>
            <dd>{commit.author}, {ago(commit.date)}</dd>
            {commit.agent && <dd>Agent: {commit.agent}</dd>}
            {commit.why && <dd>Why: {commit.why}</dd>}
          </dl>
        </div>
      )}

      <h2 className="font-extrabold">Sessions here</h2>
      {sessions.length === 0 && <p className="mt-1 text-ink-2">No Claude Code or Codex session has run in this project on this PC yet.</p>}
      <ul className="mt-1">
        {sessions.slice(0, 12).map((s) => (
          <li key={s.log} className="border-t border-rule">
            <button onClick={() => setOpenId(openId === s.log ? '' : s.log)} aria-expanded={openId === s.log} className="flex w-full items-baseline gap-2 py-2 text-left">
              <Lamp state={sessionLamp(s)} label={LAMP_LABEL[sessionLamp(s)]} />
              <span className="min-w-0">
                <span className="block truncate font-semibold">{sessionName(s)}</span>
                <span className="block text-sm text-ink-2">{s.tool}{s.agent && ` as ${s.agent}`}, {ago(s.last)}</span>
              </span>
            </button>
            {openId === s.log && (
              <dl className="pb-3 pl-5 text-sm text-ink-2">
                <dd>Model: {modelName(s) || 'not recorded'}</dd>
                <dd>Branch: {s.branch || 'not recorded'}</dd>
                <dd className="break-all">Folder: {s.cwd}</dd>
                <dd>Tokens: {count(s.tokens.input)} in, {count(s.tokens.cached)} from cache, {count(s.tokens.output)} out</dd>
              </dl>
            )}
          </li>
        ))}
      </ul>

      {error && <p className="mt-6 text-ink-2">{error}</p>}
      {setup && <Agents defs={setup.agents} runs={repo.sessions} />}
      {setup && <Scope setup={setup} />}

      <h2 className="mt-6 font-extrabold">What agents read here</h2>
      {repo.instructions.length === 0 && <p className="mt-1 text-ink-2">No instruction files in this project.</p>}
      <ul className="mt-1 text-ink-2">{repo.instructions.map((f) => <li key={f} className="break-all">{f}</li>)}</ul>

      <h2 className="mt-6 font-extrabold">Worktrees</h2>
      <ul className="mt-1 text-ink-2">{repo.worktrees.map((w) => <li key={w.path} className="break-all">{w.branch || 'detached'}: {w.path}</li>)}</ul>
    </aside>
  )
}

// Once per PC. Read once, not polled, because an unset owner makes the server ask gh.
function Everywhere() {
  const { data } = useJson<{ owner: string; guess: string; events: boolean }>('/api/everywhere')
  const [typed, setTyped] = useState<string>()
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  if (!data) return null
  const owner = saved || data.owner
  const login = typed ?? data.guess
  const setUp = () => post('/api/everywhere/setup', { owner: login }).then(() => setSaved(login), (e) => setError(e.message))
  // The switch sits outside both branches, so setting up the owner doesn't remount it and reset what it shows.
  return (
    <>
      {owner ? (
        <p className="mt-2 text-sm text-ink-2">Your repos ({owner}) turn on when a Claude Code session opens in them.</p>
      ) : (
        <div className="mt-2 text-sm">
          <p className="text-ink-2">New repos don't turn on by themselves on this PC yet.</p>
          <label className="mt-2 flex flex-col gap-1">
            Your GitHub login
            <input value={login} onChange={(e) => setTyped(e.target.value)} className="rounded-sm border border-ink-2 bg-transparent px-2 py-0.5" />
          </label>
          <button onClick={setUp} className={`${button} mt-2`}>Set up on this PC</button>
          {error && <p className="mt-2" role="alert">{error}</p>}
        </div>
      )}
      <EventSwitch on={data.events} />
    </>
  )
}

// Hooks that tell the lamps when a chat you started yourself waits on a prompt. Once per PC.
function EventSwitch({ on }: { on: boolean }) {
  const [state, setState] = useState(on)
  const [error, setError] = useState('')
  const flip = () => post(`/api/everywhere/events/${state ? 'off' : 'on'}`, {}).then(() => (setState(!state), setError('')), (e) => setError(e.message))
  return (
    <div className="mt-2 text-sm">
      <p className="text-ink-2">Lamps from Claude Code hooks are {state ? 'on' : 'off'}. With them on, a chat waiting on a permission prompt shows amber. The switch edits ~/.claude/settings.json.</p>
      <button onClick={flip} className={`${button} mt-2`}>{state ? 'Turn off' : 'Turn on'}</button>
      {error && <p className="mt-2" role="alert">{error}</p>}
    </div>
  )
}

// A click's result in words. Done with no commit and no reason means the notes needed no change, unless Turn off left notes you had edited.
const said = (word: string, done: Done & { kept?: string[] }, already: string) => {
  const left = done.kept?.length ? ` Left your edited notes: ${done.kept.join(', ')}.` : ''
  if (done.committed) return `${word}, and committed its notes.${left}`
  if (done.reason) return `${word}. Its notes are uncommitted, because ${done.reason.replace(/\.$/, '')}.${left}`
  return left ? `${word}.${left}` : `${word}. Its notes were already ${already}.`
}

function Placement({ path, state, onState }: { path: string; state: State; onState: (state: State) => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const act = async (what: 'on' | 'skip' | 'off') => {
    setBusy(true)
    try {
      const done = await post<Done & { kept?: string[] }>(`/api/everywhere/${what}`, { repo: path })
      setText(what === 'on' ? said('Turned on', done, 'in place') : what === 'off' ? said('Turned off', done, 'removed') : '')
      // Turning off leaves the repo skipped, so it isn't turned on again at the next session.
      onState(what === 'on' ? 'on' : 'skipped')
    } catch (e) {
      setText((e as Error).message)
    }
    setBusy(false)
  }
  return (
    <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {state === 'off' && <span className="text-ink-2">Not in OmniCodeSpace.</span>}
      {state === 'skipped' && <span className="text-ink-2">Left out of OmniCodeSpace on this PC.</span>}
      {state !== 'on' && <button onClick={() => act('on')} disabled={busy} className={primary}>Turn on with orders</button>}
      {state === 'off' && <button onClick={() => act('skip')} disabled={busy} className={button}>Not this one</button>}
      {state === 'on' && <button onClick={() => act('off')} disabled={busy} className={button}>Turn off</button>}
      {text && <span role="status" className="text-ink-2">{text}</span>}
    </span>
  )
}

// override is the state this page just set, shown at once instead of at the next read.
function RepoView({ path, override, onState }: { path: string; override?: State; onState: (state: State) => void }) {
  const { data: repo, error } = useJson<Detail>(`/api/repo?path=${encodeURIComponent(path)}`, 5000)
  const [sha, setSha] = useState<string>()
  const [typed, setTyped] = useState('')
  const agent = typed || repo?.seen[0]?.agent || 'me'
  const { data: brief, error: briefError } = useJson<Brief>(repo ? `/api/catchup?path=${encodeURIComponent(repo.path)}&agent=${encodeURIComponent(agent)}` : null, 5000)
  if (error) return <p className="p-5">{error}</p>
  if (!repo) return <p className="p-5 text-ink-2">Reading {path}</p>
  const commit = repo.commits.find((c) => c.sha === sha)
  return (
    <div className="grid min-h-0 grid-cols-1 lg:grid-cols-[1fr_320px]">
      <section className="min-w-0 lg:overflow-y-auto">
        <div className="flex flex-wrap items-baseline gap-x-3 px-5 py-3">
          <h1 className="text-xl font-extrabold">{repo.name}</h1>
          <span className="text-ink-2">
            {repo.branch || 'detached'}{repo.changed > 0 && `, ${repo.changed} uncommitted ${repo.changed === 1 ? 'file' : 'files'}`}
          </span>
          {!STATIC && <Placement path={repo.path} state={override ?? repo.state} onState={onState} />}
        </div>
        {repo.commits.length === 0 ? (
          <p className="bg-panel p-5">This repo has no commits yet. Tracks appear after the first commit.</p>
        ) : (
          <Tracks commits={repo.commits} sessions={repo.sessions.filter((s) => !s.parent)} seen={brief?.seen || undefined} fresh={brief?.shas ?? []} selected={sha} onSelect={setSha} />
        )}
        {!STATIC && <CatchUp repo={repo} agent={agent} typed={typed} onType={setTyped} data={brief} error={briefError} />}
        <table className="mx-5 my-3 w-[calc(100%-2.5rem)] border-collapse">
          <tbody>
            {repo.commits.slice(0, 40).map((c) => (
              <tr key={c.sha} className={`border-t border-rule align-baseline ${c.sha === sha ? 'bg-panel' : ''}`}>
                <td className="py-1.5 pr-3 font-mono text-[13px]">
                  <button onClick={() => setSha(c.sha)} aria-label={`Inspect commit ${c.subject}`}>{c.sha.slice(0, 7)}</button>
                </td>
                <td className="py-1.5 pr-3">
                  <span className="line-clamp-2">
                    {c.subject}
                    {c.refs.length > 0 && <span className="ml-2 text-sm text-ink-2">{c.refs.join(', ')}</span>}
                  </span>
                </td>
                <td className="py-1.5 pr-3 text-ink-2">{c.agent || c.author}</td>
                <td className="py-1.5 text-right whitespace-nowrap text-ink-2">{ago(c.date)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <Inspector repo={repo} commit={commit} />
    </div>
  )
}

const span = (minutes: number) => (minutes % 1440 ? `${minutes / 60}h` : `${minutes / 1440}d`)
const resetTime = (seconds: number) => new Date(seconds * 1000).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// What's left of each plan window, as last reported. A window whose reset has passed shows a dash until a new reading arrives.
function PlanLeft() {
  const { data } = useJson<{ codex: Limits | null; claude: Limits | null }>('/api/plan', 60000)
  if (!data) return null
  const now = Date.now() / 1000
  const tool = (name: string, l: Limits | null, missing: string) => (
    <span title={l ? l.windows.map((w) => `${span(w.minutes)} resets ${w.resets ? resetTime(w.resets) : 'at an unknown time'}`).join('. ') : missing}>
      <b>{name}</b>{' '}
      {l ? l.windows.map((w) => `${span(w.minutes)} ${w.resets && w.resets < now ? 'â€”' : `${Math.round(100 - w.used)}%`}`).join(' Â· ') : 'no reading'}
      {l && now - Date.parse(l.at) / 1000 > 3600 && <span className="text-ink-2">, {ago(l.at)}</span>}
    </span>
  )
  return (
    <p className="flex flex-wrap gap-x-3 text-sm">
      <span className="text-ink-2">Plan left</span>
      {tool('Codex', data.codex, 'No Codex log on this PC has reported plan usage yet.')}
      {tool('Claude', data.claude, "Choose Set up Claude usage in TokenUsageTracker's options, then use Claude Code.")}
    </p>
  )
}

const VIEWS = { tracks: 'Tracks', roster: 'Roster', agents: 'Agents', map: 'Map', todo: 'To-do', data: 'Data', projects: 'Projects', explain: 'Explain' } as const
// Pages hides views that require live local data.
const SHOWN = Object.entries(VIEWS).filter(([key]) => !STATIC || !['roster', 'agents', 'explain'].includes(key))

export function App() {
  const { data, error } = useJson<{ roots: string[]; repos: Summary[] }>('/api/repos', 30000)
  const [path, setPath] = useState<string>()
  const [view, setView] = useState<keyof typeof VIEWS>('tracks')
  const [mapWorktree, setMapWorktree] = useState<string>()
  const [run, setRun] = useState<string>()
  const [starting, onStart] = useState<StartRequest>()
  const [theme, setTheme] = useState(savedTheme)
  // What this page just turned on, off or skipped, so the list needn't wait for its next read.
  // shortcut: the clicked state overrides the polled one until a reload, so a change made outside the page meanwhile isn't shown. Drop a repo's entry once a read returns its state if that matters.
  const [turned, setTurned] = useState<Record<string, State>>({})
  const orders = useOrders()
  // Review cards that are new or need you, shown on the Agents tab, where Reports lives.
  const cards = useJson<Card[]>('/api/runs/cards', 30_000).data
  const reports = needsYou(cards ?? [])
  const waiting = orders.data?.orders.filter((o) => o.state === 'open' || o.state === 'ready').length ?? 0
  // The header watches chats and runs too, so notifications come from any tab. Only fetched while they're on.
  const notify = useNotifySetting()
  const chats = useJson<{ sessions: RosterSession[] }>(notify.on ? '/api/roster' : null, 15_000).data
  const runs = useJson<Run[]>(notify.on ? '/api/runs' : null, 15_000).data
  useNotify(
    notify.on,
    { chats: chats && chatAlerts(chats.sessions), runs: runs && runAlerts(runs), orders: orders.data && orderAlerts(orders.data.orders), cards: cards && cardAlerts(cards) },
    (alert) => {
      setMapWorktree(undefined)
      setView(alert.open.view)
      if (alert.open.run) setRun(alert.open.run)
    },
  )
  const repos = (data?.repos ?? []).map((r) => ({ ...r, state: turned[r.path] ?? r.state })).sort((a, b) => b.last.localeCompare(a.last))
  const current = path ?? repos[0]?.path
  const pickProject = (project: string) => {
    setPath(project)
    setMapWorktree(undefined)
  }

  return (
    <div className="grid min-h-screen grid-rows-[auto_1fr] lg:h-screen">
      <header className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule bg-sheet px-4 py-2 sm:px-5">
        <b className="text-lg font-extrabold tracking-tight">OmniCodeSpace</b>
        <nav aria-label="Views" className="flex w-full flex-wrap gap-0.5 sm:w-auto sm:gap-1">
          {SHOWN.map(([key, label]) => (
            <button key={key} onClick={() => {
              if (key !== 'map') setMapWorktree(undefined)
              setView(key as keyof typeof VIEWS)
            }} aria-current={view === key ? 'page' : undefined} className={`min-h-8 rounded-lg px-1.5 py-1 font-semibold sm:px-2.5 ${view === key ? 'bg-ink text-sheet' : 'hover:bg-panel'}`}>
              {label}{key === 'agents' && reports > 0 && ` Â· ${reports}`}
            </button>
          ))}
        </nav>
        <PlanLeft />
        {waiting > 0 && <button onClick={() => setView('roster')} className={`${primary} ml-auto`}>Needs you Â· {waiting}</button>}
        {!STATIC && <button onClick={() => onStart({})} disabled={!repos.length} className={`${button} ${waiting > 0 ? '' : 'ml-auto'}`}>Start an agent</button>}

        <NotifySwitch {...notify} />
        <label className="flex items-center gap-2 text-sm font-semibold">
          Theme
          <select
            value={theme}
            onChange={(e) => {
              const picked = e.target.value as Theme
              setTheme(picked)
              applyTheme(picked, true)
            }}
            className="rounded-sm border border-ink-2 bg-sheet px-2 py-1 font-normal"
          >
            {Object.entries(THEMES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </header>
      {starting && (
        <StartDialog
          repos={repos}
          current={starting.repo ?? starting.agent?.repo ?? current}
          agent={starting.agent}
          initialTask={starting.task}
          baseRef={starting.baseRef}
          onClose={() => onStart(undefined)}
          onStarted={(started) => {
            onStart(undefined)
            setRun(started.id)
            setView('roster')
          }}
        />
      )}
      {view === 'roster' ? <Roster selected={run} onSelect={setRun} onWorktree={(repo, worktree) => {
        setPath(repo)
        setMapWorktree(worktree)
        setView('map')
      }} orders={orders} /> : view === 'agents' ? <AgentsView repos={repos} waiting={reports} onStart={(agent) => onStart({ agent })} /> : (
      <div className="grid min-h-0 min-w-0 grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Projects" className="min-w-0 border-b border-rule bg-sheet p-4 lg:overflow-y-auto lg:border-r lg:border-b-0">
          <h2 className="hidden font-extrabold lg:block">This PC</h2>
          {error && <p className="mt-2">{error}</p>}
          {data && repos.length === 0 && <p className="mt-2 text-ink-2">No git repos in {data.roots.join(', ')}. Set OMNI_ROOTS to the folders that hold your projects.</p>}
          {repos.length > 0 && <div className="mt-2 flex items-center gap-2 text-sm font-semibold lg:hidden">
            <label htmlFor="active-project">Project</label>
            <select id="active-project" className="min-w-0 flex-1 rounded-lg border border-rule bg-sheet px-2 py-1.5" value={current} onChange={(e) => pickProject(e.target.value)}>
              {repos.map((r) => <option key={r.path} value={r.path}>{r.name}</option>)}
            </select>
          </div>}
          <ul className="mt-1 hidden lg:block">
            {repos.map((r) => (
              <li key={r.path}>
                <button
                  onClick={() => pickProject(r.path)}
                  aria-current={r.path === current}
                  className={`flex w-full items-baseline gap-2 rounded-sm px-2 py-1 text-left ${r.path === current ? 'bg-panel font-bold' : ''}`}
                >
                  <span className="truncate">{r.name}</span>
                  {r.state !== 'on' && <span className="flex-none text-sm font-normal text-ink-2">{r.state}</span>}
                </button>
              </li>
            ))}
          </ul>
          {!STATIC && <details className="mt-3 border-t border-rule pt-2">
            <summary className="cursor-pointer rounded-sm text-sm font-semibold">This PC settings</summary>
            <Everywhere />
          </details>}
        </nav>
        {!current ? <div />
          : view === 'map' ? <MapView key={`${current}:${mapWorktree ?? ''}`} path={current} initialWorktree={mapWorktree} />
          : view === 'todo' ? <TodoView key={current} path={current} />
          : view === 'data' ? <DataView key={current} path={current} />
          : view === 'projects' ? <ProjectsView key={current} path={current} onStart={onStart} />
          : view === 'explain' ? <ExplainView key={current} path={current} onStart={onStart} />
          : <RepoView key={current} path={current} override={turned[current]} onState={(s) => setTurned((all) => ({ ...all, [current]: s }))} />}
      </div>
      )}
    </div>
  )
}
