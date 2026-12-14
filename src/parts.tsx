import type { Session } from '../server/sessions.ts'
import type { AgentDef, Named } from '../server/setup.ts'
import { ago, count, modelName, sessionName } from './ui.tsx'

export function SessionList({ runs }: { runs: Session[] }) {
  return (
    <ul className="mt-1 text-sm text-ink-2">
      {runs.slice(0, 8).map((r) => (
        <li key={r.log} className="py-0.5">
          <span className="font-semibold text-ink">{sessionName(r)}</span>, {ago(r.last)}, {modelName(r) || 'model not recorded'}, {count(r.tokens.input + r.tokens.output)} new tokens
        </li>
      ))}
      {runs.length > 8 && <li>and {runs.length - 8} older runs</li>}
    </ul>
  )
}

// Project definitions arrive first. A run can name an agent before its chat has a log.
export function agentRows(defs: AgentDef[], runs: Session[], active: Pick<Session, 'tool' | 'agent'>[] = []) {
  type Row = { key: string; tool: Session['tool']; name: string; def?: AgentDef; runs: Session[]; active: boolean }
  const rows = new Map<string, Row>()
  const row = (tool: Session['tool'], name: string) => {
    const key = `${tool}:${name}`
    if (!rows.has(key)) rows.set(key, { key, name, tool, runs: [], active: false })
    return rows.get(key)!
  }
  for (const def of defs) row(def.tool, def.name).def ??= def
  for (const s of runs) if (s.agent) row(s.tool, s.agent).runs.push(s)
  for (const a of active) if (a.agent) row(a.tool, a.agent).active = true
  return [...rows.values()]
}

// Agents from user folders and plugins appear in every repo, so only show those used here.
export const usedHere = (rows: ReturnType<typeof agentRows>) => rows.filter((r) => r.active || r.runs.length > 0 || r.def?.from === 'project')

export function AgentInfo({ def, runs }: { def?: AgentDef; runs: Session[] }) {
  return (
    <>
      {def?.description && <p className="text-ink-2">{def.description}</p>}
      {def && (
        <dl className="mt-1 text-ink-2">
          <dd>Model: {def.model || "the session's"}</dd>
          {def.tool === 'Codex' ? <dd>Sandbox: {def.sandbox || "the session's"}</dd> : <dd className="break-words">Can use: {def.tools.length ? def.tools.join(', ') : 'every tool the session has'}</dd>}
          <dd className="break-all">File: {def.file}</dd>
        </dl>
      )}
      {def?.instructions && (
        <details className="mt-1">
          <summary className="cursor-pointer font-semibold">Instructions</summary>
          <pre className="mt-1 max-h-60 overflow-auto border border-rule p-2 font-mono text-xs whitespace-pre-wrap">{def.instructions}</pre>
        </details>
      )}
      <h3 className="mt-2 font-semibold">Runs here</h3>
      {runs.length ? <SessionList runs={runs} /> : <p className="text-ink-2">None on this PC yet.</p>}
    </>
  )
}

export function Names({ items, label }: { items: Named[]; label: string }) {
  if (!items.length) return <p className="text-ink-2">No {label}.</p>
  return (
    <details>
      <summary className="cursor-pointer">{items.length} {label}</summary>
      <ul className="text-ink-2">{items.map((i) => <li key={`${i.from}:${i.name}`} className="break-all">{i.name} <span className="text-xs">({i.from})</span></li>)}</ul>
    </details>
  )
}
