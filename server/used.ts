import type { Run } from './runs.ts'
import { normal, type Limit, type Limits, type Session } from './sessions.ts'

export type Used = { model: string; effort: string; tokens: Session['tokens'] | null; from: 'log' | 'asked' | 'none' }
export type PlanUsage = { fiveHour?: number; week?: number }
type UsageRun = Pick<Run, 'tool' | 'model' | 'effort' | 'started' | 'ended' | 'worktree' | 'repo' | 'check'>

function matchingSession(run: UsageRun, sessions: Session[]) {
  const started = Date.parse(run.started) - 5000
  const ended = Date.parse(run.ended)
  const folder = run.check ? run.repo : run.worktree
  const matches = sessions.filter((s) => {
    const sameFolder = process.platform === 'win32' ? normal(s.cwd) === normal(folder) : s.cwd === folder
    const first = Date.parse(s.spans[0]?.[0] ?? '')
    return s.tool === run.tool && !s.parent && sameFolder && first >= started && first <= ended
  })
  return matches.length === 1 ? matches[0] : undefined
}

// The chats that are app runs' own sessions, so a stat doesn't count a run twice. A run still going matches up to now.
export const runSessions = (runs: UsageRun[], sessions: Session[]) =>
  new Set(runs.map((run) => matchingSession({ ...run, ended: run.ended || new Date().toISOString() }, sessions)).filter(Boolean))

export function findUsed(run: UsageRun, sessions: Session[]): Used {
  const session = matchingSession(run, sessions)
  if (session) return { model: session.model, effort: session.effort, tokens: session.tokens, from: 'log' }
  const { model = '', effort = '' } = run
  return { model, effort, tokens: null, from: model || effort ? 'asked' : 'none' }
}

// These are account readings, so a change can include work outside the matched chat.
function planChange(readings: Limits[]): PlanUsage | null {
  const change = (minutes: number) => {
    let first: Limit | undefined
    let last: Limit | undefined
    let start = Infinity
    let end = -Infinity
    for (const reading of readings) {
      const window = reading.windows.find((w) => w.minutes === minutes)
      if (!window) continue
      const at = Date.parse(reading.at)
      if (at < start) { start = at; first = window }
      if (at >= end) { end = at; last = window }
    }
    if (!first || !last || start >= end || first.resets !== last.resets || last.resets * 1000 <= end || first.used > last.used) return
    return Number((last.used - first.used).toFixed(2))
  }
  const fiveHour = change(300)
  const week = change(10080)
  if (fiveHour === undefined && week === undefined) return null
  return { ...(fiveHour !== undefined && { fiveHour }), ...(week !== undefined && { week }) }
}

export function codexPlanUsage(run: UsageRun, sessions: Session[]): PlanUsage | null {
  const session = matchingSession(run, sessions)
  const before = session?.firstLimits
  const after = session?.limits
  if (!before || !after || !(Date.parse(before.at) >= Date.parse(run.started) - 5000 && Date.parse(after.at) <= Date.parse(run.ended))) return null
  return planChange([before, after])
}

export function claudePlanUsage(run: Pick<Run, 'started' | 'ended'>, before: Limits | null, after: Limits | null, stream: Limits[] = []): PlanUsage | null {
  const start = Date.parse(run.started)
  const end = Date.parse(run.ended)
  const inRun = [...stream, ...(after ? [after] : [])].filter((reading) => {
    const at = Date.parse(reading.at)
    return start <= at && at <= end
  })
  if (before) {
    const baseline = Date.parse(before.at)
    if (start - 5 * 60_000 <= baseline && baseline <= start) inRun.unshift(before)
  }
  return planChange(inRun)
}
