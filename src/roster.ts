import type { Schedule } from '../server/schedules.ts'
import type { Session } from '../server/sessions.ts'
import type { Worktree } from '../server/git.ts'
import { timesOn } from './rrule.ts'

export type RosterSession = Session & { repo?: string; project: string; worktree?: Worktree & { repo: string } }
export type Row = { key: string; name: string; tool: string; project: string; sessions: RosterSession[]; bars: { from: number; to: number; session: RosterSession }[]; planned: number[]; rule?: string }

// One row per agent per project, or per tool when a chat ran as no particular agent. Times are clipped to the day.
export function dayRows(sessions: RosterSession[], schedules: Schedule[], day: Date): Row[] {
  const start = day.getTime()
  // The next midnight, not start + 24 hours, so days that change clocks still end at midnight.
  const end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime()
  const rows = new Map<string, Row>()
  for (const session of sessions) {
    const bars = session.spans
      .map(([a, b]) => ({ from: Math.max(Date.parse(a), start), to: Math.min(Date.parse(b), end), session }))
      .filter((bar) => bar.from <= bar.to && bar.to >= start && bar.from < end)
    if (!bars.length) continue
    const name = session.agent || session.tool
    const key = `${name}|${session.tool}|${session.project}`
    const row = rows.get(key) ?? { key, name, tool: session.tool, project: session.project, sessions: [], bars: [], planned: [] }
    row.sessions.push(session)
    row.bars.push(...bars)
    rows.set(key, row)
  }
  const busy = [...rows.values()].sort((a, b) => Math.max(...b.bars.map((x) => x.to)) - Math.max(...a.bars.map((x) => x.to)))
  const planned = schedules.filter((s) => s.active).flatMap((s) => {
    const times = timesOn(s.rule, day).map(Number)
    return times.length ? [{ key: `schedule|${s.file}`, name: s.name, tool: s.tool, project: 'scheduled', sessions: [], bars: [], planned: times, rule: s.rule }] : []
  })
  return [...busy, ...planned]
}

// Projects by name, so groups keep their place between polls. Items keep their order within a project.
export function byProject<T extends { project: string }>(items: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(item.project, [...(groups.get(item.project) ?? []), item])
  return [...groups].sort(([a], [b]) => a.localeCompare(b))
}

// A chat notification click. at tells two clicks on the same chat apart, so each one scrolls.
export type Focus = { chat: string; at: number }

// The first three chats of a card, plus the clicked one when it is further down.
export const preview = (sessions: RosterSession[], chat?: string) => sessions.filter((s, i) => i < 3 || s.log === chat)

// The chat still to scroll to: a click not yet scrolled for, retried on each poll until its row shows.
export const pendingFocus = (focus: Focus | undefined, scrolledAt: number | undefined) => (focus && focus.at !== scrolledAt ? focus.chat : undefined)
