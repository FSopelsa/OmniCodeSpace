import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { UNSAFE, editIssue, readClaude, readCodex, writeClaude, writeCodex } from './agentfile.ts'
import type { Tool } from './runs.ts'
import { claudePlugins, frontmatter, list, readJson } from './setup.ts'
import { claudeDir } from './sessions.ts'

export type Scope = 'built-in' | 'user' | 'project' | 'plugin'
export type Version = { tool: Tool; file: string; stamp: string; readable: boolean; description: string; model: string; effort: string; tools: string[]; instructions: string; launchHint?: string; editIssue?: string }
// tool is a built-in's default tool.
// defaultIn is filled in by the list route only: where Claude Code starts sessions as this agent, '' for every project or a repo's path.
export type Agent = { name: string; scope: Scope; repo?: string; plugin?: string; tool?: Tool; claude?: Version; codex?: Version; defaultIn?: string[] }
export type Where = { scope: Scope; repo?: string; plugin?: string; name: string }
export type Fields = { description: string; model: string; effort: string; tools: string[]; instructions: string }

// One name goes into both tools and into file names. Claude Code forbids : and a leading -.
export const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
// Codex also takes minimal, which Claude Code doesn't.
export const effortsFor = (tool: Tool) => (tool === 'Codex' ? ['minimal', ...EFFORTS] : EFFORTS)
// Omni's own agents. No tool reads this folder, so a built-in reaches your chats only once you install it.
const BUILT_IN = join(import.meta.dirname, '..', 'agents')
const TOOLS: Tool[] = ['Claude Code', 'Codex']

export const withInstructions = (instructions: string, task: string) => `${instructions}\n\n## Your task\n\n${task}`

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status })
const stale = (file: string) => fail(`${file} changed on disk since you opened it. Reload to see the change.`, 409)
const key = (tool: Tool) => (tool === 'Claude Code' ? 'claude' : 'codex')
const ext = (tool: Tool) => (tool === 'Claude Code' ? '.md' : '.toml')
const agentDir = (tool: Tool, root: string, scope: Scope) =>
  join(tool === 'Claude Code' ? (scope === 'user' ? claudeDir(root) : join(root, '.claude')) : join(root, '.codex'), 'agents')
const stampOf = (file: string) => stat(file).then((s) => `${s.mtimeMs}:${s.size}`, () => '')
const byName = (agents: Agent[]) => agents.sort((a, b) => a.name.localeCompare(b.name))
const same = (a: Agent, w: Where) => a.scope === w.scope && a.name === w.name && (w.scope !== 'project' || a.repo === w.repo) && (w.scope !== 'plugin' || a.plugin === w.plugin)

// These plugin workers consume files or structured inputs produced by their parent workflow.
const workflowWorkers = new Map([
  ['one-shot-prompting', { workflow: '/one-shot', names: ['architect', 'critic', 'docs-author', 'doubter', 'extractor', 'implementer', 'memory-propagator', 'reviewer', 'rollback', 'service-author', 'test-author', 'wirer'] }],
  ['understand-anything', { workflow: 'the Understand Anything skill', names: ['architecture-analyzer', 'article-analyzer', 'assemble-reviewer', 'design-analyzer', 'domain-analyzer', 'file-analyzer', 'graph-reviewer', 'tour-builder'] }],
])

function launchHint(description: string, plugin?: string, name?: string) {
  if (/\b(?:do not|never) (?:invoke|run|launch) (?:this agent )?directly\b|\bsubagent-only\b/i.test(description)) {
    const skill = /\bfor the ([\w-]+) skill\b/i.exec(description)?.[1]
    return `Start this worker through ${skill ? `the ${skill} skill` : 'its parent skill'}, which supplies its required inputs.`
  }
  const entry = plugin && workflowWorkers.get(plugin)
  if (entry && name && entry.names.includes(name)) return `Start this worker through ${entry.workflow}, which supplies its required inputs.`
}

async function readVersion(tool: Tool, file: string): Promise<{ name: string; version: Version }> {
  // Stamped before reading, so a change in between makes the stamp stale, never fresh.
  const stamp = await stampOf(file)
  const text = await readFile(file, 'utf8').catch(() => null)
  const fallback = basename(file, ext(tool))
  const parsed = text === null ? null : tool === 'Claude Code' ? readClaude(text) : readCodex(text)
  if (!parsed || text === null) return { name: fallback, version: { tool, file, stamp, readable: false, description: '', model: '', effort: '', tools: [], instructions: '' } }
  const instructions = 'body' in parsed ? parsed.body : parsed.instructions
  const tools = 'tools' in parsed ? parsed.tools : []
  return { name: parsed.name || fallback, version: { tool, file, stamp, readable: true, description: parsed.description, model: parsed.model, effort: parsed.effort, tools, instructions, launchHint: launchHint(parsed.description), editIssue: editIssue(text, tool) } }
}

async function versionsIn(dir: string, tool: Tool) {
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(ext(tool)))
  return Promise.all(files.map((f) => readVersion(tool, join(dir, f))))
}

// One scope's Claude Code and Codex files, grouped by agent name.
async function scoped(base: Omit<Agent, 'name'>, root: string) {
  const agents = new Map<string, Agent>()
  for (const tool of TOOLS) {
    for (const { name, version } of await versionsIn(agentDir(tool, root, base.scope), tool)) {
      const agent = agents.get(name) ?? { ...base, name }
      agents.set(name, agent)
      agent[key(tool)] ??= version
    }
  }
  return byName([...agents.values()])
}

// Built-ins are written as Claude Code agents, plus Omni's own keys for each tool's model and effort.
async function builtIns(dir: string): Promise<Agent[]> {
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.md'))
  const agents = await Promise.all(
    files.map(async (f): Promise<Agent> => {
      const file = join(dir, f)
      const stamp = await stampOf(file)
      const { fields, body } = frontmatter(await readFile(file, 'utf8'))
      const description = fields.description ?? ''
      const version = (tool: Tool, prefix: string): Version => ({ tool, file, stamp, readable: true, description, model: fields[`${prefix}-model`] ?? '', effort: fields[`${prefix}-effort`] ?? '', tools: [], instructions: body.replaceAll('\r\n', '\n'), launchHint: launchHint(description) })
      const tool = fields.tool === 'Claude Code' || fields.tool === 'Codex' ? fields.tool : undefined
      return { name: fields.name || basename(f, '.md'), scope: 'built-in', ...(tool && { tool }), claude: version('Claude Code', 'claude'), codex: version('Codex', 'codex') }
    }),
  )
  return byName(agents)
}

// shortcut: plugins enabled in your user settings only, since one list covers every project. Read project settings too if a project-only plugin's agents should show.
async function pluginAgents(home: string): Promise<Agent[]> {
  const plugins = await claudePlugins('', home, [await readJson(settingsFile(home, ''))])
  const found = await Promise.all(plugins.map(async (p) => (await versionsIn(join(p.path, 'agents'), 'Claude Code')).map(({ name, version }): Agent => ({
    name, scope: 'plugin', plugin: p.name, claude: { ...version, launchHint: launchHint(version.description, p.name, name) },
  }))))
  return byName(found.flat())
}

export async function listAgents(repos: string[], home = homedir(), builtIn = BUILT_IN): Promise<Agent[]> {
  const [own, user, projects, plugins] = await Promise.all([builtIns(builtIn), scoped({ scope: 'user' }, home), Promise.all(repos.map((repo) => scoped({ scope: 'project', repo }, repo))), pluginAgents(home)])
  return [...own, ...user, ...projects.flat(), ...plugins]
}

export async function findAgent(where: Where, home = homedir(), builtIn = BUILT_IN) {
  const found = (await listAgents(where.scope === 'project' && where.repo ? [where.repo] : [], home, builtIn)).find((a) => same(a, where))
  if (!found) throw fail('No agent with that name there.', 404)
  return found
}

// What a Claude Code run takes from an agent: its definition for --agents, and the keys it can't pass on.
// The flat keys the file reader can read go in. permissionMode stays the run's own, and hooks and mcpServers are nested, which the reader can't parse.
const LEFT_OUT = ['permissionMode', 'hooks', 'mcpServers']
export async function claudeDefinition(v: Version) {
  const { fields } = frontmatter((await readFile(v.file, 'utf8').catch(() => '')).replace(/^﻿/, ''))
  const def: Record<string, unknown> = { description: v.description, prompt: v.instructions }
  if (v.tools.length) def.tools = v.tools
  if (fields.disallowedTools) def.disallowedTools = list(fields.disallowedTools)
  if (v.model) def.model = v.model
  if (v.effort) def.effort = v.effort
  if (/^\d+$/.test(fields.maxTurns ?? '')) def.maxTurns = Number(fields.maxTurns)
  if (fields.skills) def.skills = list(fields.skills)
  return { def, leftOut: LEFT_OUT.filter((k) => k in fields) }
}

function checkName(name: unknown) {
  if (typeof name !== 'string' || !NAME.test(name)) throw fail("That isn't an agent name. Use lowercase letters, digits, - and _, starting with a letter or digit.")
}

// The page sends these, and model and effort end up on a command line, so each is checked here.
function clean(tool: Tool, f: Fields) {
  const model = String(f.model ?? '').trim()
  if (!/^[\w.:/-]*$/.test(model) || model.startsWith('-')) throw fail('That model name has characters a model name never has.')
  const effort = String(f.effort ?? '').trim()
  if (effort && !effortsFor(tool).includes(effort)) throw fail(`Effort is ${tool === 'Codex' ? 'minimal, ' : ''}low, medium, high, xhigh or max, or empty for the tool's default.`)
  // One line, since each tool reads the description to decide when to hand work to the agent.
  const description = String(f.description ?? '').replace(/\s+/g, ' ').trim()
  if (!description) throw fail('Add a description. Claude Code and Codex read it to decide when to hand work to this agent.')
  const instructions = String(f.instructions ?? '').replaceAll('\r\n', '\n').trim()
  if (tool === 'Codex' && !instructions) throw fail('A Codex agent needs instructions.')
  const tools = (Array.isArray(f.tools) ? f.tools : []).map((t) => String(t).trim()).filter(Boolean)
  return { model, effort, description, instructions, tools }
}

// Where a new file goes. The server works out every path, from the scope, the repo and the name.
function folder(where: Where, tool: Tool, home: string) {
  if (where.scope === 'user') return agentDir(tool, home, where.scope)
  if (where.scope === 'project' && where.repo) return agentDir(tool, where.repo, where.scope)
  throw fail('New agents go at user level or in a project.')
}

// Written next to the file, then renamed over it, so a failed write never leaves half a file.
async function replace(file: string, text: string) {
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`
  await mkdir(dirname(file), { recursive: true })
  await writeFile(tmp, text)
  try {
    await rename(tmp, file)
  } catch (e) {
    await rm(tmp, { force: true })
    throw e
  }
}

function render(tool: Tool, text: string, name: string, f: ReturnType<typeof clean>, file: string) {
  try {
    return tool === 'Claude Code' ? writeClaude(text, { name, description: f.description, model: f.model, effort: f.effort, tools: f.tools }, f.instructions) : writeCodex(text, { name, description: f.description, model: f.model, effort: f.effort, instructions: f.instructions })
  } catch (e) {
    throw fail((e as Error).message === UNSAFE ? `${UNSAFE} ${file}` : (e as Error).message)
  }
}

async function taken(where: Where, tool: Tool, home: string, builtIn = BUILT_IN) {
  const file = join(folder(where, tool, home), where.name + ext(tool))
  const there = (await listAgents(where.repo ? [where.repo] : [], home, builtIn)).find((a) => same(a, where))
  if (there?.[key(tool)] || existsSync(file)) throw fail(`${tool} already has an agent named ${where.name} there.`, 409)
  return file
}

export async function saveAgent(where: Where, tool: Tool, fields: Fields, opts: { create?: boolean; stamp?: string } = {}, home = homedir()) {
  checkName(where.name)
  if (!TOOLS.includes(tool)) throw fail('Pick Claude Code or Codex.')
  if (where.scope === 'built-in') throw fail("Built-in agents can't be edited. Install one, then edit the copy.")
  if (opts.create) return createAgent(where, [{ tool, fields }], home)
  const f = clean(tool, fields)
  const version = (await findAgent(where, home))[key(tool)]
  if (!version) throw fail(`This agent has no ${tool} file yet. Add that version first.`)
  if (!version.readable) throw fail(`${version.file} couldn't be read, so Omni leaves it alone.`)
  const text = await readFile(version.file, 'utf8')
  // Checked after reading, so an edit made meanwhile in another editor is never overwritten.
  if ((await stampOf(version.file)) !== opts.stamp) throw stale(version.file)
  await replace(version.file, render(tool, text, where.name, f, version.file))
  return findAgent(where, home)
}

// Makes a new agent with one or both versions. Every version is checked before any file is written, so a refusal leaves nothing half made.
export async function createAgent(where: Where, versions: { tool: Tool; fields: Fields }[], home = homedir()) {
  checkName(where.name)
  if (where.scope === 'built-in') throw fail("Built-in agents can't be edited. Install one, then edit the copy.")
  if (!Array.isArray(versions) || !versions.length) throw fail('Pick Claude Code, Codex or both.')
  const tools = versions.map((v) => v.tool)
  if (tools.some((t) => !TOOLS.includes(t))) throw fail('Pick Claude Code or Codex.')
  if (new Set(tools).size !== tools.length) throw fail('Give each tool its version once.')
  const ready = []
  for (const { tool, fields } of versions) {
    const f = clean(tool, fields)
    const file = await taken(where, tool, home)
    ready.push({ file, text: render(tool, '', where.name, f, file) })
  }
  for (const { file, text } of ready) await replace(file, text)
  return findAgent(where, home)
}

export async function deleteAgent(where: Where, tool: Tool, stamp: string, home = homedir()) {
  checkName(where.name)
  if (!TOOLS.includes(tool)) throw fail('Pick Claude Code or Codex.')
  if (where.scope === 'built-in') throw fail("Built-in agents can't be deleted.")
  const version = (await findAgent(where, home))[key(tool)]
  if (!version) throw fail(`This agent has no ${tool} file.`)
  if ((await stampOf(version.file)) !== stamp) throw stale(version.file)
  await unlink(version.file)
}

// Claude Code starts every session as the agent its `agent` setting names. For every project that is your user settings.
// For one project it is that project's settings.local.json, which stays yours, stays uncommitted, and outranks your user settings.
const defaultValue = (agent: Agent) => (agent.scope === 'plugin' ? `${agent.plugin}:${agent.name}` : agent.name)
const settingsFile = (home: string, repo: string) => (repo ? join(repo, '.claude', 'settings.local.json') : join(claudeDir(home), 'settings.json'))

async function readSettingsFile(file: string) {
  const text = await readFile(file, 'utf8').catch(() => '')
  if (!text.trim()) return {}
  try {
    return JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    throw fail(`${file} isn't valid JSON, so Omni left it alone. Fix it and try again.`)
  }
}

// Where each agent is the default: '' for every project, or a repo's path. Each settings file is read once.
export async function markDefaults(agents: Agent[], repos: string[], home = homedir()): Promise<Agent[]> {
  const named = await Promise.all(['', ...repos].map(async (repo) => ({ repo, value: (await readSettingsFile(settingsFile(home, repo)).catch(() => ({}))).agent })))
  // A project agent only exists in its own project, and there it wins over a user agent of the same name.
  const counts = (a: Agent, repo: string) =>
    a.scope === 'project' ? repo === a.repo : !(a.scope === 'user' && repo && agents.some((b) => b.scope === 'project' && b.repo === repo && b.name === a.name && b.claude))
  return agents.map((a) => ({ ...a, defaultIn: a.scope === 'built-in' || !a.claude ? [] : named.filter((n) => n.value === defaultValue(a) && counts(a, n.repo)).map((n) => n.repo) }))
}

// on: true makes the agent the default, in one project (repo) or in every project (''). on: false clears the setting, but only while it still names this agent.
export async function setDefault(where: Where, on: boolean, repo = '', home = homedir()) {
  const agent = await findAgent(where, home)
  if (agent.scope === 'built-in') throw fail('Install this agent first, then make the copy your default.')
  if (!agent.claude) throw fail('Only Claude Code has a default agent. Add a Claude Code version first.')
  if (on && agent.claude.launchHint) throw fail(agent.claude.launchHint)
  if (agent.scope === 'project' && repo && repo !== agent.repo) throw fail('A project agent can only be the default in its own project.')
  const file = settingsFile(home, agent.scope === 'project' ? agent.repo! : repo)
  const value = defaultValue(agent)
  const config = await readSettingsFile(file)
  if (on) config.agent = value
  else if (config.agent === value) delete config.agent
  else return { on: false }
  await replace(file, `${JSON.stringify(config, null, 2)}\n`)
  return { on }
}

// Writes a built-in as ordinary agent files, without Omni's own keys, so each tool reads it as its own.
export async function installAgent(name: string, to: { scope: 'user' | 'project'; repo?: string }, tools: Tool[], home = homedir(), builtIn = BUILT_IN) {
  checkName(name)
  if (to.scope !== 'user' && to.scope !== 'project') throw fail('Install at user level or in a project.')
  const picked = TOOLS.filter((t) => Array.isArray(tools) && tools.includes(t))
  if (!picked.length) throw fail('Pick Claude Code, Codex or both.')
  const source = await findAgent({ scope: 'built-in', name }, home, builtIn)
  const where: Where = { scope: to.scope, repo: to.repo, name }
  // Every tool is checked before anything is written, so a refusal leaves nothing half installed.
  const files = await Promise.all(picked.map((tool) => taken(where, tool, home, builtIn)))
  for (const [i, tool] of picked.entries()) {
    const v = source[key(tool)]!
    await replace(files[i], render(tool, '', name, { model: v.model, effort: v.effort, description: v.description, instructions: v.instructions, tools: [] }, files[i]))
  }
  return findAgent(where, home, builtIn)
}
