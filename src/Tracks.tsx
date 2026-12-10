import { useEffect, useRef } from 'react'
import type { Commit, Compared } from '../server/git.ts'
import type { Session } from '../server/sessions.ts'
import { layout, standing } from './lanes.ts'
import { HALO, sessionLamp } from './ui.tsx'

const STEP = 40
const LANE = 42
const PAD = 42
const COLORS = ['var(--color-ink)', 'var(--color-a1)', 'var(--color-a2)', 'var(--color-a3)', 'var(--color-a4)']
const shortLabel = (label: string) => label.length > 34 ? `${label.slice(0, 33)}…` : label

type Props = {
  commits: Commit[]
  sessions: Session[]
  seen?: string
  // The commits the chosen agent hasn't seen, each shaded.
  fresh: string[]
  selected?: string
  onSelect: (sha: string) => void
  // Ahead and behind main, shown when you hover a branch tip.
  compared?: Compared
}

// shortcut: commits whose parent is older than the 60-commit window just end, draw a stub if that ever confuses.
export function Tracks({ commits, sessions, seen, fresh, selected, onSelect, compared }: Props) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.scrollTo({ left: box.current.scrollWidth })
  }, [commits.length])

  const { placed, edges, lanes } = layout(commits)
  const at = new Map(placed.map((p) => [p.sha, p]))
  const px = (x: number) => PAD + x * STEP
  const py = (lane: number) => PAD + lane * LANE
  const width = px(placed.length) + 255
  const height = Math.max(py(lanes) + PAD, 216)
  const seenAt = seen ? at.get(seen) : undefined

  // The newest session on each branch stands at that branch's tip.
  const tips = new Map<string, Session>()
  for (const s of sessions) if (!tips.has(s.branch)) tips.set(s.branch, s)

  // Labels run rightwards, so walking from the newest lets a label step aside for the next one on its lane.
  const nextStart = new Map<number, number>()
  const labels = commits.flatMap((c) => {
    if (!c.refs.length) return []
    const p = at.get(c.sha)!
    const session = c.refs.flatMap((r) => tips.get(r) ?? [])[0]
    const name = session ? session.title || session.tool : ''
    const ref = shortLabel(c.refs[0])
    const caption = shortLabel(name)
    const room = Math.max(ref.length, caption.length + 5) * 7.5
    if (px(p.x) + room > (nextStart.get(p.lane) ?? Infinity)) return []
    nextStart.set(p.lane, px(p.x) - 10)
    return [{ c, p, session, ref, caption, name }]
  })

  return (
    <div ref={box} className="tracks-canvas" tabIndex={0} role="region" aria-label="Scrollable commit diagram">
      <svg width="100%" height={height} style={{ minWidth: width }} role="img" aria-label={`Commit tracks, ${commits.length} recent commits across ${lanes} lanes. The same commits are listed below.`}>
        <defs>
          <pattern id="tile" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M24 0H0V24" fill="none" stroke="var(--color-tile)" />
          </pattern>
        </defs>
        <rect width="100%" height={height} fill="url(#tile)" />
        {fresh.map((sha) => {
          const p = at.get(sha)
          return p && <rect key={sha} x={px(p.x) - STEP / 2} width={STEP} height={height} fill="var(--color-since)" />
        })}
        {seenAt && <path d={`M${px(seenAt.x)} 0V${height}`} stroke="var(--color-ink)" strokeWidth="1.5" strokeDasharray="5 5" />}

        {edges.map((e) => {
          const a = at.get(e.from)!
          const b = at.get(e.to)!
          const [ax, ay, bx, by] = [px(a.x), py(a.lane), px(b.x), py(b.lane)]
          const rise = Math.abs(by - ay)
          // Track diagrams bend at 45 degrees: a branch leaves near its parent, a merge joins near its child.
          const d = rise === 0 || rise >= bx - ax
            ? `M${ax} ${ay}L${bx} ${by}`
            : e.merge
              ? `M${ax} ${ay}H${bx - rise}L${bx} ${by}`
              : `M${ax} ${ay}L${ax + rise} ${by}H${bx}`
          return <path key={`${e.from}-${e.to}`} d={d} fill="none" strokeWidth="3.5" strokeLinejoin="round" stroke={COLORS[(e.merge ? a.lane : b.lane) % COLORS.length]} />
        })}

        {commits.map((c) => {
          const p = at.get(c.sha)!
          const on = c.sha === selected
          return (
            <g key={c.sha} onClick={() => onSelect(c.sha)} className="cursor-pointer">
              <title>{[`${c.sha.slice(0, 7)} ${c.subject}`, ...c.refs.flatMap((r) => (standing(compared, r) ? [`${r}: ${standing(compared, r)}`] : []))].join('\n')}</title>
              <circle cx={px(p.x)} cy={py(p.lane)} r="12" fill="transparent" />
              <circle cx={px(p.x)} cy={py(p.lane)} r={on ? 7 : 5} fill={on ? 'var(--color-accent)' : 'var(--workspace-canvas)'} stroke={on ? 'var(--color-accent)' : 'var(--color-ink)'} strokeWidth="2" />
            </g>
          )
        })}

        {labels.map(({ c, p, session, ref, caption, name }) => {
          const lamp = session ? sessionLamp(session) : 'off'
          return (
            <g key={c.sha} fontSize="12">
              <title>{[c.refs[0], standing(compared, c.refs[0]), name].filter(Boolean).join(' · ')}</title>
              <text x={px(p.x)} y={py(p.lane) - 13} fill="var(--color-ink)" fontWeight="700" {...HALO}>{ref}</text>
              {session && (
                <g>
                  <circle cx={px(p.x) + 21} cy={py(p.lane)} r="6" fill={lamp === 'off' ? 'var(--workspace-canvas)' : `var(--color-${lamp})`} stroke="var(--color-ink)" strokeWidth="2" />
                  <text x={px(p.x) + 33} y={py(p.lane) + 4} fill="var(--color-ink)" fontWeight="650" {...HALO}>{caption}</text>
                </g>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
