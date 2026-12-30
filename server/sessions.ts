import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { open, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { eventsFile, type Event } from './event.ts'
import type { Worktree } from './git.ts'
import { mcpLog } from './mcp.ts'

export type Session = {
  tool: 'Claude Code' | 'Codex'
  id: string
  // One chat can log to two files, when its folder changes partway, so the file is what tells entries apart.
  log: string
  title: string
  model: string
  effort: string
  cwd: string
  branch: string
  last: string
  // Stretches of activity, split where the log pauses, for the Roster timetable.
  spans: [string, string][]
  tokens: { input: number; cached: number; output: number }
  // The agent definition this run worked as, if any, and the session that started it, for a subagent.
  agent: string
  parent: string
  // True when the log's last turn ended, or was interrupted, so the chat waits for you.
  turnOver: boolean
  // True when a hook event says the chat waits on a permission prompt or a question, which the log can't show.
  asking?: boolean
  // Started with claude -p or codex exec, as Omni's runs are. The run says when it needs you, not the chat.
  headless?: boolean
  // The newest user or assistant entry. Hook output and system notes are logged too, but they don't mean the chat moved on.
  said?: string
  // The plan usage Codex logged most recently in this session.
  limits?: Limits
  firstLimits?: Limits
}

// used is a percentage; resets is in Unix seconds, 0 when unknown.
export type Limit = { used: number; minutes: number; resets: number }
export type Limits = { at: string; windows: Limit[] }

// Codex logs used_percent and Claude Code used_percentage. Out-of-range readings are dropped, never shown as full.
function limit(w: any, minutes: number): Limit[] {
  const used = w?.used_percent ?? w?.used_percentage
  if (typeof used !== 'number' || !(used >= 0 && used <= 100)) return []
  return [{ used, minutes: w.window_minutes > 0 ? w.window_minutes : minutes, resets: w.resets_at > 0 ? w.resets_at : 0 }]
}

// shortcut: both log formats are internal to their tools and can change with any update, so unknown lines are skipped.
async function eachLine(file: string, visit: (entry: any) => void) {
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    try {
      visit(JSON.parse(line))
    } catch {
      // A line still being written, or one that isn't JSON.
    }
  }
}

// A pause longer than this ends one stretch of work. A chat resumed later in the day becomes a second bar, not one long one.
const PAUSE_MS = 15 * 60 * 1000

function track(s: Session, time: string) {
  if (time > s.last) s.last = time
  const span = s.spans.at(-1)
  if (!span || Date.parse(time) - Date.parse(span[1]) > PAUSE_MS) s.spans.push([time, time])
  else if (time > span[1]) span[1] = time
}

// The files each chat's log says it edited, with the time of the last edit, by log file. Kept off Session, since the Roster sends every session to the page.
const edits = new Map<string, Map<string, string>>()
export const editedFiles = (s: Session) => edits.get(s.log) ?? new Map<string, string>()
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

const firstText = (content: unknown) => (typeof content === 'string' ? content : Array.isArray(content) ? (content.find((c) => c?.type === 'text')?.text ?? '') : '')

export async function readClaude(file: string): Promise<Session> {
  const s: Session = { tool: 'Claude Code', id: '', log: file, title: '', model: '', effort: '', cwd: '', branch: '', last: '', spans: [], tokens: { input: 0, cached: 0, output: 0 }, agent: '', parent: '', turnOver: false }
  const counted = new Set<string>()
  const mcp = mcpLog(s)
  const files = new Map<string, string>()
  edits.set(file, files)
  await eachLine(file, (e) => {
    s.id ||= e.sessionId ?? ''
    // Written when a session starts with --agent.
    if (e.type === 'agent-setting' && e.agentSetting) s.agent = e.agentSetting
    if (e.timestamp) track(s, e.timestamp)
    // A local slash command such as /model logs its output as a system entry and hands the turn straight back.
    const local = e.type === 'system' && e.subtype === 'local_command'
    if ((e.type === 'user' || e.type === 'assistant' || local) && e.timestamp > (s.said ?? '')) s.said = e.timestamp
    if (local) s.turnOver = true
    if (e.cwd) s.cwd = e.cwd
    if (e.entrypoint === 'sdk-cli') s.headless = true
    if (e.gitBranch) s.branch = e.gitBranch
    if (e.type === 'custom-title' && e.customTitle) s.title = e.customTitle
    mcp.claude(e)
    if (e.type === 'agent-name' && e.agentName) s.title ||= e.agentName
    // Esc logs a user entry, so an interrupted chat waits for you too.
    if (e.type === 'user') s.turnOver = String(firstText(e.message?.content)).startsWith('[Request interrupted')
    if (e.type === 'assistant') {
      for (const c of Array.isArray(e.message?.content) ? e.message.content : []) if (c?.type === 'tool_use' && EDIT_TOOLS.has(c.name) && (c.input?.file_path || c.input?.notebook_path)) files.set(c.input.file_path ?? c.input.notebook_path, e.timestamp ?? '')
      s.turnOver = e.message?.stop_reason === 'end_turn'
      if (typeof e.effort === 'string') s.effort = e.effort
    }
    if (e.type !== 'assistant' || !e.message?.usage) return
    if (e.message.model && e.message.model !== '<synthetic>') s.model = e.message.model
    // One reply is logged once per content block, each carrying the same usage.
    if (counted.has(e.message.id)) return
    counted.add(e.message.id)
    const u = e.message.usage
    s.tokens.input += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
    s.tokens.cached += u.cache_read_input_tokens ?? 0
    s.tokens.output += u.output_tokens ?? 0
  })
  mcp.save()
  return s
}

// A subagent's log sits in <session>/subagents/, with a .meta.json beside it naming the agent.
async function readClaudeSubagent(file: string): Promise<Session> {
  const s = await readClaude(file)
  const meta = JSON.parse(await readFile(file.replace(/\.jsonl$/, '.meta.json'), 'utf8').catch(() => '{}'))
  return { ...s, id: basename(file, '.jsonl'), parent: s.id, agent: meta.agentType ?? '', title: meta.description ?? '' }
}

export async function readCodex(file: string, titles: Map<string, string> = new Map()): Promise<Session> {
  const s: Session = { tool: 'Codex', id: '', log: file, title: '', model: '', effort: '', cwd: '', branch: '', last: '', spans: [], tokens: { input: 0, cached: 0, output: 0 }, agent: '', parent: '', turnOver: false }
  const files = new Map<string, string>()
  const mcp = mcpLog(s)
  edits.set(file, files)
  await eachLine(file, (e) => {
    if (e.timestamp) track(s, e.timestamp)
    const p = e.payload
    if (e.type === 'event_msg' && p?.type === 'item_completed' && p.item?.type === 'McpToolCall') mcp.codex(p.item, e.timestamp)
    // Messages, tool calls and their results. Token counts and settings are logged too, but they don't mean the chat moved on.
    if (e.type === 'response_item' && e.timestamp > (s.said ?? '')) s.said = e.timestamp
    if (e.type === 'event_msg' && p?.type === 'item_completed' && p.item?.type === 'FileChange') for (const f of Object.keys(p.item.changes ?? {})) files.set(f, e.timestamp ?? '')
    if (e.type === 'session_meta') {
      s.id = p.id ?? ''
      s.cwd = p.cwd ?? ''
      s.branch = p.git?.branch ?? ''
      if (p.source === 'exec') s.headless = true
      // A spawned thread names its custom agent as its role, and a null role means Codex's default agent.
      const sub = p.source?.subagent
      if (sub) s.agent = sub.thread_spawn ? (sub.thread_spawn.agent_role ?? 'default') : String(sub.other ?? 'subagent')
      s.parent = p.parent_thread_id ?? sub?.thread_spawn?.parent_thread_id ?? ''
    }
    // Esc logs turn_aborted, which hands the turn back too.
    if (e.type === 'event_msg' && ['task_started', 'task_complete', 'turn_aborted'].includes(p?.type)) s.turnOver = p.type !== 'task_started'
    if (e.type === 'turn_context') {
      if (p.model) s.model = p.model
      if (p.effort) s.effort = p.effort
      if (p.cwd) s.cwd = p.cwd
    }
    if (e.type === 'event_msg' && p?.type === 'token_count' && p.info?.total_token_usage) {
      const u = p.info.total_token_usage
      s.tokens = { input: (u.input_tokens ?? 0) - (u.cached_input_tokens ?? 0), cached: u.cached_input_tokens ?? 0, output: u.output_tokens ?? 0 }
    }
    // Other limit ids are separate buckets, not the plan's own windows.
    const rl = p?.type === 'token_count' ? p.rate_limits : undefined
    if (e.type === 'event_msg' && rl && (rl.limit_id ?? 'codex') === 'codex' && e.timestamp) {
      const windows = [...limit(rl.primary, 300), ...limit(rl.secondary, 10080)]
      if (windows.length) {
        s.limits = { at: e.timestamp, windows }
        s.firstLimits ??= s.limits
      }
    }
  })
  s.title = titles.get(s.id) ?? ''
  mcp.save()
  return s
}

async function jsonlFiles(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])
  return entries.filter((e) => e.isFile() && e.name.endsWith('.jsonl')).map((e) => join(e.parentPath, e.name))
}

async function codexTitles(home: string) {
  const titles = new Map<string, string>()
  const index = join(home, '.codex', 'session_index.jsonl')
  if (!existsSync(index)) return titles
  await eachLine(index, (e) => {
    if (e.id && e.thread_name) titles.set(e.id, e.thread_name)
  })
  return titles
}

// What the last scan found: log files, and how many gave no session, which may mean a tool changed its log format.
// Claude Code keeps its settings, chats and .claude.json in CLAUDE_CONFIG_DIR when it is set.
export const claudeDir = (home: string) => process.env.CLAUDE_CONFIG_DIR || join(home, '.claude')

export let lastScan = { files: 0, unread: 0 }

// Logs reach megabytes, so a file is only parsed again once it has changed.
const cache = new Map<string, { stamp: string; session: Session }>()

export async function allSessions(home = homedir()) {
  const titles = await codexTitles(home)
  const read = async (file: string, parse: (f: string) => Promise<Session>) => {
    const info = await stat(file)
    const stamp = `${info.mtimeMs}:${info.size}`
    const hit = cache.get(file)
    if (hit?.stamp === stamp) return hit.session
    const session = await parse(file)
    cache.set(file, { stamp, session })
    return session
  }
  const [claude, codex] = await Promise.all([jsonlFiles(join(claudeDir(home), 'projects')), jsonlFiles(join(home, '.codex', 'sessions'))])
  // allSettled because a tool can delete or rotate a log between listing and reading it.
  const results = await Promise.allSettled([
    ...claude.map((f) => read(f, basename(dirname(f)) === 'subagents' ? readClaudeSubagent : readClaude)),
    ...codex.map((f) => read(f, (x) => readCodex(x, titles))),
  ])
  const sessions = results.flatMap((r) => (r.status === 'fulfilled' && r.value.cwd ? [r.value] : []))
  lastScan = { files: results.length, unread: results.length - sessions.length }
  return (await withEvents(sessions, home)).sort((a, b) => b.last.localeCompare(a.last))
}

// The newer of a chat's last hook event and its last user or assistant entry decides. Answering a prompt logs the tool's result after the event, so the log takes over again.
// A subagent's prompt is answered in the subagent's own log, so either log moving on counts.
export function applyEvent(s: Session, e: Event | undefined, sub?: Session): Session {
  if (!e || [s, sub].some((x) => x && Date.parse(e.time) < Date.parse(x.said ?? x.last))) return s
  if (e.event === 'UserPromptSubmit') return { ...s, turnOver: false, asking: false }
  if (e.event === 'Stop' || e.event === 'StopFailure') return { ...s, turnOver: true, asking: false }
  if (e.event === 'PermissionRequest' || e.event === 'Notification') return { ...s, turnOver: true, asking: true }
  return s
}

const eventCache = new Map<string, { stamp: string; events: Map<string, Event> }>()

// The newest hook event per session in one events file.
export async function readEvents(file: string) {
  const info = await stat(file).catch(() => null)
  if (!info) return new Map<string, Event>()
  const stamp = `${info.mtimeMs}:${info.size}`
  const hit = eventCache.get(file)
  if (hit?.stamp === stamp) return hit.events
  // shortcut: reads only the last 64 KB, trim or rotate the file if lamps ever need older events.
  const start = Math.max(0, info.size - 65_536)
  const handle = await open(file)
  const buffer = Buffer.alloc(info.size - start)
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, start).finally(() => handle.close())
  const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n')
  // Reading from partway in starts mid-line.
  if (start > 0) lines.shift()
  const events = new Map<string, Event>()
  for (const line of lines) {
    try {
      const e = JSON.parse(line)
      if (e.session && e.time && e.time >= (events.get(e.session)?.time ?? '')) events.set(e.session, e)
    } catch {
      // A line still being written, or one that isn't JSON.
    }
  }
  eventCache.set(file, { stamp, events })
  return events
}

// Only chats the Roster still shows (two days) need events, and a subagent's events carry its parent's session id.
async function withEvents(sessions: Session[], home: string) {
  const since = Date.now() - 2 * 86_400_000
  const files = new Map<string, Promise<Map<string, Event>>>()
  const byId = new Map(sessions.map((s) => [s.id, s]))
  return Promise.all(
    sessions.map(async (s) => {
      if (s.parent || Date.parse(s.last) < since) return s
      let file: string
      try {
        file = eventsFile(s.cwd, home)
      } catch {
        return s
      }
      if (!files.has(file)) files.set(file, readEvents(file).catch(() => new Map<string, Event>()))
      const e = (await files.get(file)!).get(s.id)
      // A subagent's log is named agent-<its id>.
      return applyEvent(s, e, e?.agent ? byId.get(`agent-${e.agent}`) : undefined)
    }),
  )
}

// The newest Codex reading in any log.
export const codexLimits = (sessions: Session[]) =>
  sessions.reduce<Limits | null>((best, s) => (s.limits && (!best || s.limits.at > best.at) ? s.limits : best), null)

// TokenUsageTracker's status-line bridge keeps the latest Claude Code allowances here. Null when it isn't set up.
export async function claudeLimits(home = homedir()): Promise<Limits | null> {
  const file = join(claudeDir(home), 'usage-widget', 'usage.json')
  try {
    const data = JSON.parse(await readFile(file, 'utf8'))
    const at = new Date(data.received_at)
    const windows = [...limit(data.rate_limits?.five_hour, 300), ...limit(data.rate_limits?.seven_day, 10080)]
    return isNaN(at.getTime()) || !windows.length ? null : { at: at.toISOString(), windows }
  } catch {
    return null
  }
}

// Claude Code can put its subscription counters in the headless JSON stream.
export function claudeStreamLimits(line: string, at: string): Limits | null {
  try {
    const event = JSON.parse(line)
    if (event.type !== 'rate_limit_event' || !event.rate_limit_info) return null
    const info = event.rate_limit_info
    const windows = ([['five_hour', 300], ['seven_day', 10080]] as const).flatMap(([name, minutes]) => {
      const reading = info.unifiedWindows?.[name] ?? (info.rateLimitType === name ? info : undefined)
      return typeof reading?.utilization === 'number' && Number.isInteger(reading.resetsAt)
        ? limit({ used_percentage: reading.utilization * 100, resets_at: reading.resetsAt }, minutes) : []
    })
    return windows.length ? { at, windows } : null
  } catch {
    return null
  }
}

export const normal = (p: string) => p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()

// Worktrees this app starts sit beside the repo in <repo>.worktrees, so their runs count for that repo,
// even after git stops listing a removed one. Both paths must already be normal().
const under = (dir: string, root: string) => dir === root || dir.startsWith(`${root}/`) || dir.startsWith(`${root}.worktrees/`)

export function projectPathOf(cwd: string, repos: string[]) {
  const dir = normal(cwd)
  return repos.find((r) => under(dir, normal(r)))
}

// The repo a worktree outside the known projects stems from. Its .git file names that repo, and once the folder is gone
// the usual worktree folders still do: <repo>.worktrees, <repo>/.worktrees and <repo>/.claude/worktrees.
function worktreeHome(cwd: string) {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const git = join(dir, '.git')
    if (existsSync(git)) {
      try {
        const main = /^gitdir: (.+)[\\/]\.git[\\/]worktrees[\\/]/.exec(readFileSync(git, 'utf8'))?.[1]
        if (main) return resolve(dir, main)
      } catch {} // A folder, so a checkout of its own.
      break
    }
    if (dir === dirname(dir)) break
  }
  return /^(.+?)(?:[\\/]?\.worktrees|[\\/]\.claude[\\/]worktrees)[\\/]/.exec(cwd)?.[1]
}

export function projectOf(cwd: string, repos: string[]) {
  return basename(projectPathOf(cwd, repos) ?? worktreeHome(cwd) ?? cwd)
}

export function worktreeFor(cwd: string, trees: Worktree[]) {
  const dir = normal(cwd)
  let best: Worktree | undefined
  let length = 0
  for (const tree of trees) {
    const root = normal(tree.path)
    if (root.length > length && (dir === root || dir.startsWith(`${root}/`))) {
      best = tree
      length = root.length
    }
  }
  return best
}

export function sessionsIn(sessions: Session[], folders: string[]) {
  const roots = folders.map(normal)
  return sessions.filter((s) => roots.some((r) => under(normal(s.cwd), r)))
}
