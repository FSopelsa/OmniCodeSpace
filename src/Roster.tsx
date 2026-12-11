import { useEffect, useRef, type CSSProperties } from 'react'
import type { Schedule } from '../server/schedules.ts'
import { dayRows, pendingFocus, preview, type Focus, type RosterSession, type Row } from './roster.ts'
import { describe, nextTime } from './rrule.ts'
import { NeedsYou, type useOrders } from './Orders.tsx'
import { RunList, RunPanel } from './Runs.tsx'
import { sessionLamp } from './lamp.ts'
import { usePanelWidth } from './panel-width.ts'
import { LAMP_LABEL, Lamp, ago, clock, modelName, sessionName, useJson } from './ui.tsx'

type RosterData = { host: string; sessions: RosterSession[]; schedules: Schedule[]; logs: { files: number; unread: number } }

const W = 1440
const LEFT = 240
const TOP = 40
const ROW = 34
const TOOL_COLOR: Record<string, string> = { 'Claude Code': 'var(--color-claude)', Codex: 'var(--color-a3)' }
const when = (d?: Date) => d?.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function Timetable({ rows, day }: { rows: Row[]; day: Date }) {
  const start = day.getTime()
  const end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime()
  const x = (t: number) => LEFT + ((t - start) / (end - start)) * (W - LEFT - 20)
  const height = TOP + rows.length * ROW + 12
  const now = Date.now()
  return (
    <div className="overview-surface overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${height}`} className="block w-full min-w-[900px]" role="img" aria-label="Timetable of today. Filled bars are stretches of work, dashed boxes are scheduled runs.">
        {Array.from({ length: 25 }, (_, h) => {
          const at = x(new Date(day.getFullYear(), day.getMonth(), day.getDate(), h).getTime())
          return (
            <g key={h}>
              <path d={`M${at} ${TOP - 8}V${height}`} stroke="var(--color-ink-2)" strokeOpacity={h % 3 ? 0.15 : 0.45} />
              {h % 3 === 0 && h < 24 && <text x={at} y={TOP - 14} textAnchor="middle" fontSize="13" fill="var(--color-ink-2)">{String(h).padStart(2, '0')}</text>}
            </g>
          )
        })}
        {rows.map((row, i) => {
          const y = TOP + i * ROW
          const color = TOOL_COLOR[row.tool] ?? 'var(--color-a4)'
          return (
            <g key={row.key}>
              <text x={16} y={y + 20} fontSize="14" fontWeight="700" fill="var(--color-ink)">{row.name.length > 22 ? `${row.name.slice(0, 21)}…` : row.name}</text>
              <text x={LEFT - 12} y={y + 20} fontSize="12" textAnchor="end" fill="var(--color-ink-2)">{row.project.length > 14 ? `${row.project.slice(0, 13)}…` : row.project}</text>
              {row.bars.map((b, j) => (
                  <rect key={j} x={x(b.from)} y={y + 6} width={Math.max(x(b.to) - x(b.from), 3)} height={ROW - 12} rx="4" fill={color}>
                  <title>{`${sessionName(b.session)}, ${clock(new Date(b.from))} to ${clock(new Date(b.to))}`}</title>
                </rect>
              ))}
              {row.planned.map((t) => (
                <rect key={t} x={x(t)} y={y + 6} width={x(t + 30 * 60_000) - x(t)} height={ROW - 12} rx="4" fill="var(--color-sheet)" stroke="var(--color-ink)" strokeWidth="1.5" strokeDasharray="5 4">
                  <title>{`${row.name}, scheduled at ${clock(new Date(t))}`}</title>
                </rect>
              ))}
            </g>
          )
        })}
        {now >= start && now < end && (
          <g>
            <path d={`M${x(now)} ${TOP - 8}V${height}`} stroke="var(--color-stop)" strokeWidth="2.5" />
            <text x={x(now) + 6} y={TOP - 14} fontSize="13" fontWeight="800" fill="var(--color-stop)">Now</text>
          </g>
        )}
      </svg>
    </div>
  )
}

function Card({ row, chat }: { row: Row; chat?: string }) {
  const latest = row.sessions[0]
  const models = [...new Set(row.sessions.map(modelName).filter(Boolean))]
  return (
    <li className="min-w-0 border-t border-rule py-3">
      <b className="break-words font-semibold">{row.name}</b>
      <p className="break-words text-sm text-ink-2">{row.tool} in {row.project} · {row.sessions.length} {row.sessions.length === 1 ? 'chat' : 'chats'} · {ago(latest.last)}</p>
      {models.length > 0 && <p className="break-words text-sm text-ink-2">{models.join(' · ')}</p>}
      <ul className="mt-2 space-y-1.5 text-sm">
        {preview(row.sessions, chat).map((s) => {
          const status = sessionLamp(s)
          return (
            <li key={s.log} data-chat={s.log} aria-current={s.log === chat || undefined} className={`flex items-start gap-2 ${s.log === chat ? MARKED : ''}`}>
              <span className="mt-1 flex [&>i]:shadow-none" aria-hidden="true"><Lamp state={status} /></span>
              <span className="min-w-0 break-words">
                {sessionName(s)}
                <span className="block text-ink-2">{[LAMP_LABEL[status], s.branch, clock(s.last)].filter(Boolean).join(' · ')}</span>
              </span>
            </li>
          )
        })}
      </ul>
    </li>
  )
}

// A chat whose notification you clicked.
const MARKED = 'rounded-md outline-2 outline-offset-2 outline-wait'

export function Roster({ selected, onSelect, onWorktree, orders, focus }: { selected?: string; onSelect: (id?: string) => void; onWorktree: (repo: string, worktree: string) => void; orders: ReturnType<typeof useOrders>; focus?: Focus }) {
  const chat = focus?.chat
  const [panelWidth, setPanelWidth] = usePanelWidth()
  const { data, error } = useJson<RosterData>('/api/roster', 5000)
  // Once per click, but on each poll until the chat shows up, since the notification can come from a newer read than this list.
  // shortcut: a chat with no time today (a notification from before midnight) has no row to scroll to, render it apart if that comes up.
  const scrolledAt = useRef<number>(undefined)
  useEffect(() => {
    const target = pendingFocus(focus, scrolledAt.current)
    const row = target && document.querySelector(`[data-chat="${CSS.escape(target)}"]`)
    if (row) (row.scrollIntoView({ block: 'center' }), (scrolledAt.current = focus!.at))
  }, [focus, data])
  const now = new Date()
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (error) return <p className="p-5">{error}</p>
  if (!data) return <p className="p-5 text-ink-2">Reading today's sessions</p>
  const rows = dayRows(data.sessions, data.schedules, day)
  const working = rows.filter((r) => r.sessions.length)
  const asking = data.sessions.filter((s) => s.asking)

  return (
    <div style={{ '--run-w': `${panelWidth}px` } as CSSProperties} className={`grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] ${selected ? 'lg:grid-cols-[minmax(0,1fr)_var(--run-w)]' : ''}`}>
    <div className="min-h-0 min-w-0 lg:overflow-y-auto">
      <div className="flex flex-wrap items-baseline gap-x-4 px-5 pt-5 pb-4 sm:px-7">
        <h1 className="text-3xl font-bold tracking-tight">Today</h1>
        <span className="text-sm text-ink-2">{day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
      </div>

      {asking.length > 0 && (
        <section className="overview-surface mx-5 mb-5 px-4 py-3 sm:mx-7 sm:px-5" aria-labelledby="waiting-chats">
          <div className="flex items-center gap-2.5">
            <span className="size-2.5 shrink-0 rounded-full bg-wait" aria-hidden="true" />
            <h2 id="waiting-chats" className="text-lg font-semibold">Waiting for you <span className="ml-1 rounded-full bg-since px-2 py-0.5 text-sm font-semibold tabular-nums">{asking.length}</span></h2>
          </div>
          <ul className="mt-2">
            {asking.map(({ worktree, ...s }) => (
              <li key={s.log} data-chat={s.log} aria-current={s.log === chat || undefined} className={`flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-rule py-3 ${s.log === chat ? MARKED : ''}`}>
                <div className="min-w-0 break-words">
                  <b>{sessionName(s)}</b>
                  <p className="text-sm text-ink-2">
                    {s.project}{(s.branch || worktree?.branch) && <> · <code className="font-mono">{s.branch || worktree?.branch}</code></>}
                    {' · '}{s.agent || s.tool}
                  </p>
                </div>
                {worktree && <button className="min-h-9 rounded-lg border border-rule bg-sheet px-3 text-sm font-semibold hover:bg-panel" aria-label={`View worktree for ${sessionName(s)}`} onClick={() => onWorktree(worktree.repo, worktree.path)}>View worktree</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <NeedsYou orders={orders} onSelect={onSelect} />

      <section className="px-5 pb-4 sm:px-7" aria-label="This PC">
        <h2 className="text-lg font-semibold">This PC <span className="text-sm font-normal text-ink-2">{data.host}, {working.length === 1 ? '1 agent' : `${working.length} agents`} at work today</span></h2>
        {working.length === 0 && <p className="mt-1 text-ink-2">Nothing has run on this PC today yet.</p>}
        {data.logs.unread > 0 && <p className="mt-1 text-ink-2">{data.logs.unread} of {data.logs.files} session logs couldn't be read. Claude Code or Codex may have changed their log format, so some chats may be missing.</p>}
        <ul className="mt-2 grid gap-x-8 sm:grid-cols-2 xl:grid-cols-3">{working.map((r) => <Card key={r.key} row={r} chat={chat} />)}</ul>
      </section>

      <RunList selected={selected} onSelect={onSelect} />
      {rows.length > 0 && <div className="mx-5 sm:mx-7"><Timetable rows={rows} day={day} /></div>}

      <div className="grid gap-8 px-5 py-5 sm:px-7 md:grid-cols-2">
        <section aria-label="Scheduled">
          <h2 className="font-semibold">Scheduled</h2>
          {data.schedules.length === 0 && <p className="mt-1 text-ink-2">No schedules found.</p>}
          <ul className="mt-1">
            {data.schedules.map((s) => (
              <li key={s.file} className="flex items-baseline gap-2 border-t border-rule py-2">
                <Lamp />
                <span>
                  <b>{s.name}</b>
                  <span className="block text-ink-2">{s.tool}, {describe(s.rule)}{s.active ? `. Next: ${when(nextTime(s.rule, now)) ?? 'not this week'}` : '. Paused'}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-2">Read from Codex automations. Claude's scheduled tasks and Windows Task Scheduler aren't read yet.</p>
        </section>
        <section aria-label="Elsewhere">
          <h2 className="font-semibold">Cloud and other machines</h2>
          <p className="mt-1 text-ink-2">Their logs stay where they ran, so they don't show here. Their orders appear under Needs you, in projects where orders are on. Other machines come at step 14.</p>
        </section>
      </div>
    </div>
    {selected && <RunPanel key={selected} width={panelWidth} onWidth={setPanelWidth} id={selected} onClose={() => onSelect(undefined)} onSent={() => orders.check()} onOpen={onSelect} />}
    </div>
  )
}
