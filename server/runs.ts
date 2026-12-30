import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { openTerminal, ptyReady, type Term } from './terminal.ts'
import { findings, parseOutcome, type Outcome } from './cards.ts'
import { OUTCOME_ASK } from './outcome.ts'
import { NO_HOOKS, REJECTED, failure, git, rev, worktrees } from './git.ts'
import { draftRevision } from './project.ts'
import { NAME, claudeDefinition, effortsFor, findAgent, withInstructions, type Where } from './agents.ts'
import { allSessions, claudeLimits, claudeStreamLimits, type Limits } from './sessions.ts'
import { claudePlanUsage, codexPlanUsage, findUsed, type PlanUsage, type Used } from './used.ts'
import { resultRevision, type Cost } from './observability/changes.ts'

export type Tool = 'Claude Code' | 'Codex'
export type Line = { kind: 'say' | 'tool' | 'error' | 'note'; text: string }
export type Run = {
  id: string
  tool: Tool
  repo: string
  project: string
  branch: string
  worktree: string
  base: string
  task: string
  // A profile or task suggestions drafted from the Projects page.
  draftProfile?: true
  draftRevision?: string
  model: string
  effort?: string
  used?: Used
  result?: string
  cost?: Cost
  investigation?: string
  verification?: string
  planUsage?: PlanUsage
  status: 'running' | 'waiting' | 'finished' | 'failed' | 'stopped'
  started: string
  ended: string
  // The command waiting for your approval, while status is "waiting".
  ask: string
  lines: Line[]
  // Set when the run carries out an order from another agent, and ask is set for a question.
  order?: { branch: string; ask: string }
  // The agent the run works as: <scope>/<name>, or plugin/<plugin>:<name>.
  agent?: string
  // Records from before agents named the template whose instructions went ahead of the task.
  template?: string
  // The ended run this one carried on from, as a fix or a Check of a review does.
  after?: string
  // When you first opened the run after it ended. Empty until then, and missing on older records, which count as opened.
  seen?: string
  // How each finding went, read from the run's own report when it ends.
  outcome?: Outcome[]
  // True when Claude Code refused some of its commands.
  refused?: boolean
  // A read-only run that checks a review's findings against the project as it is now.
  check?: boolean
  // A saved agent answering a read-only question in the checkout, without its own branch or worktree.
  trial?: true
  trialTokens?: number
  // True when the agent runs in a terminal you type into, and its output isn't kept in lines.
  interactive?: true
}

export type RunReport = Pick<Run, 'task' | 'project' | 'branch' | 'tool' | 'status' | 'started' | 'ended' | 'outcome' | 'seen' | 'worktree'> & {
  agent?: string
  model: string
  source: 'review.md' | 'Agent summary'
  markdown: string
  errors: string[]
  errorCount: number
  truncated: boolean
}

type Live = {
  runtimeTool?: (name: string) => unknown
  run: Run
  key: string
  // The run's record in the repo's .git/omni/runs, and when it was last written.
  file: string
  saved: number
  // A save held back by the 2-second limit, so the last lines still reach the record.
  pending?: NodeJS.Timeout
  // When the agent last printed something, and whether it has been warned about going quiet since.
  quietSince: number
  warned: boolean
  planUsage?: Promise<PlanUsage | null>
  child?: ChildProcess
  // The terminal of an interactive run. It stays after the run ends, so a reload shows the last screen.
  term?: Term
  stopping?: boolean
  listeners: Set<() => void>
  answer?: (allow: boolean) => void
}

// Each run is also saved to <repo>/.git/omni/runs/<id>.json, so a restart lists it again. Vite reloads this module when a server file changes, so the map and the quiet check live on globalThis.
const kept = globalThis as { omniRuns?: Map<string, Live>; omniQuiet?: NodeJS.Timeout }
const runs = (kept.omniRuns ??= new Map<string, Live>())
kept.omniQuiet ??= setInterval(() => checkQuiet(), 60_000).unref()
const INTERACTIVE_NOTES: Line[] = [
  { kind: 'note', text: "Interactive run: type in the terminal. Its output isn't kept in this log." },
  { kind: 'note', text: 'The agent may ask you to trust this folder. Answer in the terminal.' },
]
const STALL_MS = 10 * 60_000
const GATE = join(import.meta.dirname, 'gate.ts').replaceAll('\\', '/')
const WAIT_MS = 530_000

const short = (text: unknown, max = 200) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

// The Codex desktop app keeps its CLI in a folder per build instead of on PATH.
function codexBin() {
  if (process.env.OMNI_CODEX) return process.env.OMNI_CODEX
  const dir = join(process.env.LOCALAPPDATA ?? '', 'OpenAI', 'Codex', 'bin')
  const builds = existsSync(dir) ? readdirSync(dir).map((b) => join(dir, b, 'codex.exe')).filter(existsSync) : []
  return builds.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? 'codex'
}

// An agent's part of the command: Claude Code takes its definition as a file, and Codex takes the effort as a setting.
// agents is --agents' value: a file for -p runs, the JSON itself for a terminal, since claude reads the file only with -p.
type AgentArgs = { agents?: string; agentName?: string; effort?: string }

export function command(tool: Tool, model: string, readOnly = false, extra: AgentArgs = {}): [string, string[]] {
  if (readOnly) {
    // --restricted skips your settings and hooks, and --tools leaves only the three reading tools.
    if (tool === 'Codex') return [codexBin(), ['exec', '--json', '-s', 'read-only', ...(extra.effort ? ['-c', `model_reasoning_effort=${extra.effort}`] : []), ...(model ? ['-m', model] : []), '-']]
    return [process.env.OMNI_CLAUDE ?? 'claude', ['-p', '--output-format', 'stream-json', '--verbose', '--restricted', '--tools', 'Read,Grep,Glob', '--strict-mcp-config', ...(extra.effort ? ['--effort', extra.effort] : []), ...(model ? ['--model', model] : [])]]
  }
  if (tool === 'Codex') {
    // Network off, so a Codex agent can't push. Its sandbox also keeps .git read-only, so its work stays uncommitted for review.
    return [codexBin(), ['exec', '--json', '-s', 'workspace-write', '-c', 'sandbox_workspace_write.network_access=false', ...(extra.effort ? ['-c', `model_reasoning_effort=${extra.effort}`] : []), ...(model ? ['-m', model] : []), '-']]
  }
  return [process.env.OMNI_CLAUDE ?? 'claude', ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--allowedTools', ...COMMITS, '--settings', JSON.stringify(GATE_SETTINGS), ...claudeAgentArgs(model, extra)]]
}

const GATE_SETTINGS = { hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell|mcp__.*', hooks: [{ type: 'command', command: `node "${GATE}"`, timeout: 600 }] }] } }
// Committing only touches the run's own branch, and the review needs commits to show.
const COMMITS = ['Bash(git add:*)', 'Bash(git commit:*)', 'PowerShell(git add:*)', 'PowerShell(git commit:*)']
const claudeAgentArgs = (model: string, extra: AgentArgs) => [...(extra.agents ? ['--agents', extra.agents] : []), ...(extra.agentName ? ['--agent', extra.agentName] : []), ...(extra.effort ? ['--effort', extra.effort] : []), ...(model ? ['--model', model] : [])]

// The command for a run in a terminal. The task goes after --, so one that starts with a dash isn't read as a flag.
export function interactiveCommand(tool: Tool, model: string, task: string, extra: AgentArgs & { settingsFile?: string } = {}): [string, string[]] {
  if (tool === 'Codex') return [codexBin(), ['-s', 'workspace-write', '-a', 'never', '-c', 'sandbox_workspace_write.network_access=false', ...(extra.effort ? ['-c', `model_reasoning_effort=${extra.effort}`] : []), ...(model ? ['-m', model] : []), '--', task]]
  return [process.env.OMNI_CLAUDE ?? 'claude', ['--permission-mode', 'acceptEdits', '--allowedTools', ...COMMITS, ...(extra.settingsFile ? ['--settings', extra.settingsFile] : []), ...claudeAgentArgs(model, extra), '--', task]]
}

// Turns one line of a tool's JSON output into what the app shows. Lines it doesn't know are skipped.
export function describe(tool: Tool, line: string): Line[] {
  // This runs in a stream handler, where a throw stops the whole server, so any line it can't read becomes a note.
  try {
    return linesOf(tool, JSON.parse(line))
  } catch {
    return line.trim() ? [{ kind: 'note', text: short(line) }] : []
  }
}

function linesOf(tool: Tool, e: any): Line[] {
  if (tool === 'Codex') {
    const item = e.item ?? {}
    if (e.type === 'item.completed' && item.type === 'agent_message') return [{ kind: 'say', text: item.text }]
    if (e.type === 'item.completed' && item.type === 'command_execution') {
      const failed = item.exit_code !== 0 && item.exit_code != null
      return [{ kind: failed ? 'error' : 'tool', text: `${short(item.command)}${failed ? `, exit code ${item.exit_code}` : ''}` }]
    }
    if (e.type === 'item.completed' && item.type === 'file_change') return [{ kind: 'tool', text: `Changed ${(item.changes ?? []).map((c: any) => c.path).join(', ')}` }]
    if (e.type === 'turn.failed' || e.type === 'error') return [{ kind: 'error', text: short(e.error?.message ?? e.message, 600) }]
    return []
  }
  if (e.type === 'system' && e.subtype === 'init') {
    const reads = Array.isArray(e.tools) && e.tools.every((t: string) => ['Read', 'Grep', 'Glob'].includes(t))
    return [{ kind: 'note', text: `Started ${e.model}, ${reads ? 'can only read' : 'edits allowed in this worktree'}` }]
  }
  if (e.type === 'assistant') {
    return (e.message?.content ?? []).flatMap((c: any): Line[] => {
      if (c.type === 'text' && c.text.trim()) return [{ kind: 'say', text: c.text }]
      if (c.type === 'tool_use') return [{ kind: 'tool', text: `${c.name}: ${short(c.input?.command ?? c.input?.file_path ?? c.input?.pattern ?? c.input?.description ?? JSON.stringify(c.input))}` }]
      return []
    })
  }
  if (e.type === 'user') {
    return (e.message?.content ?? []).flatMap((c: any): Line[] => (c.type === 'tool_result' && c.is_error ? [{ kind: 'error', text: short(Array.isArray(c.content) ? c.content.map((x: any) => x.text).join(' ') : c.content) }] : []))
  }
  if (e.type === 'result') {
    const out: Line[] = [{ kind: e.is_error ? 'error' : 'note', text: `Done after ${e.num_turns} turns${e.total_cost_usd ? `, about $${e.total_cost_usd.toFixed(2)} at API prices` : ''}` }]
    const refused = (e.permission_denials ?? []).map((d: any) => short(d.tool_input?.command ?? d.tool_name, 80))
    if (refused.length) out.push({ kind: 'error', text: `Refused by your Claude Code permission rules: ${refused.join('; ')}` })
    return out
  }
  return []
}

// <repo>/.git/omni/runs. A linked worktree's or submodule's .git is a file naming its real git folder.
function runsDir(repo: string) {
  const dotGit = join(repo, '.git')
  let dir = dotGit
  try {
    if (!statSync(dotGit).isDirectory()) dir = resolve(repo, /^gitdir: (.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1].trim() ?? '.git')
  } catch {}
  return join(dir, 'omni', 'runs')
}

function save(live: Live) {
  clearTimeout(live.pending)
  live.pending = undefined
  live.saved = Date.now()
  try {
    mkdirSync(dirname(live.file), { recursive: true })
    // The server's process id, so another copy of the app leaves a run alone while that server still has it.
    writeFileSync(live.file, JSON.stringify({ ...live.run, server: process.pid }))
  } catch {
    // A read-only .git only costs the record. The run carries on.
  }
}

function update(live: Live, change: Partial<Run> = {}, ...lines: Line[]) {
  if (!lines.length && !Object.keys(change).length) return
  Object.assign(live.run, change)
  live.run.lines.push(...lines)
  if (change.status || change.used || Date.now() - live.saved > 2000) save(live)
  else live.pending ??= setTimeout(() => save(live), 2000 - (Date.now() - live.saved)).unref()
  for (const listener of live.listeners) listener()
}

const STATUSES: Run['status'][] = ['running', 'waiting', 'finished', 'failed', 'stopped']

// shortcut: a reused process id keeps a dead server's run hidden until that process ends too, store a start time with it if that bites.
function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

// Adds runs saved by an earlier server. Ones already listed are left alone, so calling it on every poll is cheap. A run another live server is still working on waits until that server ends it.
export async function loadRuns(repos: string[]) {
  const unknownModel: Live[] = []
  for (const repo of repos) {
    const dir = runsDir(repo)
    const found: Live[] = []
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const id = name.slice(0, -'.json'.length)
      if (!name.endsWith('.json') || runs.has(id)) continue
      let record: Run & { server?: number }
      try {
        record = JSON.parse(await readFile(join(dir, name), 'utf8'))
      } catch {
        continue
      }
      const { server, ...run } = record ?? ({} as typeof record)
      // A hand-edited record mustn't break the list, so the fields the app sorts and calls git with are checked.
      if (run.id !== id || !Array.isArray(run.lines) || !STATUSES.includes(run.status) || ![run.started, run.repo, run.worktree, run.branch, run.base].every((v) => typeof v === 'string')) continue
      if ((run.status === 'running' || run.status === 'waiting') && typeof server === 'number' && alive(server)) continue
      // Older profile drafts only recorded the prefilled task.
      if (typeof run.task === 'string' && run.task.startsWith('Review the project first. Then write .omni/project.md in exactly this shape:')) run.draftProfile = true
      found.push({ run, key: randomBytes(16).toString('hex'), file: join(dir, name), saved: 0, quietSince: 0, warned: true, listeners: new Set() })
    }
    for (const live of found.sort((a, b) => String(a.run.started).localeCompare(String(b.run.started)))) {
      runs.set(live.run.id, live)
      if (live.run.status === 'running' || live.run.status === 'waiting') {
        update(live, { status: 'stopped', ask: '' }, { kind: 'note', text: "The server restarted during this run, so its later output isn't shown. Review its branch." })
      }
      if (live.run.ended && !live.run.used && !live.run.trial) unknownModel.push(live)
    }
  }
  // Runs that ended before usage was recorded get it from the session logs, as a run that ends now does.
  if (unknownModel.length) {
    void allSessions()
      .then((sessions) => {
        for (const live of unknownModel) if (runs.get(live.run.id) === live) update(live, { used: findUsed(live.run, sessions) })
      })
      .catch(() => {})
  }
}

export function checkQuiet(now = Date.now()) {
  for (const live of runs.values()) {
    if (live.run.status !== 'running' || live.warned || now - live.quietSince < STALL_MS) continue
    live.warned = true
    update(live, {}, { kind: 'note', text: "No output for 10 minutes. A tool that can't reach its API waits silently, so use Stop if this goes on." })
  }
}

const slug = (task: string) => task.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32).replace(/-$/, '') || 'task'

type StartOptions = {
  tool: string
  revision?: string
  budget?: number
  investigation?: string
  runtimeTool?: (name: string) => unknown
  task: string
  model?: string
  effort?: string
  baseRef?: string
  // An existing branch to work on, and the commit to start it from when it doesn't exist here yet.
  branch?: string
  from?: string
  // Where the agent runs, when that isn't the worktree.
  cwd?: string
  // A question (order.ask set) always runs read-only.
  order?: Run['order']
  // The agent to run as. The server reads its definition again itself, from the folders it knows.
  agent?: Where
  // Where user-level agents and session logs are looked for, for tests.
  home?: string
  // An ended run whose folder and branch this run carries on in, such as fixing what a review found.
  after?: unknown
  // Only reads: a Check of a review runs this way, in the project's own checkout.
  readOnly?: boolean
  trial?: true
  // Runs the agent in a terminal you type into.
  interactive?: boolean
  draftProfile?: true
  // Awaited when the agent exits, before the run's status changes.
  onEnd?: (run: Run) => Promise<void | string>
}

// cmd replaces the tool's command, for tests. A function gets the real command and returns the one to run.
export async function startRun(repo: string, opts: StartOptions, api: string, cmd?: [string, string[]] | ((real: [string, string[]]) => [string, string[]])) {
  const { tool, order, agent } = opts
  if (opts.trial && (!agent || !opts.readOnly || typeof opts.task !== 'string' || !opts.task.trim() || order || opts.interactive || opts.after || opts.branch || opts.baseRef || opts.draftProfile))
    throw new Error('A trial needs a saved agent and a read-only question without a branch or follow-up.')
  // An agent's instructions can be the whole job, so a run with an agent may leave the task out. The name starts the branch name too.
  const task = (opts.task?.trim() || !agent) ? opts.task : `Work as ${agent.name}. Do what your instructions describe.`
  if (tool !== 'Claude Code' && tool !== 'Codex') throw new Error('Pick Claude Code or Codex.')
  if (agent?.scope === 'project' && agent.repo !== repo) throw new Error('That agent belongs to another project.')
  const version = agent && (await findAgent(agent, opts.home))[tool === 'Codex' ? 'codex' : 'claude']
  if (agent && !version) throw new Error(`This agent has no ${tool} version.`)
  if (version?.launchHint) throw new Error(version.launchHint)
  // Claude Code gets the name as a command-line argument, and a name read from someone else's file could look like a flag.
  if (agent && tool === 'Claude Code' && (!NAME.test(agent.name) || (agent.scope === 'plugin' && !/^[\w][\w.-]*$/.test(agent.plugin ?? '')))) throw new Error("This agent's name has characters Omni won't pass to Claude Code. Use lowercase letters, digits, - and _.")
  if (version && !version.readable) throw new Error(`${version.file} couldn't be read, so this agent can't run.`)
  // Codex has no --agent, so it gets the instructions ahead of the task, and the model and effort the agent names. Claude Code gets the agent as a file.
  const asCodex = tool === 'Codex' && version
  const model = opts.model || (asCodex || opts.trial ? version?.model ?? '' : '')
  const effort = opts.effort || version?.effort || ''
  const researcher = agent?.scope === 'built-in' && agent.name === 'researcher'
  const input = (asCodex || researcher || opts.trial) && task ? withInstructions(version!.instructions, task) : task
  if (!task?.trim() || input.length > 20_000) throw new Error(`Describe the task, in under 20,000 characters${asCodex ? ' with the instructions of the agent' : ''}.`)
  // A model name goes on the command line, so it can't look like a flag.
  if (!/^[\w.:/-]*$/.test(model) || model.startsWith('-')) throw new Error('That model name has characters a model name never has.')
  if (effort && !effortsFor(tool).includes(effort)) throw new Error(`That effort isn't one Omni passes to ${tool}.`)
  if (opts.baseRef && (opts.after || opts.branch || order)) throw new Error('Pick one starting branch for this run.')
  let baseRefCommit = ''
  if (opts.baseRef) {
    if (!(opts.baseRef.startsWith('refs/heads/') || opts.baseRef.startsWith('refs/remotes/')) || opts.baseRef.endsWith('/HEAD')) throw new Error('Pick a branch in this project.')
    baseRefCommit = await git(repo, 'show-ref', '--verify', '--hash', opts.baseRef).catch(() => '')
    if (!baseRefCommit) throw new Error('That branch is not in this project.')
  }

  if (opts.interactive) {
    if (order || opts.readOnly || researcher) throw new Error("An interactive run can't carry an order or only read.")
    // Before the worktree exists, so a pty that won't load leaves no folder and no record.
    await ptyReady()
  }

  // Saved records outlive the server, so a new id is checked against them too.
  let id: string
  do id = randomBytes(3).toString('hex')
  while (runs.has(id) || existsSync(join(runsDir(repo), `${id}.json`)))
  // A plugin agent is already known to Claude Code by its prefixed name. Any other is passed in a file, which covers one a fresh worktree doesn't have yet.
  const extra: AgentArgs = { effort: tool === 'Codex' || opts.effort || opts.trial ? effort : '' }
  const notes: Line[] = []
  if (agent && version && tool === 'Claude Code' && !researcher && !opts.trial) {
    if (agent.scope === 'plugin') extra.agentName = `${agent.plugin}:${agent.name}`
    else {
      const { def, leftOut } = await claudeDefinition(version)
      if (opts.effort) def.effort = effort
      extra.agentName = agent.name
      const agents = JSON.stringify({ [agent.name]: def })
      // shortcut: Windows caps a command line at 32,767 chars, so a very long agent fails an interactive run; a --plugin-dir could carry it then.
      if (opts.interactive) extra.agents = agents
      else {
        extra.agents = join(runsDir(repo), `${id}-agent.json`)
        mkdirSync(dirname(extra.agents), { recursive: true })
        writeFileSync(extra.agents, agents)
      }
      if (leftOut.length) notes.push({ kind: 'note', text: `Left out of this run, so it can differ from a chat: ${leftOut.join(', ')}. The run keeps its own permission mode and push gate.` })
    }
  }

  let base, branch, worktree
  if (opts.trial) {
    base = branch = worktree = ''
  } else if (opts.after) {
    const { run: prev } = worktreeRun(opts.after)
    if (prev.repo !== repo) throw new Error('That run is in another project.')
    if (prev.investigation) throw new Error('Use Observability to prepare and verify an isolated candidate.')
    // An order run's work goes back with its report, and a follow-up without the order would leave work unreported.
    if (prev.order) throw new Error('That run carries out an order. Send it back instead.')
    // A read-only run works in the project's checkout, so the earlier run's folder only has to exist for one that edits.
    if (!opts.readOnly && !existsSync(prev.worktree)) throw new Error("That run's folder has been removed.")
    if (!opts.readOnly && (await working(repo, prev.worktree))) throw new Error('A run is still working in this folder. Stop it first.')
    // The earlier run's base, so Review shows both runs' changes together.
    ;({ base, branch, worktree } = prev)
  } else if (opts.branch) {
    branch = opts.branch
    base = await git(repo, 'rev-parse', '--verify', `${opts.from ?? branch}^{commit}`)
    // claude/a-b and claude/a/b share a folder name, so a branch that finds it taken gets one named with a hash of the branch too.
    const name = `${repo}.worktrees/${branch.replaceAll('/', '-')}`
    const folders = [name, `${name}-${createHash('sha1').update(branch).digest('hex').slice(0, 6)}`]
    // An earlier run on this branch leaves its folder, which is used again.
    let held = ''
    for (const f of folders) if (!held && existsSync(f) && (await git(f, 'branch', '--show-current').catch(() => '')) === branch) held = f
    worktree = held || (folders.find((f) => !existsSync(f)) ?? folders[1])
    // An existing branch is never reset, so its local commits can't be lost.
    if (!held) await git(repo, ...NO_HOOKS, 'worktree', 'add', ...((await rev(repo, `refs/heads/${branch}`)) ? [worktree, branch] : ['-b', branch, worktree, base]))
    // Fast-forward only: picks up what was pushed since, and fails rather than drop a local commit.
    await git(worktree, ...NO_HOOKS, 'merge', '--ff-only', '-q', base)
  } else {
    base = opts.revision ?? (opts.baseRef ? baseRefCommit : await git(repo, 'rev-parse', '--verify', 'HEAD').catch(() => ''))
    if (!base) throw new Error(opts.baseRef ? 'That branch is not in this project.' : 'This repo has no commits yet, so there is nothing to branch from.')
    const name = `${slug(task)}-${id}`
    branch = `omni/${name}`
    worktree = `${repo}.worktrees/${name}`
    await git(repo, ...(opts.revision ? NO_HOOKS : []), 'worktree', 'add', '-b', branch, worktree, base)
  }

  // claude -p uses an API key over your subscription whenever one is set.
  const apiKey = Boolean(process.env.ANTHROPIC_API_KEY)
  const trackClaudePlan = tool === 'Claude Code' && !apiKey
  const claudeBefore = trackClaudePlan ? await claudeLimits(opts.home) : null
  const claudeReadings: Limits[] = []
  const bills: Line[] = tool === 'Claude Code' ? [{ kind: 'note', text: apiKey ? 'Bills your API key, because ANTHROPIC_API_KEY is set.' : 'Uses your Claude Code login.' }] : []
  const run: Run = { id, tool, repo, project: basename(repo), branch, worktree, base, task, model, effort, status: 'running', started: new Date().toISOString(), ended: '', ask: '', lines: [...notes, ...bills, ...(opts.interactive ? INTERACTIVE_NOTES : [])], order, seen: '', ...(opts.after ? { after: String(opts.after) } : {}), ...(opts.interactive ? { interactive: true as const } : {}), agent: agent && (agent.scope === 'plugin' ? `plugin/${agent.plugin}:${agent.name}` : `${agent.scope}/${agent.name}`) }
  if (opts.trial) run.trial = true
  else if (opts.readOnly) run.check = true
  if (opts.draftProfile) run.draftProfile = true
  if (opts.investigation) run.investigation = opts.investigation
  const live: Live = { run, key: randomBytes(16).toString('hex'), file: join(runsDir(repo), `${id}.json`), saved: 0, quietSince: Date.now(), warned: false, listeners: new Set() }
  runs.set(id, live)
  live.runtimeTool = opts.runtimeTool
  save(live)

  // The agent gets a key that can only ask for approval. Approving needs the page's token, which it isn't given,
  // though any program on this PC can read it from the page, so an agent allowed to run curl could approve itself.
  const env: NodeJS.ProcessEnv = { ...process.env, ...(process.env.OMNI_PROXY && { ANTHROPIC_BASE_URL: process.env.OMNI_PROXY }), OMNI_API: api, OMNI_RUN: id, OMNI_ASK_KEY: live.key }
  for (const name of Object.keys(env)) if (/^OMNI_GRAFANA_/i.test(name)) delete env[name]

  async function finish(code: number | null, stderr: string) {
    live.answer?.(false)
    const status = live.stopping ? 'stopped' : code === 0 ? 'finished' : 'failed'
    const tail: Line[] = status === 'failed' && stderr.trim() ? [{ kind: 'error', text: short(stderr, 1500) }] : []
    const ended = new Date().toISOString()
    if (!run.check && !run.order && !run.trial) live.run.result = await resultRevision(run.worktree).catch(() => undefined)
    const claudeAfter = trackClaudePlan ? await claudeLimits(opts.home) : null
    const planUsage = trackClaudePlan && claudePlanUsage({ started: run.started, ended }, claudeBefore, claudeAfter, claudeReadings)
    try {
      const revision = await opts.onEnd?.({ ...live.run, status, ended })
      if (run.draftProfile && revision) live.run.draftRevision = revision
    } catch (e) {
      tail.push({ kind: 'error', text: `After the run: ${short((e as Error).message, 1500)}` })
    }
    const said = live.run.lines.filter((l) => l.kind === 'say').map((l) => l.text).join('\n')
    const outcome = parseOutcome(said)
    const refused = live.run.lines.some((l) => l.text.startsWith('Refused by your Claude Code permission rules'))
    update(live, { status, ended, ask: '', ...(planUsage && { planUsage }), ...(outcome.length && { outcome }), ...(refused && { refused }) }, ...tail)
    if (run.trial) return
    void allSessions(opts.home)
      .then((sessions) => {
        if (runs.get(run.id) === live) update(live, { used: findUsed(run, sessions) })
      })
      .catch(() => {})
  }

  if (opts.interactive) {
    const settingsFile = tool === 'Claude Code' ? join(runsDir(repo), `${id}-settings.json`) : undefined
    // Codex's agent instructions already go ahead of the task in input.
    const real = interactiveCommand(tool, model, input, { ...extra, settingsFile })
    const [bin, args] = typeof cmd === 'function' ? cmd(real) : (cmd ?? real)
    try {
      // Inside the try, so a write that fails ends the run as failed and no Claude starts without the gate.
      if (settingsFile) writeFileSync(settingsFile, JSON.stringify(GATE_SETTINGS))
      // shortcut: a .cmd/.bat shim (OMNI_CLAUDE, OMNI_CODEX) goes through cmd.exe, so & | %VAR% in the task are interpreted and 8,191 chars is the limit; Windows also caps a command line at 32,767 chars, so a 20,000-char task full of quotes ends the run as failed. Pass the task on stdin or in a file if that bites.
      live.term = await openTerminal(bin, args, { cwd: opts.cwd ?? worktree, env })
    } catch (e) {
      // The run is already listed, so it ends as failed instead of staying "running" with nothing behind it.
      update(live, {}, { kind: 'error', text: `Couldn't start ${bin}: ${(e as Error).message}` })
      void finish(null, '')
      return run
    }
    live.term.onData(() => {
      live.quietSince = Date.now()
      live.warned = false
    })
    live.term.onExit((code) => void finish(code, ''))
    return run
  }

  const real = command(tool, model, Boolean(order?.ask || opts.readOnly || researcher), extra)
  if (opts.trial) {
    // Only the saved instructions reach the prompt. Never load an agent's hooks or permission mode.
    if (tool === 'Codex') real[1].splice(1, 0, '--ephemeral', '--ignore-user-config', '--ignore-rules')
    else real[1].push('--no-session-persistence')
  }
  if (tool === 'Claude Code' && opts.investigation && !opts.readOnly)
    real[1].push('--restricted', '--strict-mcp-config', '--tools', 'Read,Grep,Glob,Edit,Write')
  if (tool === 'Claude Code' && opts.budget) real[1].push('--max-budget-usd', String(opts.budget))
  const [bin, args] = typeof cmd === 'function' ? cmd(real) : (cmd ?? real)
  const child = spawn(bin, args, { cwd: opts.trial ? repo : opts.cwd ?? worktree, env, windowsHide: true, detached: process.platform !== 'win32' })
  live.child = child
  // If the tool never started, writing the task fails too, and the error event already reports why.
  child.stdin.on('error', () => {})
  child.stdin.end(input)
  createInterface({ input: child.stdout }).on('line', (line) => {
    live.quietSince = Date.now()
    live.warned = false
    if (trackClaudePlan && line.includes('"rate_limit_event"')) {
      const reading = claudeStreamLimits(line, new Date(live.quietSince).toISOString())
      if (reading) claudeReadings.push(reading)
    }
    if (run.trial || (tool === 'Claude Code' && line.includes('"total_cost_usd"'))) {
      try {
        const event = JSON.parse(line)
        if (run.trial && event.type === (tool === 'Codex' ? 'turn.completed' : 'result')) {
          const u = event.usage
          const values = [u?.input_tokens, u?.output_tokens, u?.cache_read_input_tokens ?? 0, u?.cache_creation_input_tokens ?? 0]
          if (values.every((n) => Number.isSafeInteger(n) && n >= 0)) run.trialTokens = values.reduce((a, b) => a + b, 0)
        }
        if (event.type === 'result' && Number.isFinite(event.total_cost_usd) && event.total_cost_usd >= 0)
          live.run.cost = { usd: event.total_cost_usd, kind: 'estimated' }
      } catch {}
    }
    update(live, {}, ...describe(tool, line))
  })
  let stderr = ''
  child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-2000)))
  // The close event follows, which ends the run, so an order gets its report even then.
  child.on('error', (e) => update(live, {}, { kind: 'error', text: `Couldn't start ${bin}: ${e.message}` }))
  child.on('close', (code) => void finish(code, stderr))
  return run
}

const active = (r: { status?: unknown }) => r.status === 'running' || r.status === 'waiting'

async function working(repo: string, worktree: string) {
  if ([...runs.values()].some(({ run: r }) => r.worktree === worktree && active(r))) return true
  // loadRuns leaves out runs another live copy of the app is working on, so their records are checked here.
  const dir = runsDir(repo)
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const r = await readFile(join(dir, name), 'utf8').then(JSON.parse).catch(() => null)
    if (r?.worktree === worktree && active(r) && typeof r.server === 'number' && r.server !== process.pid && alive(r.server)) return true
  }
  return false
}

function find(id: unknown) {
  const live = runs.get(String(id))
  if (!live) throw Object.assign(new Error('No such run.'), { status: 404 })
  return live
}

function worktreeRun(id: unknown) {
  const live = find(id)
  if (live.run.trial) throw new Error('A read-only trial has no worktree.')
  return live
}

export const listRuns = () => [...runs.values()].map(({ run }) => ({ ...run, lines: [] })).sort((a, b) => b.started.localeCompare(a.started))
export const getRun = (id: unknown) => find(id).run
export function runtimeTool(id: unknown, key: unknown, name: string) {
  const live = find(id)
  if (!live.runtimeTool || !active(live.run) || key !== live.key || !key) throw Object.assign(new Error('Runtime tool access denied.'), { status: 403 })
  return live.runtimeTool(name)
}

export function recordVerification(id: string, verification: string) {
  const live = find(id)
  update(live, { verification })
  save(live)
}

export async function runPlanUsage(id: unknown) {
  const live = find(id)
  const { run } = live
  if (!run.ended) return null
  if (run.tool !== 'Codex') return run.planUsage ?? null
  // Give a newly ended run another chance if its final log hasn't reached disk yet.
  if (Date.now() - Date.parse(run.ended) < 60_000) return codexPlanUsage(run, await allSessions())
  live.planUsage ??= allSessions().then((sessions) => codexPlanUsage(run, sessions)).catch((error) => {
    live.planUsage = undefined
    throw error
  })
  return live.planUsage
}

export function getTerm(id: unknown) {
  const { term } = find(id)
  if (!term) throw Object.assign(new Error('That run has no terminal.'), { status: 404 })
  return term
}

export function stopRun(id: unknown) {
  const live = find(id)
  if (live.term) {
    if (live.run.status === 'running' || live.run.status === 'waiting') {
      live.stopping = true
      live.term.kill()
    }
    return live.run
  }
  const pid = live.child?.pid
  // A child ended by a signal keeps exitCode null and sets signalCode instead.
  if (!pid || live.child?.exitCode !== null || live.child.signalCode !== null) return live.run
  live.stopping = true
  // The agent starts its own processes, so the whole tree goes.
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {})
  else {
    try {
      process.kill(-pid, 'SIGTERM')
    } catch (e) {
      // A second Stop can land after the group is gone but before the exit event.
      if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e
    }
  }
  return live.run
}

// Called by the gate hook. Resolves when you click, or refuses after about 9 minutes.
export function askRun(id: unknown, key: unknown, command: unknown) {
  const live = find(id)
  if (key !== live.key) throw Object.assign(new Error('Wrong key for this run.'), { status: 403 })
  live.answer?.(false)
  update(live, { status: 'waiting', ask: short(command, 500) })
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => live.answer?.(false), WAIT_MS)
    live.answer = (allow) => {
      clearTimeout(timer)
      live.answer = undefined
      if (live.run.status === 'waiting') update(live, { status: 'running', ask: '' }, { kind: 'note', text: allow ? 'You allowed the push.' : 'The push was refused.' })
      resolve(allow)
    }
  })
}

export function answerRun(id: unknown, allow: boolean) {
  const live = find(id)
  if (!live.answer) throw new Error('This run isn’t waiting for an answer.')
  live.answer(allow)
  return live.run
}

export function watchRun(id: unknown, listener: () => void) {
  const live = find(id)
  live.listeners.add(listener)
  return { run: live.run, stop: () => live.listeners.delete(listener) }
}

const MAX_DIFF = 60_000

// Whether the run's branch would merge into the main checkout's branch, without touching either. Null when the checkout is detached or the check can't run.
async function mergeCheck(run: Run) {
  const into = await git(run.repo, 'branch', '--show-current').catch(() => '')
  if (!into) return null
  // Exit code 1 means conflicts, and stdout then lists them after the tree id.
  const out: string | null = await git(run.repo, 'merge-tree', '--write-tree', '--name-only', '--no-messages', into, run.branch).catch((e) => (e.code === 1 ? String(e.stdout) : null))
  // A real merge always prints the tree id, and a branch with no commits yet also exits 1, with nothing on stdout.
  return out?.trim() ? { into, conflicts: out.trim().split('\n').slice(1).filter(Boolean) } : null
}

// Codex can't commit, so the files it adds, such as a reviewer's review.md, are untracked, and plain git diff leaves them out.
// review.md is left out, since Review shows it on its own as the findings.
async function untracked(worktree: string) {
  // -z, so names with non-ASCII letters or spaces come out as they are, not C-quoted.
  const files = (await git(worktree, 'ls-files', '-z', '--others', '--exclude-standard').catch(() => '')).split('\0').filter((f) => f && f !== 'review.md')
  // shortcut: the first 20 new files, enough for an agent's report and a few new sources; list the rest if runs add more.
  // --no-index exits 1 when the files differ, which they always do here, so the diff is in the error's stdout.
  const diffs = await Promise.all(files.slice(0, 20).map((f) => git(worktree, 'diff', '--no-index', '--no-ext-diff', '--no-color', '--', '/dev/null', f).catch((e) => String(e.stdout ?? '').trimEnd())))
  return diffs.filter(Boolean).join('\n')
}

const DOC = /\.(md|mdx|markdown|rst|adoc)$/i

// The files a docs-only run still has to commit or push, for you to approve. Empty when it changed anything else or nothing is left to do.
// Profile and task drafts are shared from the checkout they are copied into, not from their own branch.
async function docsToApprove(run: Run) {
  if (run.order || run.investigation || run.draftProfile) return []
  const [changed, added, status, remote] = await Promise.all([
    // --no-renames, so a code file renamed to .md still shows up as code.
    git(run.worktree, 'diff', '--name-only', '--no-renames', '-z', run.base),
    git(run.worktree, 'ls-files', '-z', '--others', '--exclude-standard'),
    git(run.worktree, 'status', '--porcelain', '--', '.', ':!review.md'),
    git(run.repo, 'remote'),
  ])
  const files = [...new Set(`${changed}\0${added}`.split('\0').filter((f) => f && f !== 'review.md'))]
  if (!files.every((f) => DOC.test(f))) return []
  const unpushed = remote ? Number(await git(run.repo, 'rev-list', '--count', `${run.base}..${run.branch}`, '--not', '--remotes')) : 0
  return status || unpushed ? files : []
}

// Your click on Commit and push is the approval, so the push gate isn't asked. The commit leaves review.md out, as the fix task does.
export async function commitAndPush(id: unknown) {
  const { run } = worktreeRun(id)
  if (run.investigation) throw new Error('Review the verified candidate in Observability and merge manually.')
  if (run.order) throw new Error('That run carries out an order. Send it back instead.')
  if (await working(run.repo, run.worktree)) throw new Error('A run is still working in this folder. Stop it first.')
  if (!existsSync(run.worktree)) throw new Error("That run's folder has been removed.")
  // A Check only reads, so the message comes from the newest run in this folder that did the work.
  const worker = [...runs.values()].map((l) => l.run).filter((r) => r.worktree === run.worktree && !r.check && !r.order).sort((a, b) => b.started.localeCompare(a.started))[0] ?? run
  const line = worker.task.split('\n').find((l) => l.trim())?.trim().slice(0, 200) ?? 'Work from OmniCodeSpace'
  const as = worker.agent ? ` as ${worker.agent.replace(/^[^/]+\//, '')}` : ''
  const unchanged = worker.result?.startsWith('tree-') && worker.result === await resultRevision(worker.worktree).catch(() => '')
  // No hooks: a branch can track its own hooks folder, and an agent wrote this branch.
  await git(run.worktree, ...NO_HOOKS, 'add', '-A', '--', '.', ':!review.md')
  // Unstages a review.md the agent or you staged earlier, and keeps the file itself.
  await git(run.worktree, 'reset', '-q', '--', 'review.md')
  const committed = Boolean(await git(run.worktree, 'diff', '--cached', '--name-only'))
  if (committed) await git(run.worktree, ...NO_HOOKS, 'commit', '-q', '-m', line, '-m', `Agent: ${worker.tool}${as}, committed from OmniCodeSpace\nWhy: ${line}`)
  if (committed && unchanged && !(await git(worker.worktree, 'status', '--porcelain'))) {
    const live = find(worker.id)
    update(live, { result: await rev(worker.worktree, 'HEAD') })
    save(live)
  }
  const saved = committed ? 'Committed. ' : ''
  if (!(await git(run.repo, 'remote'))) return { committed, pushed: false, note: `${saved}This repo has no remote yet. Add one, then push it once yourself: git push -u origin ${run.branch}` }
  try {
    await git(run.worktree, ...NO_HOOKS, 'push', '-q', '-u', 'origin', run.branch)
  } catch (e) {
    const message = failure(e)
    // The commit stays either way, so nothing is lost while you sort the push out.
    return { committed, pushed: false, note: REJECTED.test(message) ? `${saved}origin has newer commits on ${run.branch}. Pull them, then push again.` : `${saved}The push failed: ${short(message, 600)}` }
  }
  return { committed, pushed: true, note: `${committed ? 'Committed and pushed' : 'Pushed'} ${run.branch} to origin.` }
}

// Marks an ended run as opened, so its card stops showing as new.
export function seeRun(id: unknown) {
  const live = find(id)
  if (active(live.run) || live.run.seen) return live.run
  update(live, { seen: new Date().toISOString() })
  save(live)
  return live.run
}

// shortcut: review.md goes into the task, so Check refuses one over 16,000 characters. Point the agent at the file instead if reviews get that long.
const CHECK_ROOM = 16_000

// A read-only run in the project's own checkout that reports, finding by finding, whether each one is fixed there now.
export async function checkRun(id: unknown, api: string, cmd?: Parameters<typeof startRun>[3]) {
  const { run } = worktreeRun(id)
  if (active(run)) throw new Error('That run is still working.')
  const review = await findings(run)
  if (!review) throw new Error('That run has no review.md to check.')
  if (review.length > CHECK_ROOM) throw new Error('That review.md is too long for Check. Open it and check the findings by hand.')
  const task = `Check each finding in the review below against the code as it is now in this folder. Don't change any file.\n\n${OUTCOME_ASK}\n\n## review.md\n\n${review}`
  return startRun(run.repo, { tool: run.tool, task, after: run.id, readOnly: true, cwd: run.repo }, api, cmd)
}

export async function reviewRun(id: unknown) {
  const { run } = worktreeRun(id)
  const [commits, status, [tracked, added], merge, report, docs] = await Promise.all([
    git(run.repo, 'log', '--format=%h %s', `${run.base}..${run.branch}`),
    git(run.worktree, 'status', '--short').catch(() => ''),
    // New files only go in when the tracked diff leaves room, since the rest is cut anyway.
    git(run.worktree, 'diff', '--no-ext-diff', '--no-color', '--stat', '--patch', run.base).catch(() => '').then(async (t) => [t, t.length < MAX_DIFF ? await untracked(run.worktree) : '']),
    mergeCheck(run),
    findings(run, MAX_DIFF),
    docsToApprove(run).catch(() => []),
  ])
  const diff = [tracked, added].filter(Boolean).join('\n')
  return { commits: commits ? commits.split('\n') : [], uncommitted: status ? status.split('\n') : [], diff: diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n\nCut short. Run git diff ${run.base.slice(0, 7)} in the worktree for the rest, and git status for new files.` : diff, merge, findings: report, docs }
}

export async function runReport(id: unknown): Promise<RunReport> {
  const run = getRun(id)
  if (active(run)) throw new Error('The run is still in progress.')
  const { task, project, branch, tool, status, started, ended, outcome, seen, worktree } = run
  const review = !run.after && !run.order && !run.trial ? await findings(run, MAX_DIFF + 1) : ''
  const summary = review || run.lines.findLast((line) => line.kind === 'say' && line.text?.trim())?.text || ''
  const stale = run.verification && run.result && await resultRevision(worktree).catch(() => '') !== run.result
  const verification = stale ? 'The worktree changed or is unavailable. Verification expired.' : run.verification
  const markdown = run.investigation ? `## Runtime verification\n\n${verification || 'Unverified. Treat agent findings as proposals.'}\n\n${summary}` : summary
  const errors = [...new Set(run.lines.filter((line) => line.kind === 'error').map((line) => line.text).filter(Boolean))]
  return {
    task, project, branch, tool, status, started, ended, outcome, seen, worktree,
    agent: run.agent ?? run.template, model: run.used?.model || run.model, source: review ? 'review.md' : 'Agent summary',
    markdown: markdown.slice(0, MAX_DIFF), truncated: markdown.length > MAX_DIFF,
    errors: errors.slice(-30), errorCount: errors.length,
  }
}

// Only discard the two files from a successfully copied, unchanged profile draft.
async function discardDraft(run: Run, revision: unknown) {
  const name = `${slug(run.task)}-${run.id}`
  if (!run.draftProfile || !run.draftRevision || revision !== run.draftRevision || run.status !== 'finished' || !/^[a-f0-9]{6}$/.test(run.id) ||
      run.after || run.order || run.branch !== `omni/${name}` || run.worktree !== `${run.repo}.worktrees/${name}`) throw new Error('Review the finished profile draft first.')
  const linked = (await worktrees(run.repo)).find((w) => w.branch === run.branch)
  if (!linked || resolve(linked.path) !== resolve(run.worktree) || linked.head !== run.base || !(await git(run.repo, 'branch', '--merged', 'HEAD', '--format=%(refname)', '--list', run.branch))) {
    throw new Error('The draft branch changed or is no longer merged. Review it before removing it.')
  }
  const [branch, head, status] = await Promise.all([
    git(run.worktree, 'branch', '--show-current'), rev(run.worktree, 'HEAD'),
    git(run.worktree, 'status', '--porcelain', '-z', '--ignored', '--untracked-files=all'),
  ])
  const changes = status.split('\0').filter(Boolean)
  if (branch !== run.branch || !head || head !== run.base || changes.some((line) => !/^(?: M|\?\?) (?:\.omni\/project\.md|TODO\.md)$/.test(line)) ||
      draftRevision(run.worktree) !== revision) throw new Error('The draft changed or contains other work. Review the folder before removing it.')
  for (const change of changes) {
    const file = change.slice(3)
    if (change.startsWith('??')) rmSync(join(run.worktree, file))
    else await git(run.worktree, ...NO_HOOKS, 'restore', '--worktree', '--', file)
  }
}

// Normal removal keeps the branch and refuses uncommitted work.
export async function removeRun(id: unknown, reviewedDraft?: unknown) {
  const live = worktreeRun(id)
  const { run } = live
  // Order runs on the same branch share a folder.
  if (await working(run.repo, run.worktree)) throw new Error('A run is still working in this folder. Stop it first.')
  if (reviewedDraft !== undefined) await discardDraft(run, reviewedDraft)
  if (existsSync(run.worktree)) {
    await git(run.repo, 'worktree', 'remove', run.worktree).catch((e) => {
      throw new Error(/modified or untracked/.test(e.message) ? 'The folder has uncommitted changes. Commit or copy what you need, then remove it with git worktree remove --force.' : e.message)
    })
  }
  if (reviewedDraft !== undefined) await git(run.repo, ...NO_HOOKS, 'branch', '-d', '--', run.branch)
  runs.delete(run.id)
  rmSync(live.file, { force: true })
  rmSync(join(dirname(live.file), `${run.id}-agent.json`), { force: true })
  rmSync(join(dirname(live.file), `${run.id}-settings.json`), { force: true })
  return { removed: run.worktree }
}
