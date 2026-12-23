import type { Agent, Where } from '../server/agents.ts'
import type { Rating } from '../server/ratings.ts'
import type { Run, Tool } from '../server/runs.ts'
import type { Session } from '../server/sessions.ts'
import { sessionLamp } from './lamp.ts'

export const TOOLS: Tool[] = ['Claude Code', 'Codex']
// Two agents can share a name, so where each one lives tells them apart.
export const keyOf = (a: Where) => [a.scope, a.repo ?? '', a.plugin ?? '', a.name].join('|')
// What the server needs to find an agent, and nothing else.
export const whereOf = (a: Where): Where => ({ scope: a.scope, repo: a.repo, plugin: a.plugin, name: a.name })
export const weightsKeyOf = (a: Where) => [a.scope, a.repo || a.plugin, a.name].filter(Boolean).join('/')
export const pluginWarning = (plugin?: string) => `This agent belongs to the plugin ${plugin}. Updating the plugin replaces your changes. Clone it to keep them.`
export const versionOf = (a: Agent, tool: Tool) => (tool === 'Codex' ? a.codex : a.claude)
export const standaloneTools = (a: Agent) => TOOLS.filter((tool) => {
  const version = versionOf(a, tool)
  return version?.readable && !version.launchHint
})
// The tool a built-in names, else the one tool the agent has, else Claude Code.
export const toolOf = (a: Agent): Tool => a.tool ?? (a.codex && !a.claude ? 'Codex' : 'Claude Code')
export const fullName = (a: Agent) => (a.plugin ? `${a.plugin}:${a.name}` : a.name)
export const SCOPE = { 'built-in': 'built in', user: 'yours', project: 'project', plugin: 'plugin' }

// The run's agent as weightsKeyOf names it, so both sides of the page key agents the same way.
export function agentKey(run: Pick<Run, 'agent' | 'repo'>): string {
  const agent = run.agent ?? ''
  if (agent.startsWith('project/')) return `project/${run.repo}/${agent.slice('project/'.length)}`
  if (agent.startsWith('plugin/')) return agent.replace(':', '/')
  return agent
}

// A chat names only its agent's name, so it belongs to the one that wins in its folder: a project agent in its own project, else yours, else a built-in.
export function winner(agents: Agent[], name: string, repo?: string, tool?: Tool) {
  const named = agents.filter((a) => fullName(a) === name && (!tool || versionOf(a, tool)))
  return named.find((a) => a.scope === 'project' && a.repo === repo) ?? named.find((a) => a.scope === 'user')
    ?? named.find((a) => a.scope === 'built-in') ?? named.find((a) => a.scope === 'plugin')
}

// A chat from /api/agents/chats: every chat that worked as an agent, with the project it ran in.
export type AgentChat = Session & { project: string; repo?: string }
type Lamp = 'run' | 'wait' | 'off'
type RunRow = Omit<Run, 'lines'>

// Only user and project files compete for a chat name. Omni runs select a scope explicitly.
function scopeChecks(agent: Agent, agents: Agent[], tool: Tool) {
  if (agent.scope !== 'user' && agent.scope !== 'project') return []
  const personal = agent.scope === 'user'
  const otherScope = personal ? 'project' : 'user'
  const priority = personal ? 'the project agent takes priority over this one' : 'this agent takes priority over your user agent'
  return agents
    .filter((other) => other.scope === otherScope && other.name === agent.name && versionOf(other, tool)?.readable)
    .map((other) => `In ${agent.repo ?? other.repo}, ${priority} for ${tool} chats. Give one a different name to use both.`)
}

export function checksFor(agent: Agent, agents: Agent[], runs: Pick<Run, 'status'>[], seen?: Record<Tool, string[]>) {
  const checks: string[] = []
  for (const tool of TOOLS) {
    const version = versionOf(agent, tool)
    if (!version) continue
    if (!version.readable) {
      checks.push(`Omni can’t read the ${tool} file. Open ${version.file} and check its format and permissions.`)
      continue
    }
    checks.push(...scopeChecks(agent, agents, tool))
    if (version.editIssue) {
      checks.push(`Omni can’t safely edit the ${tool} file. Open ${version.file} and fix the ${version.editIssue}.`)
      continue
    }
    if (!version.description.trim()) checks.push(`Add a ${tool} description explaining when to use this agent.`)
    const model = version.model
    const used = seen?.[tool]
    if (model && used && !used.includes(model)) {
      if (tool === 'Claude Code' && model === 'inherit') continue
      if (tool === 'Claude Code' && /^(opus|sonnet|haiku|fable)$/.test(model) && used.some((id) => id.startsWith(`claude-${model}-`))) continue
      checks.push(`${tool} hasn’t used “${model}” on this PC yet. Check the model name before running.`)
    }
  }
  // listRuns supplies newest starts first, even when older runs finish later.
  const recent = runs.slice(0, 5)
  const failed = recent.filter((run) => run.status === 'failed').length
  if (failed >= 3) checks.push(`${failed} of the last ${recent.length} runs failed. Open a failed run under How it went to see why.`)
  return checks
}

export type Activity = { kind: 'run'; at: string; run: RunRow; stars?: number } | { kind: 'chat'; at: string; chat: AgentChat }
export type Stats = {
  runs: RunRow[]
  chats: AgentChat[]
  ended: Record<'finished' | 'failed' | 'stopped', number>
  tokens: number
  median?: number
  stars?: { average: number; count: number }
  last?: string
  history: Activity[]
  lamp: Lamp
  live: Activity[]
}

const newTokens = (t?: { input: number; output: number } | null) => (t ? t.input + t.output : 0)
const runLamp = (r: RunRow): Lamp => (r.status === 'running' ? 'run' : r.status === 'waiting' ? 'wait' : 'off')
const lampOf = (a: Activity) => (a.kind === 'run' ? runLamp(a.run) : sessionLamp(a.chat))

export function statsOf(agent: Agent, agents: Agent[], runs: RunRow[], ratings: Record<string, Rating>, sessions: AgentChat[]): Stats {
  const key = weightsKeyOf(agent)
  const mine = runs.filter((r) => !r.trial && agentKey(r) === key)
  // The server leaves out app runs' own chats, since their run records already count them.
  const chats = sessions.filter((s) => winner(agents, s.agent, s.repo, s.tool) === agent)
  const ended = { finished: 0, failed: 0, stopped: 0 }
  for (const r of mine) if (r.status in ended) ended[r.status as keyof typeof ended]++
  const lengths = mine.filter((r) => r.ended).map((r) => Date.parse(r.ended) - Date.parse(r.started)).sort((a, b) => a - b)
  const median = lengths.length ? (lengths[(lengths.length - 1) >> 1] + lengths[lengths.length >> 1]) / 2 : undefined
  const stars = mine.flatMap((r) => (ratings[r.id] ? [ratings[r.id].stars] : []))
  const history: Activity[] = [
    ...mine.map((run): Activity => ({ kind: 'run', at: run.ended || run.started, run, stars: ratings[run.id]?.stars })),
    ...chats.map((chat): Activity => ({ kind: 'chat', at: chat.last, chat })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  const live = history.filter((a) => lampOf(a) !== 'off')
  return {
    runs: mine, chats, ended,
    tokens: mine.reduce((n, r) => n + newTokens(r.used?.tokens), 0) + chats.reduce((n, s) => n + newTokens(s.tokens), 0),
    median,
    stars: stars.length ? { average: stars.reduce((a, b) => a + b, 0) / stars.length, count: stars.length } : undefined,
    last: history[0]?.at,
    history,
    lamp: (['run', 'wait'] as const).find((l) => live.some((a) => lampOf(a) === l)) ?? 'off',
    live,
  }
}
