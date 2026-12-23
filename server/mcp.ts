import { midnight } from '../src/datasets.ts'
import type { Session } from './sessions.ts'

export type McpRow = {
  day: number; client: Session['tool']; server: string; tool: string
  calls: number; failures: number; ms: number; timed: number
}

// Keep only daily counters, separate from the sessions sent to Roster and public snapshots.
const logs = new Map<string, Map<string, McpRow>>()
export function mcpRows(sessions: Session[], since = 0) {
  return sessions.flatMap((s) => [...(logs.get(s.log)?.values() ?? [])].filter((row) => row.day >= since))
}

export function mcpLog(session: Session) {
  const rows = new Map<string, McpRow>()
  const started = new Map<string, { server: string; tool: string; at: number }>()
  const finished = new Set<string>()
  function record(id: string, server: string, tool: string, at: number, failed: boolean, ms: number) {
    if (!id || typeof id !== 'string' || finished.has(id) || !Number.isFinite(at)) return
    if (!server || typeof server !== 'string' || !tool || typeof tool !== 'string') return
    finished.add(id)
    const day = midnight(at)
    const key = JSON.stringify([day, server, tool])
    const row = rows.get(key) ?? { day, server, tool, client: session.tool, calls: 0, failures: 0, ms: 0, timed: 0 }
    row.calls++
    if (failed) row.failures++
    if (Number.isFinite(ms) && ms >= 0) {
      row.ms += Math.round(ms)
      row.timed++
    }
    rows.set(key, row)
  }
  return {
    claude(e: any) {
      if (!Array.isArray(e.message?.content)) return
      for (const block of e.message.content) {
        if (e.type === 'assistant' && block?.type === 'tool_use' && typeof block.name === 'string') {
          const match = /^mcp__(.+?)__(.+)$/.exec(block.name)
          if (match && typeof block.id === 'string') started.set(block.id, { server: match[1], tool: match[2], at: Date.parse(e.timestamp) })
        } else if (e.type === 'user' && block?.type === 'tool_result') {
          const call = started.get(block.tool_use_id)
          if (!call) continue
          const at = Date.parse(e.timestamp)
          record(block.tool_use_id, call.server, call.tool, at, block.is_error === true, at - call.at)
          started.delete(block.tool_use_id)
        }
      }
    },
    codex(item: any, timestamp: string) {
      if (item.status !== 'completed' && item.status !== 'failed') return
      const d = item.duration
      const ms = Number.isFinite(d?.secs) && Number.isFinite(d?.nanos) ? d.secs * 1000 + d.nanos / 1e6 : NaN
      record(item.id, item.server, item.tool, Date.parse(timestamp), item.status === 'failed' || !!item.error || item.result?.isError === true, ms)
    },
    save() {
      logs.set(session.log, rows)
    },
  }
}
