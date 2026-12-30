import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { delimiter, join } from 'node:path'
import { catchup, findRepos, history, repoDetail, repoSummary, worktrees } from './git.ts'
import { devices, report, turnOffDevice, turnOnDevice } from './devices.ts'
import { ORDER_BRANCH, checkOrders, dismissOrder, runOrder, sendOrder } from './orders.ts'
import { eventsOn, guessLogin, install, installEvents, installedOwner, readState, removeEvents, skip, turnOff, turnOn } from './everywhere.ts'
import { schedules } from './schedules.ts'
import { overlaps } from './overlaps.ts'
import { allSessions, claudeLimits, codexLimits, lastScan, projectOf, projectPathOf, sessionsIn, worktreeFor } from './sessions.ts'
import { readBand } from './band.ts'
import { readDataFiles } from './data-files.ts'
import { mcpRows } from './mcp.ts'
import { mcpTotals, midnight, rangeStart } from '../src/datasets.ts'
import { cards } from './cards.ts'
import { chat } from './chat.ts'
import { observability, observe } from './observability/index.ts'
import { answerRun, askRun, checkRun, commitAndPush, getRun, getTerm, listRuns, loadRuns, removeRun, reviewRun, runPlanUsage, runReport, runtimeTool, seeRun, startRun, stopRun, watchRun } from './runs.ts'
import { mapActivity, runSessions } from './used.ts'
import { rateRun, readRatings } from './ratings.ts'
import { createAgent, deleteAgent, findAgent, installAgent, listAgents, markDefaults, saveAgent, setDefault, type Where } from './agents.ts'
import { candidates, readBench, refresh, type Bench, type SourceData } from './benchmarks.ts'
import { defaultWeights, rank, readWeights, saveWeights, type WeightsEntry } from './suggest.ts'
import { defaults, readJson, setup } from './setup.ts'
import { draftProfile, draftSuggestions, draftTasks, importSuggestions, project, saveProject, shareProject } from './project.ts'
import { remotes, stack } from './stack.ts'
import { changeTodo, readTodo, shareTodo } from './todo.ts'
import { listFlows, readFlow } from './flows.ts'

// Made fresh each time the server starts, and put into the page. Every write needs it.
// Kept on globalThis because Vite reloads this module when a server file changes, and an open page would lose its token.
export const token = ((globalThis as { omniToken?: string }).omniToken ??= randomBytes(24).toString('hex'))

const roots = () => (process.env.OMNI_ROOTS ?? join(homedir(), 'IdeaProjects')).split(delimiter).filter(Boolean)

const LOCAL_HOST = /^(127\.0\.0\.1|localhost)(:\d+)?$/
const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.mcp.json', '.claude/settings.json']

const benchJobs = globalThis as {
  omniBench?: NodeJS.Timeout
  omniBenchCheck?: Promise<Bench>
  omniBenchManual?: Promise<Bench>
}

function checkBench() {
  if (!process.env.OMNI_AA_KEY && !process.env.OMNI_OPENROUTER_KEY) return
  if (benchJobs.omniBenchManual || benchJobs.omniBenchCheck) return
  benchJobs.omniBenchCheck = refresh().finally(() => { delete benchJobs.omniBenchCheck })
  void benchJobs.omniBenchCheck.catch(() => {})
}

if (!benchJobs.omniBench) {
  checkBench()
  benchJobs.omniBench = setInterval(checkBench, 86_400_000).unref()
}

function benchmarkStatus(bench: Bench) {
  const status = (source: SourceData | undefined, hasKey: boolean): SourceData & { hasKey: boolean } => ({
    asOf: source?.asOf ?? '',
    fetchedAt: source?.fetchedAt ?? '',
    error: source?.error,
    failedAt: source?.failedAt,
    skipped: source?.skipped,
    hasKey,
  })
  return {
    aa: status(bench.aa, Boolean(process.env.OMNI_AA_KEY)),
    openrouter: status(bench.openrouter, Boolean(process.env.OMNI_OPENROUTER_KEY)),
  }
}

async function refreshBench() {
  const tooSoon = 'Refreshed less 10 minutes ago. Try again later.'
  if (benchJobs.omniBenchManual) throw new Error(tooSoon)
  benchJobs.omniBenchManual = run().finally(() => { delete benchJobs.omniBenchManual })
  return benchmarkStatus(await benchJobs.omniBenchManual)

  async function run() {
    const bench = (await benchJobs.omniBenchCheck) ?? await readBench()
    const cutoff = Date.now() - 10 * 60_000
    if ([bench.aa, bench.openrouter].some((source) =>
      [source?.fetchedAt, source?.failedAt].some((at) => at && Date.parse(at) > cutoff))) throw new Error(tooSoon)
    return refresh({ force: true })
  }
}

async function instructions(repo: string) {
  const found = INSTRUCTION_FILES.filter((f) => existsSync(join(repo, f)))
  for (const dir of ['.claude/agents', '.claude/skills']) {
    const names = await readdir(join(repo, dir)).catch(() => [])
    found.push(...names.map((n) => `${dir}/${n}`))
  }
  return found
}

// The browser names a repo, and only repos found under the roots are ever opened.
async function knownRepo(path: string | null) {
  const repos = await findRepos(roots())
  if (!path || !repos.includes(path)) throw Object.assign(new Error('That folder is not a repo in this workspace.'), { status: 404 })
  return path
}

// The page names an agent by its scope, its repo or plugin, and its name. The server works out the file from these.
async function where(body: any): Promise<Where> {
  const scope = body.scope
  if (!['built-in', 'user', 'project', 'plugin'].includes(scope)) throw new Error('Pick where the agent lives.')
  return { scope, name: String(body.name ?? ''), ...(scope === 'project' && { repo: await knownRepo(body.repo) }), ...(scope === 'plugin' && { plugin: String(body.plugin ?? '') }) }
}

async function agentWhere(key: unknown): Promise<Where> {
  if (typeof key !== 'string') throw new Error('Pick an agent.')
  const first = key.indexOf('/')
  const last = key.lastIndexOf('/')
  const scope = key.slice(0, first)
  const name = key.slice(last + 1)
  const qualified = scope === 'project' || scope === 'plugin'
  if (first < 1 || !name || (qualified ? last <= first + 1 : last !== first)) throw new Error('Pick an agent.')
  const qualifier = key.slice(first + 1, last)
  return where({ scope, name, repo: qualifier, plugin: qualifier })
}

async function codexSlugs() {
  const cache = await readJson(join(homedir(), '.codex', 'models_cache.json'))
  return (Array.isArray(cache.models) ? cache.models : []).map((m: any) => m?.slug).filter((s: unknown): s is string => typeof s === 'string')
}

// Suggestions only: the page still takes any model name the run check allows.
async function models() {
  const [sessions, slugs] = await Promise.all([allSessions(), codexSlugs()])
  const tidy = (names: string[]) => [...new Set(names)].sort()
  const used = (tool: string) => tidy(sessions.filter((s) => s.tool === tool && s.model).map((s) => s.model))
  const seen = { 'Claude Code': used('Claude Code'), Codex: used('Codex') }
  return { 'Claude Code': tidy(['sonnet', 'opus', 'haiku', 'fable', ...seen['Claude Code']]), Codex: tidy([...slugs, ...seen.Codex]), seen }
}

async function suggestions(key: string, tool: string | null) {
  if (tool !== 'Claude Code' && tool !== 'Codex') throw new Error('Pick a tool.')
  const agent = await findAgent(await agentWhere(key))
  const version = tool === 'Claude Code' ? agent.claude : agent.codex
  if (!version) throw Object.assign(new Error('This agent has no version for that tool.'), { status: 404 })
  const [bench, entries, ratings, sessions, slugs] = await Promise.all([
    readBench(), readWeights().catch((): Record<string, WeightsEntry> => ({})), readRatings(), allSessions(), tool === 'Codex' ? codexSlugs() : [],
  ])
  const entry = entries[key]
  const weights = entry?.weights ?? defaultWeights(agent.name)
  const seen = sessions.filter((s) => s.tool === tool).map((s) => s.model)
  return {
    weights, isDefault: !entry,
    rows: rank(candidates(bench, tool, slugs), weights, Object.values(ratings).filter((r) => r.agent === key), seen, bench),
    sources: benchmarkStatus(bench),
    current: { model: version.model, effort: version.effort },
    applied: entry?.applied,
  }
}

// A branch name goes into folder names and git arguments, so only order branches get through.
function orderBranch(branch: unknown) {
  if (typeof branch !== 'string' || !ORDER_BRANCH.test(branch)) throw new Error("That isn't an order branch.")
  return branch
}

async function todoView(repo: string) {
  await loadRuns([repo])
  const hide = listRuns().filter((r) => r.repo === repo && r.draftProfile).map((r) => r.branch)
  return readTodo(repo, { hide })
}

export async function route(url: URL) {
  const path = url.searchParams.get('path')
  switch (url.pathname) {
    case '/observability':
      return observability(await knownRepo(path), url.searchParams)
    case '/repos': {
      const repos = await findRepos(roots())
      // A repo whose config can't be read shows as off, so one broken folder doesn't blank the list.
      return { roots: roots(), repos: await Promise.all(repos.map(async (r) => ({ ...(await repoSummary(r)), state: await readState(r).then((s) => s.state, () => 'off') }))) }
    }
    case '/repo': {
      const repo = await knownRepo(path)
      const detail = await repoDetail(repo)
      const sessions = sessionsIn(await allSessions(), detail.worktrees.map((w) => w.path).concat(repo))
      const activity = url.searchParams.has('map')
        ? mapActivity(detail.worktrees, sessions, listRuns().filter((r) => r.repo === repo))
        : undefined
      const mcp = activity && mcpTotals(mcpRows(sessions, rangeStart(midnight(Date.now()), 30)), 'server')
      return {
        ...detail,
        state: (await readState(repo)).state,
        sessions, activity, mcp,
        instructions: await instructions(repo),
      }
    }
    case '/everywhere': {
      // gh is only asked while there is nothing set up to read the login from.
      const owner = installedOwner()
      return { owner, guess: owner ? '' : await guessLogin(), events: eventsOn() }
    }
    case '/roster': {
      const [repos, sessions] = await Promise.all([findRepos(roots()), allSessions()])
      // Two days back covers "today" in any time zone the browser is in.
      const recent = sessions.filter((s) => !s.parent && Date.now() - Date.parse(s.last) < 2 * 86_400_000)
      const located = recent.map((s) => ({ session: s, repo: projectPathOf(s.cwd, repos) }))
      const waitingRepos = new Set(located.flatMap(({ session, repo }) => session.asking && repo ? [repo] : []))
      const trees = new Map(await Promise.all([...waitingRepos].map(async (repo) => [repo, await worktrees(repo).catch(() => [])] as const)))
      return {
        host: hostname(),
        sessions: located.map(({ session, repo }) => {
          const worktree = session.asking && repo ? worktreeFor(session.cwd, trees.get(repo) ?? []) : undefined
          return { ...session, repo, project: projectOf(session.cwd, repos), ...(repo && worktree && { worktree: { ...worktree, repo } }) }
        }),
        schedules: await schedules(),
        logs: lastScan,
      }
    }
    case '/setup':
      return setup(await knownRepo(path))
    case '/data': {
      const repo = await knownRepo(path)
      const folders = (await worktrees(repo)).map((w) => w.path).concat(repo)
      const sessions = sessionsIn(await allSessions(), folders)
      // shortcut: the newest 2,000 commits, read by date range instead when a project's charts need more.
      const local = url.searchParams.has('local')
      return {
        commits: await history(repo, 2000), sessions, tasks: readBand(folders),
        mcp: local ? mcpRows(sessions) : undefined,
        local: local ? await readDataFiles() : undefined,
      }
    }
    case '/plan':
      return { codex: codexLimits(await allSessions()), claude: await claudeLimits() }
    case '/overlaps': {
      const repo = await knownRepo(path)
      const folders = (await worktrees(repo)).map((w) => w.path).concat(repo)
      return overlaps(repo, sessionsIn(await allSessions(), folders))
    }
    case '/map': {
      const repo = await knownRepo(path)
      const [built, linked] = await Promise.all([stack(repo), remotes(repo)])
      return { stack: built, remotes: linked }
    }
    case '/project':
      return project(await knownRepo(path))
    case '/todo':
      return todoView(await knownRepo(path))
    case '/devices': {
      const repo = await knownRepo(path)
      // A push has no hook, so an open page reports it.
      await report(repo, 'app')
      return devices(repo)
    }
    case '/project/drafts': {
      const repo = await knownRepo(path)
      await loadRuns([repo])
      return draftSuggestions(repo, listRuns())
    }
    case '/agents': {
      const repos = await findRepos(roots())
      return markDefaults(await listAgents(repos), repos)
    }
    case '/agents/chats': {
      // Every chat that worked as an agent, all time. allSessions() caches each log, and spans are dropped to keep this small.
      const [repos, sessions] = await Promise.all([findRepos(roots()), allSessions()])
      await loadRuns(repos)
      // An app run's own chat, headless or interactive, is counted by its run record.
      const own = runSessions(listRuns(), sessions)
      return sessions.filter((s) => s.agent && !s.headless && !own.has(s)).map((s) => {
        const repo = projectPathOf(s.cwd, repos)
        return { ...s, spans: [], project: projectOf(s.cwd, repos), ...(repo && { repo }) }
      })
    }
    case '/models':
      return models()
    case '/defaults':
      return defaults()
    case '/ratings':
      return readRatings()
    case '/benchmarks':
      return benchmarkStatus(await readBench())
    case '/suggestions':
      return suggestions(url.searchParams.get('agent') ?? '', url.searchParams.get('tool'))
    case '/runs':
      await loadRuns(await findRepos(roots()))
      return listRuns()
    case '/runs/cards': {
      const repos = await findRepos(roots())
      await loadRuns(repos)
      // A run whose project has left the roots stays in memory, but its card isn't shown.
      return cards(listRuns().filter((r) => repos.includes(r.repo)))
    }
    case '/runs/review':
      return reviewRun(url.searchParams.get('id'))
    case '/runs/usage':
      return runPlanUsage(url.searchParams.get('id'))
    case '/runs/report':
      return runReport(url.searchParams.get('id'))
    case '/flows':
      return listFlows(await knownRepo(path))
    case '/flow':
      return readFlow(await knownRepo(path), url.searchParams.get('slug') ?? '')
    case '/catchup':
      return catchup(await knownRepo(path), url.searchParams.get('agent') ?? '')
    default:
      throw Object.assign(new Error('No such route.'), { status: 404 })
  }
}

async function write(path: string, body: any, req: IncomingMessage) {
  // A run key only permits the push gate and its scoped runtime evidence. Other writes need the page token.
  if (path === '/runs/ask') return { allow: await askRun(body.run, body.key, body.command) }
  if (path === '/observability/tool') return runtimeTool(body.run, body.key, body.name)
  if (req.headers['x-omni-token'] !== token) throw Object.assign(new Error('Reload the page: the server has restarted since it loaded.'), { status: 403 })
  const self = `http://${req.headers.host}/api`
  if (path.startsWith('/observability/')) return observe(await knownRepo(body.repo), path.slice('/observability/'.length), body, self)
  switch (path) {
    case '/runs': {
      // Only these fields: the rest of startRun's options are for orders, set on the server.
      const repo = await knownRepo(body.repo)
      if (body.trial !== undefined || body.readOnly !== undefined) {
        if (body.trial !== true || body.readOnly !== true || !body.agent || body.interactive || body.after || body.draftProfile || body.baseRef)
          throw new Error('A trial needs a saved agent and read-only mode without a branch or follow-up.')
        return startRun(repo, { tool: body.tool, task: body.task, agent: await where(body.agent), trial: true, readOnly: true }, self)
      }
      // The page names an agent by scope, repo or plugin, and name. Only a listed agent's file is read.
      return startRun(repo, { tool: body.tool, task: body.task, model: body.model, effort: body.effort, baseRef: body.baseRef, agent: body.agent ? await where(body.agent) : undefined, after: body.after, interactive: body.interactive === true, ...(body.draftProfile === true && { draftProfile: true, onEnd: await draftProfile(repo) }), ...(body.draftTasks === true && { draftProfile: true, onEnd: draftTasks(repo) }) }, self)
    }
    case '/agents/save':
      return saveAgent(await where(body), body.tool, body.fields ?? {}, { create: body.create === true, stamp: String(body.stamp ?? '') })
    case '/agents/create':
      return createAgent(await where(body), Array.isArray(body.versions) ? body.versions.map((v: any) => ({ tool: v?.tool, fields: v?.fields ?? {} })) : [])
    case '/agents/delete':
      await deleteAgent(await where(body), body.tool, String(body.stamp ?? ''))
      return {}
    case '/agents/default':
      return setDefault(await where(body), body.on === true, body.in ? await knownRepo(body.in) : '')
    case '/agents/install':
      return installAgent(String(body.name ?? ''), { scope: body.scope, ...(body.scope === 'project' && { repo: await knownRepo(body.repo) }) }, body.tools)
    case '/weights':
      await findAgent(await agentWhere(body.agent))
      return saveWeights(body.agent, { weights: body.weights, applied: body.applied })
    case '/benchmarks/refresh':
      return refreshBench()
    case '/project':
      return saveProject(await knownRepo(body.repo), body)
    case '/project/share':
      return shareProject(await knownRepo(body.repo))
    case '/project/drafts':
      return importSuggestions(await knownRepo(body.repo), getRun(body.id), body)
    case '/todo':
    case '/todo/share': {
      const repo = await knownRepo(body.repo)
      if (path === '/todo') await changeTodo(repo, body)
      else await shareTodo(repo)
      return todoView(repo)
    }
    case '/runs/stop':
      return stopRun(body.id)
    case '/runs/seen':
      return seeRun(body.id)
    case '/runs/rate':
      return rateRun(getRun(body.id), body.stars)
    case '/runs/check':
      return checkRun(body.id, self)
    case '/runs/push':
      return commitAndPush(body.id)
    case '/runs/remove':
      if (body.reviewedDraft !== undefined) await knownRepo(getRun(body.id).repo)
      return removeRun(body.id, body.reviewedDraft)
    case '/runs/type': {
      const term = getTerm(body.id)
      if (typeof body.data !== 'string' || !body.data || body.data.length > 10_000) throw new Error('Type 1 to 10,000 characters.')
      if (!['running', 'waiting'].includes(getRun(body.id).status)) throw new Error('That run has ended.')
      term.write(body.data)
      return {}
    }
    case '/runs/resize':
      // Term.resize throws 'Bad size.' for values a pty can't take.
      getTerm(body.id).resize(body.cols, body.rows)
      return {}
    case '/runs/answer':
      return answerRun(body.id, body.allow === true)
    case '/everywhere/on':
      return turnOn(await knownRepo(body.repo))
    case '/everywhere/skip':
      await skip(await knownRepo(body.repo))
      return {}
    case '/everywhere/off':
      return turnOff(await knownRepo(body.repo))
    case '/everywhere/events/on':
      return installEvents()
    case '/everywhere/events/off':
      return removeEvents()
    case '/everywhere/setup':
      return install(String(body.owner ?? ''))
    case '/devices/on':
      await turnOnDevice(await knownRepo(body.repo), String(body.name ?? ''))
      return {}
    case '/devices/off':
      return { gone: await turnOffDevice(await knownRepo(body.repo)) }
    case '/chat':
      return chat(body)
    case '/orders/check':
      return checkOrders({ repos: await findRepos(roots()), api: self, now: body.now === true })
    case '/orders/run':
      return runOrder(await knownRepo(body.repo), orderBranch(body.branch), { tool: body.tool, model: body.model, sha: String(body.sha) }, { repos: await findRepos(roots()), api: self })
    case '/orders/dismiss':
      await dismissOrder(await knownRepo(body.repo), orderBranch(body.branch), body.sha)
      return {}
    case '/orders/send':
      return sendOrder(await knownRepo(body.repo), orderBranch(body.branch), await findRepos(roots()))
    default:
      throw Object.assign(new Error('No such route.'), { status: 404 })
  }
}

async function readBody(req: IncomingMessage) {
  let text = ''
  for await (const chunk of req) {
    text += chunk
    if (text.length > 100_000) throw Object.assign(new Error('That request is too large.'), { status: 413 })
  }
  return JSON.parse(text || '{}')
}

// Server-sent events: the run's lines so far, then each change as it happens.
function stream(id: string | null, req: IncomingMessage, res: ServerResponse) {
  let sent = 0
  const push = () => {
    while (sent < watched.run.lines.length) res.write(`data: ${JSON.stringify({ line: watched.run.lines[sent++] })}

`)
    res.write(`data: ${JSON.stringify({ run: { ...watched.run, lines: [] } })}

`)
  }
  const watched = watchRun(id, push)
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  push()
  req.on('close', watched.stop)
}

// Server-sent events: the screen as it is now, then each chunk of output.
async function terminalStream(id: string | null, req: IncomingMessage, res: ServerResponse) {
  // shortcut: each open run panel holds one stream open and browsers allow 6 per origin, so a 7th panel waits, close panels or move to a WebSocket if that bites.
  const term = getTerm(id)
  const sse = (event: object) => res.write(`data: ${JSON.stringify(event)}

`)
  const { screen, off } = await term.attach((out) => sse({ out }))
  req.on('close', off)
  // The viewer may have left while the screen was read.
  if (req.destroyed) return off()
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  sse({ screen })
}

// Reads are open to this PC. Writes start agents, so they need the page's token.
export function api(req: IncomingMessage, res: ServerResponse) {
  const send = (status: number, body: unknown) => {
    // Read from req, because the host check below sends before url exists.
    const isChat = req.url?.split('?')[0] === '/chat'
    res.writeHead(status, { 'content-type': 'application/json', ...(isChat && { 'cache-control': 'no-store' }) })
    res.end(JSON.stringify(body))
  }
  // Any web page can aim requests at localhost. The host check stops DNS rebinding, the origin check stops other sites.
  const { host = '', origin } = req.headers
  if (!LOCAL_HOST.test(host) || (origin && new URL(origin).host !== host)) return send(403, { error: 'Only this PC can use this API.' })
  const url = new URL(req.url ?? '/', 'http://localhost')
  const done = (work: Promise<unknown>) => work.then((body) => send(200, body)).catch((e) => send(e.status ?? 400, { error: e.message }))
  if (req.method === 'POST') return done(readBody(req).then((body) => write(url.pathname, body, req)))
  if (req.method !== 'GET') return send(405, { error: 'Only GET and POST are used here.' })
  if (url.pathname === '/runs/events') {
    try {
      return stream(url.searchParams.get('id'), req, res)
    } catch (e: any) {
      return send(e.status ?? 400, { error: e.message })
    }
  }
  if (url.pathname === '/runs/terminal') return terminalStream(url.searchParams.get('id'), req, res).catch((e) => res.headersSent ? res.end() : send(e.status ?? 400, { error: e.message }))
  done(route(url))
}
