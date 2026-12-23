import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { Agent, Version, Where } from '../server/agents.ts'
import type { Rating } from '../server/ratings.ts'
import type { Run, Tool } from '../server/runs.ts'
import { SCOPE, TOOLS, checksFor, fullName, keyOf, pluginWarning, standaloneTools, statsOf, toolOf, versionOf, whereOf, type Activity, type AgentChat, type Stats } from './agents.ts'
import { Reports } from './Reports.tsx'
import { useRunStream } from './Runs.tsx'
import { codingAgents, codingRanking } from './coding-agents.ts'
import { Suggestions } from './Suggestions.tsx'
import { LAMP_LABEL, Lamp, ago, button, count, modelName, post, primary, sessionName, useJson } from './ui.tsx'

type Repo = { name: string; path: string }
type Models = Record<Tool, string[]> & { seen?: Record<Tool, string[]> }
// Tools is the comma text the form shows. Only Claude Code uses it.
type Draft = { description: string; model: string; effort: string; tools: string; instructions: string }
// Marks a form as holding edits that aren't saved, so leaving the agent can ask first.
type Mark = (key: string, dirty: boolean) => void

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
// Claude Code's built-in tools an agent can be given, by their exact names (code.claude.com/docs/en/tools-reference).
// shortcut: the session-only tools (cron, plan mode, worktrees, feedback) are left out, and MCP tools go in the More field. List them here if agents need them.
const CLAUDE_TOOLS = ['Agent', 'AskUserQuestion', 'Bash', 'Edit', 'Glob', 'Grep', 'LSP', 'Monitor', 'NotebookEdit', 'PowerShell', 'Read', 'Skill', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'TodoWrite', 'ToolSearch', 'WebFetch', 'WebSearch', 'Write']
const split = (tools: string) => tools.split(',').map((t) => t.trim()).filter(Boolean)
const input = 'workspace-input font-normal'
const hint = 'text-sm font-normal text-ink-2'
const COPY = {
  clone: "These instructions point at files inside the plugin, which a clone can't reach.",
  project: 'Project agents stay uncommitted. Commit .claude/agents and .codex/agents to share them.',
}

const draftOf = (v?: Pick<Version, 'description' | 'model' | 'effort' | 'tools' | 'instructions'>): Draft => ({
  description: v?.description ?? '',
  model: v?.model ?? '',
  effort: v?.effort ?? '',
  tools: v?.tools.join(', ') ?? '',
  instructions: v?.instructions ?? '',
})
const fieldsOf = (d: Draft) => ({ ...d, tools: split(d.tools) })
// The other tool's model and tools don't carry over, since their names belong to one tool.
const seedFrom = (v?: Version): Draft => ({ ...draftOf(v), model: '', effort: '', tools: '' })

function Editor({ tool, draft, set, models, readOnly }: { tool: Tool; draft: Draft; set?: (d: Draft) => void; models: string[]; readOnly?: boolean }) {
  const fallback = useJson<Record<Tool, { model: string; effort: string }>>('/api/defaults').data?.[tool]
  const yours = (value?: string) => (value ? `Empty means your default, ${value}.` : "Empty means the tool's default. Your settings don't name one.")
  const on =(key: keyof Draft) => (e: { target: { value: string } }) => set?.({ ...draft, [key]: e.target.value })
  // A value the file already holds stays a choice, so opening an agent never changes it.
  const modelChoices = draft.model && !models.includes(draft.model) ? [draft.model, ...models] : models
  const picked = split(draft.tools)
  const more = picked.filter((t) => !CLAUDE_TOOLS.includes(t))
  // The typed text stays while it still matches the draft, so a half-typed rule such as "Bash(" isn't pulled into the boxes.
  const [typed, setTyped] = useState('')
  const typedList = split(typed)
  const moreText = typedList.every((t) => picked.includes(t)) && more.every((t) => typedList.includes(t)) ? typed : more.join(', ')
  const setMore = (text: string) => {
    const before = split(moreText)
    setTyped(text)
    setTools([...new Set([...picked.filter((t) => CLAUDE_TOOLS.includes(t) && !before.includes(t)), ...split(text)])])
  }
  const setTools = (list: string[]) => set?.({ ...draft, tools: list.join(', ') })
  const toggle = (tool: string, checked: boolean) => setTools(checked ? [...picked, tool] : picked.filter((t) => t !== tool))
  return (
    <div className="grid gap-3">
      <label className="grid gap-1 font-semibold">
        Description <span className={hint}>One line. {tool} reads it to decide when to hand work to this agent.</span>
        <input value={draft.description} onChange={on('description')} readOnly={readOnly} className={input} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 font-semibold">
          Model <span className={hint}>{yours(fallback?.model)}</span>
          <select value={draft.model} onChange={on('model')} disabled={readOnly} className={input}>
            <option value="">{fallback?.model ? `Your default (${fallback.model})` : "Tool's default"}</option>
            {modelChoices.map((m) => <option key={m}>{m}</option>)}
          </select>
        </label>
        <label className="grid gap-1 font-semibold">
          Effort <span className={hint}>{yours(fallback?.effort)}</span>
          <select value={draft.effort} onChange={on('effort')} disabled={readOnly} className={input}>
            <option value="">{fallback?.effort ? `Your default (${fallback.effort})` : "Tool's default"}</option>
            {(tool === 'Codex' ? ['minimal', ...EFFORTS] : EFFORTS).map((e) => <option key={e}>{e}</option>)}
          </select>
        </label>
      </div>
      {tool === 'Claude Code' && (
        <div className="grid gap-1">
          <span className="font-semibold">Tools <span className={hint}>None ticked means every tool.</span></span>
          <details className={`${input} relative`}>
            <summary className="cursor-pointer truncate">{picked.length ? picked.join(', ') : 'Every tool'}</summary>
            <fieldset disabled={readOnly} className="grid grid-cols-2 gap-x-4 gap-y-1 pt-2 sm:grid-cols-3 lg:grid-cols-4">
              <legend className="sr-only">Tools</legend>
              {CLAUDE_TOOLS.map((t) => (
                <label key={t} className="flex items-center gap-1.5">
                  <input type="checkbox" checked={picked.includes(t)} onChange={(e) => toggle(t, e.target.checked)} /> {t}
                </label>
              ))}
            </fieldset>
            <label className="mt-2 grid gap-1 font-semibold">
              More <span className={hint}>A comma list of rules and MCP tools, such as Bash(git *), mcp__github__get_me.</span>
              <input value={moreText} onChange={(e) => setMore(e.target.value)} readOnly={readOnly} className={input} />
            </label>
          </details>
        </div>
      )}
      <label className="grid gap-1 font-semibold">
        Instructions
        <textarea value={draft.instructions} onChange={on('instructions')} readOnly={readOnly} rows={12} className={`${input} font-mono text-code`} />
      </label>
    </div>
  )
}

// One tool's file of an agent. Without a version it makes that file.
function VersionForm({ agent, tool, version, seed, models, mark, onChange }: { agent: Agent; tool: Tool; version?: Version; seed?: Draft; models: string[]; mark: Mark; onChange: (notice?: string) => void }) {
  const initial = version ? draftOf(version) : (seed ?? draftOf())
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  useEffect(() => {
    mark(tool, dirty)
    return () => mark(tool, false)
  }, [dirty])

  const act = async (path: string, body: object, done: string) => {
    setBusy(true)
    setError('')
    try {
      await post(path, { ...whereOf(agent), tool, ...body })
      onChange(done)
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }
  const save = () => act('/api/agents/save', { fields: fieldsOf(draft), create: !version, stamp: version?.stamp }, agent.scope === 'plugin' ? `Saved. ${pluginWarning(agent.plugin)}` : agent.scope === 'project' ? `Saved. ${COPY.project}` : 'Saved.')
  const remove = () => {
    if (confirm(`Delete the ${tool} file of ${fullName(agent)}?${agent.scope === 'user' ? " This can't be undone." : ''}`)) return act('/api/agents/delete', { stamp: version?.stamp }, 'Deleted.')
  }

  return (
    <section className="grid gap-3 border-t border-rule pt-3" aria-label={`${tool} version`}>
      <h3 className="text-lg font-semibold">{tool}</h3>
      {version && <p className="text-sm break-all text-ink-2">{version.file}</p>}
      {version && !version.readable ? (
        <p>Omni couldn't read this file, so it leaves it alone. Fix it by hand: {version.file}</p>
      ) : (
        <>
          <Editor tool={tool} draft={draft} set={setDraft} models={models} />
          <div className="flex flex-wrap gap-2">
            <button onClick={save} disabled={busy || (!!version && !dirty)} className={primary}>{version ? 'Save' : `Create the ${tool} version`}</button>
            {version && <button onClick={remove} disabled={busy} className={button}>Delete</button>}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="font-semibold text-stop">
          {error} {/changed on disk/.test(error) && <button onClick={() => onChange()} className={button}>Reload</button>}
        </p>
      )}
    </section>
  )
}

function Install({ agent, repos, onDone }: { agent: Agent; repos: Repo[]; onDone: (made: Agent) => void }) {
  const [to, setTo] = useState('user')
  const [tools, setTools] = useState<Tool[]>(TOOLS)
  const [error, setError] = useState('')
  const go = () => post<Agent>('/api/agents/install', { name: agent.name, scope: to === 'user' ? 'user' : 'project', repo: to === 'user' ? undefined : to, tools }).then(onDone, (e) => setError(e.message))
  return (
    <section className="grid gap-3 border-t border-rule pt-3" aria-label="Install">
      <h3 className="text-lg font-semibold">Install</h3>
      <p className={hint}>A built-in isn't in your chats until you install it. Install a copy, then edit the copy.</p>
      <label className="grid gap-1 font-semibold">
        Where
        <select value={to} onChange={(e) => setTo(e.target.value)} className={input}>
          <option value="user">Yours, for every project</option>
          {repos.map((r) => <option key={r.path} value={r.path}>Project {r.name}</option>)}
        </select>
      </label>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-1 font-semibold">For</legend>
        {TOOLS.map((t) => (
          <label key={t} className="flex items-center gap-1.5">
            <input type="checkbox" checked={tools.includes(t)} onChange={(e) => setTools(e.target.checked ? [...tools, t] : tools.filter((x) => x !== t))} /> {t}
          </label>
        ))}
      </fieldset>
      {error && <p role="alert" className="font-semibold text-stop">{error}</p>}
      <div><button onClick={go} disabled={!tools.length} className={primary}>Install</button></div>
    </section>
  )
}

const minutes = (ms: number) => (ms < 60_000 ? 'under a minute' : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`)
const tokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : count(n))

function Line({ onClick, children }: { onClick?: () => void; children: React.ReactNode }) {
  const style = 'flex w-full flex-wrap gap-x-3 py-1.5 text-left text-sm'
  return onClick ? <button onClick={onClick} className={style}>{children}</button> : <div className={style}>{children}</div>
}

function HowItWent({ stats, onOpenRun, onOpenChat }: { stats: Stats; onOpenRun: (id: string) => void; onOpenChat: (log: string) => void }) {
  const [all, setAll] = useState(false)
  const { runs, chats, ended, median, stars, last, history, live } = stats
  // Roster shows only today's top-level chats, so an older chat or a subagent has nowhere to open.
  const canOpen = (a: Activity) => a.kind === 'run' || (!a.chat.parent && new Date(a.at).toDateString() === new Date().toDateString())
  const open = (a: Activity) => (a.kind === 'run' ? onOpenRun(a.run.id) : onOpenChat(a.chat.log))
  const where = (a: Activity) => (a.kind === 'run'
    ? `a run in ${a.run.project}${a.run.status === 'waiting' ? ' (waiting for you)' : ''}`
    : `a chat in ${a.chat.project}`)
  const summary = [
    `${runs.length} app ${runs.length === 1 ? 'run' : 'runs'}${runs.length ? `: ${Object.entries(ended).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ') || 'none ended yet'}` : ''}.`,
    `${chats.length} ${chats.length === 1 ? 'chat' : 'chats'}.`,
    `${tokens(stats.tokens)} new tokens.`,
    median !== undefined && `Usually ${minutes(median)}.`,
    stars && `${stars.average.toFixed(1)} stars from ${stars.count} ${stars.count === 1 ? 'rating' : 'ratings'}.`,
    last && `Last worked ${ago(last)}.`,
  ].filter(Boolean).join(' ')
  return (
    <section aria-label="How it went" className="grid gap-2 border-t border-rule pt-3">
      <h3 className="text-lg font-semibold">How it went</h3>
      {live.length > 0 && (
        <p className="font-semibold">Working now: {live.map((a, i) => (
          <span key={i}>{i > 0 && ', '}{canOpen(a) ? <button onClick={() => open(a)} className="underline">{where(a)}</button> : where(a)}</span>
        ))}.</p>
      )}
      {!history.length ? <p className="text-ink-2">No runs or chats yet.</p> : (
        <>
          <p>{summary}</p>
          <ul>
            {(all ? history : history.slice(0, 20)).map((a) => (
              <li key={a.kind === 'run' ? a.run.id : a.chat.log} className="border-t border-rule">
                <Line onClick={canOpen(a) ? () => open(a) : undefined}>
                  <span className="text-ink-2">{new Date(a.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                  <span className="font-semibold">{a.kind === 'run' ? a.run.project : a.chat.project}</span>
                  {a.kind === 'run' ? (
                    <>
                      <span>{modelName({ model: a.run.used?.model || a.run.model, effort: a.run.used?.effort || a.run.effort || '' })}</span>
                      <span>{a.run.status}</span>
                      {a.run.used?.tokens && <span>{tokens(a.run.used.tokens.input + a.run.used.tokens.output)} tokens</span>}
                      {a.stars && <span>{'★'.repeat(a.stars)}</span>}
                    </>
                  ) : (
                    <>
                      <span>chat: {sessionName(a.chat)}</span>
                      <span>{tokens(a.chat.tokens.input + a.chat.tokens.output)} tokens</span>
                    </>
                  )}
                </Line>
              </li>
            ))}
          </ul>
          {!all && history.length > 20 && <div><button onClick={() => setAll(true)} className={button}>Show older</button></div>}
        </>
      )}
    </section>
  )
}

function Trial({ agent, repos, dirty, onOpenRun }: { agent: Agent; repos: Repo[]; dirty: boolean; onOpenRun: (id: string) => void }) {
  const tools = standaloneTools(agent)
  const [tool, setTool] = useState(tools[0])
  const [repo, setRepo] = useState(agent.repo ?? (repos.length === 1 ? repos[0].path : ''))
  const [question, setQuestion] = useState('')
  const [id, setId] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const { run, lines, gone } = useRunStream(id)
  const busy = sending || Boolean(id && !gone && !run?.ended)
  return <section id="agent-trial" aria-label="Read-only trial" className="overview-surface grid gap-3 p-4 text-sm">
    <p>Ask one question using the saved instructions. The agent can read the checkout. Normal model usage applies.</p>
    <form className="grid gap-3" onSubmit={async (event) => {
      event.preventDefault()
      if (busy || dirty || !repo || !question.trim()) return
      setSending(true)
      setError('')
      try {
        const answer = await post<Run>('/api/runs', { agent: whereOf(agent), repo, task: question, tool, trial: true, readOnly: true })
        setId(answer.id)
      } catch (e) { setError((e as Error).message) }
      finally { setSending(false) }
    }}>
      <div className="flex flex-wrap gap-3">
        <label className="grid min-w-0 gap-1 font-medium">Trial project
          <select className={input} value={repo} disabled={busy || agent.scope === 'project'} onChange={(e) => setRepo(e.target.value)}>
            <option value="">Pick a project</option>
            {repos.map((r) => <option key={r.path} value={r.path}>{r.name}</option>)}
          </select>
        </label>
        {tools.length > 1 && <label className="grid gap-1 font-medium">Trial tool
          <select className={input} disabled={busy} value={tool} onChange={(e) => setTool(e.target.value as Tool)}>
            {tools.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>}
      </div>
      <label className="grid gap-1 font-medium">Question
        <textarea className={input} rows={3} value={question} disabled={busy} onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <button className={`${primary} justify-self-start`} disabled={dirty || busy || !repo || !question.trim()}>{dirty ? 'Save first to try your changes' : busy ? 'Asking…' : 'Ask ' + tool}</button>
    </form>
    {(error || gone) && <p role="alert" className="text-stop">{error || 'Trial unavailable. Open Runs to check its status.'}</p>}
    {run && <>
      <div aria-live="polite" className="grid gap-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
        {lines.map((l, i) => (l.kind === 'say' || l.kind === 'error') && <p key={i} className={l.kind === 'error' ? 'text-stop' : ''}>{l.text}</p>)}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span role="status">{run.status}{run.ended && (run.trialTokens == null ? ' · Tokens unavailable' : ` · ${count(run.trialTokens)} tokens`)}</span>
        <button className="underline" onClick={() => onOpenRun(run.id)}>Open full run</button>
      </div>
    </>}
  </section>
}

function Detail({ agent, agents, repos, models, mark, hasEdits, notice, stats, onChange, onStart, onClone, onInstalled, onOpenRun, onOpenChat }: {
  agent: Agent
  agents: Agent[]
  repos: Repo[]
  models: Models
  mark: Mark
  hasEdits: (tool: Tool) => boolean
  notice: string
  stats: Stats
  onChange: (notice?: string) => void
  onStart: (a: Where) => void
  onClone: (a: Agent) => void
  onInstalled: (made: Agent) => void
  onOpenRun: (id: string) => void
  onOpenChat: (log: string) => void
}) {
  const [adding, setAdding] = useState<Tool>()
  const [suggestionsRevision, setSuggestionsRevision] = useState(0)
  const reloadSuggestions = useCallback(() => setSuggestionsRevision((revision) => revision + 1), [])
  const builtIn = agent.scope === 'built-in'
  const missing = TOOLS.filter((t) => !versionOf(agent, t))
  const source = agent.claude ?? agent.codex
  const canStart = standaloneTools(agent).length > 0
  const [trying, setTrying] = useState(false)
  const dirty = TOOLS.some(hasEdits)
  const launchHint = agent.claude?.launchHint ?? agent.codex?.launchHint
  const [project, setProject] = useState('')
  const defaultIn = agent.defaultIn ?? []
  const checks = checksFor(agent, agents, stats.runs, models.seen)
  // '' is every project. A project agent's only place is its own project.
  const placeName = (repo: string) => (repo ? `in ${repos.find((r) => r.path === repo)?.name ?? repo}` : 'in every project')
  const makeDefault = async (on: boolean, repo = agent.scope === 'project' ? agent.repo! : '') => {
    const where = placeName(repo)
    if (on && !confirm(`Start every new Claude Code session ${where} as ${fullName(agent)}? Its instructions replace Claude Code's own system prompt, and its tools and model apply. Runs Omni starts without an agent use it too.`)) return
    try {
      await post('/api/agents/default', { ...whereOf(agent), on, in: repo })
      onChange(on ? `${fullName(agent)} is now the default ${where}. New sessions start as it.` : `${fullName(agent)} is no longer the default ${where}.`)
    } catch (e) {
      onChange((e as Error).message)
    }
  }
  return (
    <div className="grid gap-4">
      <div>
        <h2 className="text-xl leading-tight font-semibold">{fullName(agent)}</h2>
        <p className="text-ink-2">{SCOPE[agent.scope]}{agent.repo && `, ${repos.find((r) => r.path === agent.repo)?.name ?? agent.repo}`}</p>
      </div>
      {agent.scope === 'plugin' && <p role="status" className="border-2 border-wait p-3 font-semibold">{pluginWarning(agent.plugin)}</p>}
      {notice && <p role="status" className="border-2 border-ink p-3 font-semibold">{notice}</p>}
      <div className="flex flex-wrap gap-2">
        {canStart && <button onClick={() => onStart(whereOf(agent))} className={primary}>Start a run</button>}
        {canStart && <button className={button} aria-expanded={trying} disabled={dirty && !trying} onClick={() => setTrying(!trying)}>{trying ? 'Close trial' : dirty ? 'Save first to try your changes' : 'Try it'}</button>}
        {agent.scope === 'plugin' && <button onClick={() => onClone(agent)} className={button}>Clone</button>}
        {!builtIn && agent.claude && !agent.claude.launchHint && (agent.scope === 'project' ? !defaultIn.length : !defaultIn.includes('')) && (
          <button onClick={() => makeDefault(true)} className={button}>{agent.scope === 'project' ? 'Set as default in this project' : 'Set as default'}</button>
        )}
      </div>
      {canStart && trying && <Trial agent={agent} repos={repos} dirty={dirty} onOpenRun={onOpenRun} />}
      {!canStart && launchHint && <p className="text-sm text-ink-2">{launchHint}</p>}
      {!builtIn && agent.claude && !agent.claude.launchHint && agent.scope !== 'project' && (
        <div className="flex flex-wrap items-center gap-2">
          <select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project" className={input}>
            <option value="">Pick a project</option>
            {repos.filter((r) => !defaultIn.includes(r.path)).map((r) => <option key={r.path} value={r.path}>{r.name}</option>)}
          </select>
          <button onClick={() => makeDefault(true, project)} disabled={!project} className={button}>Default in this project</button>
        </div>
      )}
      {defaultIn.map((repo) => (
        <p key={repo} className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
          Default {placeName(repo)}: new Claude Code sessions there start as this agent.
          <button onClick={() => makeDefault(false, repo)} className={button}>Stop</button>
        </p>
      ))}
      {checks.length > 0 && (
        <section aria-label="Checks" className="grid gap-2 border-l-4 border-wait pl-3">
          <h3 className="text-lg font-semibold">Checks</h3>
          <ul className="grid list-disc gap-1 pl-5 text-sm wrap-anywhere">
            {checks.map((check) => <li key={check}>{check}</li>)}
          </ul>
        </section>
      )}
      <HowItWent stats={stats} onOpenRun={onOpenRun} onOpenChat={onOpenChat} />
      {TOOLS.map((t) => {
        const version = versionOf(agent, t)
        if (!version) return adding === t ? <VersionForm key={`add-${t}`} agent={agent} tool={t} seed={seedFrom(source)} models={models[t] ?? []} mark={mark} onChange={(n) => (setAdding(undefined), onChange(n))} /> : null
        return (
          <div key={t} className="grid min-w-0 gap-4">
            {builtIn ? (
              <section className="grid gap-3 border-t border-rule pt-3" aria-label={`${t} version`}>
                <h3 className="text-lg font-semibold">{t}</h3>
                <Editor tool={t} draft={draftOf(version)} models={[]} readOnly />
              </section>
            ) : (
              <VersionForm key={version.stamp} agent={agent} tool={t} version={version} models={models[t] ?? []} mark={mark} onChange={onChange} />
            )}
            <Suggestions agent={agent} tool={t} version={version} onApplied={onChange}
              hasEdits={() => hasEdits(t)} revision={suggestionsRevision} onUpdated={reloadSuggestions} />
          </div>
        )
      })}
      {builtIn && <Install agent={agent} repos={repos} onDone={onInstalled} />}
      {!builtIn && agent.scope !== 'plugin' && missing.length > 0 && !adding && (
        <div className="flex flex-wrap gap-2">{missing.map((t) => <button key={t} onClick={() => setAdding(t)} className={button}>Add a {t} version</button>)}</div>
      )}
    </div>
  )
}

function NewAgent({ repos, agents, models, from, mark, onCreated }: { repos: Repo[]; agents: Agent[]; models: Models; from?: Agent; mark: Mark; onCreated: (made: Where, notice: string) => void }) {
  // A plugin's name has a prefix that a file name can't hold, so the clone starts with the plain name.
  const [name, setName] = useState(from?.name ?? '')
  const [to, setTo] = useState('user')
  const [source, setSource] = useState(from ? keyOf(from) : '')
  const [tools, setTools] = useState<Tool[]>(from ? TOOLS.filter((t) => versionOf(from, t)) : ['Claude Code'])
  const [drafts, setDrafts] = useState<Record<Tool, Draft>>(() => (from ? startFrom(from) : blank()))
  const [touched, setTouched] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    mark('new', touched)
    return () => mark('new', false)
  }, [touched])

  function blank(): Record<Tool, Draft> {
    return { 'Claude Code': draftOf(), Codex: draftOf() }
  }
  // A pre-made agent fills the description, instructions, tool and model. The other tool gets the same text, without models that belong to one tool.
  function startFrom(a: Agent): Record<Tool, Draft> {
    const base = a.claude ?? a.codex
    return { 'Claude Code': a.claude ? draftOf(a.claude) : seedFrom(base), Codex: a.codex ? draftOf(a.codex) : seedFrom(base) }
  }
  const pick = (key: string) => {
    setTouched(true)
    setSource(key)
    const a = agents.find((x) => keyOf(x) === key)
    setDrafts(a ? startFrom(a) : blank())
    setTools(a ? (a.tool ? [toolOf(a)] : TOOLS.filter((t) => versionOf(a, t))) : ['Claude Code'])
    if (a?.scope === 'plugin' && !name) setName(a.name)
  }
  const chosen = agents.find((a) => keyOf(a) === source)
  const pointsAtPlugin = chosen?.scope === 'plugin' && tools.some((t) => drafts[t].instructions.includes('CLAUDE_PLUGIN_ROOT'))

  const create = async () => {
    setBusy(true)
    setError('')
    const where: Where = { scope: to === 'user' ? 'user' : 'project', repo: to === 'user' ? undefined : to, name }
    try {
      // One call for all tools: the server checks every version before writing any, so a refusal leaves nothing to retry around.
      await post('/api/agents/create', { ...where, versions: tools.map((t) => ({ tool: t, fields: fieldsOf(drafts[t]) })) })
      onCreated(where, where.scope === 'project' ? COPY.project : 'Created.')
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }
  const premade = (scope: Agent['scope']) => agents.filter((a) => a.scope === scope)

  return (
    <div className="grid gap-4">
      <h2 className="text-xl font-semibold">New agent</h2>
      <label className="grid gap-1 font-semibold">
        Start from
        <select value={source} onChange={(e) => pick(e.target.value)} className={input}>
          <option value="">Blank</option>
          <optgroup label="Built in">{premade('built-in').map((a) => <option key={keyOf(a)} value={keyOf(a)}>{a.name}</option>)}</optgroup>
          <optgroup label="Plugins">{premade('plugin').map((a) => <option key={keyOf(a)} value={keyOf(a)}>{fullName(a)}</option>)}</optgroup>
        </select>
      </label>
      {pointsAtPlugin && <p role="status" className="border-2 border-wait p-3 font-semibold">{COPY.clone}</p>}
      <label className="grid gap-1 font-semibold">
        Name <span className={hint}>Lowercase letters, digits, - and _. Both tools and the file names use it.</span>
        <input value={name} onChange={(e) => (setTouched(true), setName(e.target.value))} className={input} />
      </label>
      <label className="grid gap-1 font-semibold">
        Where
        <select value={to} onChange={(e) => (setTouched(true), setTo(e.target.value))} className={input}>
          <option value="user">Yours, for every project</option>
          {repos.map((r) => <option key={r.path} value={r.path}>Project {r.name}</option>)}
        </select>
      </label>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-1 font-semibold">Tools</legend>
        {TOOLS.map((t) => (
          <label key={t} className="flex items-center gap-1.5">
            <input type="checkbox" checked={tools.includes(t)} onChange={(e) => (setTouched(true), setTools(e.target.checked ? [...tools, t] : tools.filter((x) => x !== t)))} /> {t}
          </label>
        ))}
      </fieldset>
      {tools.map((t) => (
        <section key={t} className="grid gap-3 border-t border-rule pt-3" aria-label={`${t} version`}>
          <h3 className="text-lg font-semibold">{t}</h3>
          <Editor tool={t} draft={drafts[t]} set={(d) => (setTouched(true), setDrafts({ ...drafts, [t]: d }))} models={models[t] ?? []} />
        </section>
      ))}
      {error && <p role="alert" className="font-semibold text-stop">{error}</p>}
      <div><button onClick={create} disabled={busy || !name || !tools.length} className={primary}>Create</button></div>
    </div>
  )
}

function CodingRanking() {
  const [filter, setFilter] = useState('')
  const rows = codingRanking(filter)
  const cell = 'border-b border-rule px-2 py-2'
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <h2 className="text-xl font-semibold">Coding Agent Ranking</h2>
      <p className="text-sm text-ink-2">
        <a className="underline" href="https://artificialanalysis.ai/agents/coding-agents">Artificial Analysis Coding Agent Index v2.1</a>
        {' · '}16 Dec 2026 snapshot · {codingAgents.length} configurations
      </p>
      <p>Ranked by score out of 100. Cost and token counts are averages per coding task. Model suggestion weights do not affect this ranking.</p>
      <label className="flex flex-wrap items-center gap-2 font-semibold">
        Filter by agent or model
        <input type="search" className={input} value={filter} onChange={(e) => setFilter(e.target.value)} />
      </label>
      <div role="region" aria-label="Coding agent results" tabIndex={0} className="max-h-[65vh] overflow-auto">
        <table className="w-full text-right text-sm tabular-nums">
          <thead className="sticky top-0 bg-panel"><tr>
            <th scope="col" className={cell}>Rank</th>
            <th scope="col" className={`${cell} text-left`}>Agent and model</th>
            <th scope="col" className={cell}>Score</th>
            <th scope="col" className={cell}>Cost (USD)</th>
            <th scope="col" className={cell}>Total tokens</th>
            <th scope="col" className={cell}>Uncached input</th>
            <th scope="col" className={cell}>Cached input</th>
            <th scope="col" className={cell}>Output</th>
          </tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={row.rank} className="hover:bg-selected">
              <td className={cell}>{row.rank}</td>
              <th scope="row" className={`${cell} text-left`}>
                {row.model}<span className="block font-normal text-ink-2">{row.agent}</span>
              </th>
              <td className={`${cell} font-semibold text-accent`}>{row.score.toFixed(2)}</td>
              <td className={cell}>{row.usd === null ? '—' : row.usd.toFixed(3)}</td>
              <td className={cell}>{count(row.total)}</td>
              <td className={cell}>{count(row.total - row.cached - row.output)}</td>
              <td className={cell}>{count(row.cached)}</td>
              <td className={cell}>{count(row.output)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {!rows.length && <p role="status">No matching configurations.</p>}
    </div>
  )
}

export function AgentsView({ repos, onStart, waiting, onOpenRun, onOpenChat, report }: { repos: Repo[]; onStart: (agent: Where) => void; waiting: number; onOpenRun: (id: string) => void; onOpenChat: (log: string) => void; report?: string }) {
  const [version, setVersion] = useState(0)
  const { data, error } = useJson<Agent[]>(`/api/agents?v=${version}`)
  const { data: models } = useJson<Models>('/api/models')
  const { data: chats } = useJson<AgentChat[]>('/api/agents/chats', 10_000)
  const { data: runs } = useJson<Run[]>('/api/runs', 15_000)
  const { data: ratings } = useJson<Record<string, Rating>>('/api/ratings', 15_000)
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState(report ? 'reports' : '')
  const [from, setFrom] = useState<Agent>()
  const [notice, setNotice] = useState('')
  const [dirty, setDirty] = useState(new Set<string>())
  // Keeps the old list on screen while the one after a change loads.
  const last = useRef<Agent[]>(undefined)
  if (data) last.current = data
  const agents = last.current

  const mark: Mark = (key, on) => setDirty((before) => {
    if (before.has(key) === on) return before
    const next = new Set(before)
    if (on) next.add(key)
    else next.delete(key)
    return next
  })
  const go = (next: string, clone?: Agent) => {
    if (next === selected && (next !== 'new' || clone === from)) return
    if (dirty.size && !confirm('You have edits that are not saved. Leave without saving them?')) return
    setDirty(new Set())
    setNotice('')
    setFrom(clone)
    setSelected(next)
  }
  const changed = (message = '') => (setNotice(message), setVersion((v) => v + 1))

  if (!agents) return <p className="p-5 text-ink-2">{error ?? 'Reading your agents'}</p>
  const shown = agents.filter((a) => a.scope !== 'project' || !filter || a.repo === filter)
  const groups: [string, Agent[]][] = [
    ['Built in', shown.filter((a) => a.scope === 'built-in')],
    ['Yours', shown.filter((a) => a.scope === 'user')],
    ...repos.map((r): [string, Agent[]] => [r.name, shown.filter((a) => a.scope === 'project' && a.repo === r.path)]),
    ['Plugins', shown.filter((a) => a.scope === 'plugin')],
  ]
  const current = agents.find((a) => keyOf(a) === selected)
  const stats = (a: Agent) => statsOf(a, agents, runs ?? [], ratings ?? {}, chats ?? [])
  const lamp = (a: Agent) => stats(a).lamp

  return (
    <div className="grid min-h-0 grid-cols-1 lg:grid-cols-[380px_1fr]">
      <nav aria-label="Agents" className="border-b border-rule p-4 lg:overflow-y-auto lg:border-r lg:border-b-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold">Agents</h1>
          <button onClick={() => go('new')} className={`${primary} ml-auto`}>New agent</button>
        </div>
        <button onClick={() => go('reports')} aria-current={selected === 'reports'} className={`mt-3 flex w-full items-baseline gap-2 rounded-md px-2 py-1 text-left font-semibold ${selected === 'reports' ? 'bg-panel' : ''}`}>
          Reports {waiting > 0 && <span className="font-normal text-ink-2">{waiting} need you</span>}
        </button>
        <button onClick={() => go('coding-ranking')} aria-current={selected === 'coding-ranking'} className={`w-full rounded-md px-2 py-1 text-left font-semibold ${selected === 'coding-ranking' ? 'bg-panel' : ''}`}>
          Coding Agent Ranking
        </button>
        <label className="mt-3 flex items-center gap-2 font-semibold">
          Project
          <select value={filter} onChange={(e) => setFilter(e.target.value)} className={`${input} min-w-0 flex-1`}>
            <option value="">All projects</option>
            {repos.map((r) => <option key={r.path} value={r.path}>{r.name}</option>)}
          </select>
        </label>
        {error && <p role="alert" className="mt-2 text-stop">{error}</p>}
        {groups.map(([title, list]) => list.length > 0 && (
          <details key={title} open className="mt-3">
            <summary className="cursor-pointer font-semibold">{title} <span className="font-normal text-ink-2">{list.length}</span></summary>
            <ul>
              {list.map((a) => (
                <li key={keyOf(a)} className="border-t border-rule">
                  <button onClick={() => go(keyOf(a))} aria-current={keyOf(a) === selected} className={`flex w-full items-baseline gap-2 py-2 text-left ${keyOf(a) === selected ? 'bg-panel' : ''}`}>
                    <Lamp state={lamp(a)} label={LAMP_LABEL[lamp(a)]} />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{fullName(a)}</span>
                      <span className="block truncate text-sm text-ink-2">{(a.claude ?? a.codex)?.description}</span>
                      <span className="block text-sm text-ink-2">{[a.claude && 'Claude Code', a.codex && 'Codex', a.defaultIn?.length && 'default'].filter(Boolean).join(', ')}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </nav>
      <section className="min-w-0 p-5 lg:overflow-y-auto">
        {selected === 'reports' ? (
          <Reports initial={report} />
        ) : selected === 'coding-ranking' ? (
          <CodingRanking />
        ) : selected === 'new' ? (
          <NewAgent key={from ? keyOf(from) : 'blank'} repos={repos} agents={agents} models={models ?? { 'Claude Code': [], Codex: [] }} from={from} mark={mark}
            onCreated={(made, message) => {
              setDirty(new Set())
              setVersion((v) => v + 1)
              setFrom(undefined)
              setSelected(keyOf(made))
              setNotice(message)
            }} />
        ) : current ? (
          <Detail key={keyOf(current)} agent={current} agents={agents} repos={repos} models={models ?? { 'Claude Code': [], Codex: [] }} mark={mark} hasEdits={(tool) => dirty.has(tool)} notice={notice} stats={stats(current)} onChange={changed} onStart={onStart} onOpenRun={onOpenRun} onOpenChat={onOpenChat}
            onClone={(a) => go('new', a)} onInstalled={(made) => (setVersion((v) => v + 1), setSelected(keyOf(made)), setNotice(made.scope === 'project' ? COPY.project : 'Installed.'))} />
        ) : (
          <p className="text-ink-2">Pick an agent to see or edit it, or make a new one.</p>
        )}
      </section>
    </div>
  )
}
