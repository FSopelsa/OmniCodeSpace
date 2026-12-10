import type { Agent, Where } from '../server/agents.ts'
import type { Tool } from '../server/runs.ts'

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
