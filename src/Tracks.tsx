import { useEffect, useRef } from 'react'
import type { Commit, Compared, Worktree } from '../server/git.ts'
import type { Session } from '../server/sessions.ts'
import { layout, standing, trackNames } from './lanes.ts'
import { CommitLine, HoverCard, useHover } from './parts.tsx'
import { HALO, LAMP_LABEL, Lamp, ago, modelName, sessionLamp, sessionName } from './ui.tsx'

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
  // Where each branch is checked out, shown when you hover it.
  worktrees?: Worktree[]
}

// shortcut: commits whose parent is older than the 60-commit window just end, draw a stub if that ever confuses.
export function Tracks({ commits, sessions, seen, fresh, selected, onSelect, compared, worktrees }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const { target, show, hide } = useHover()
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
    return [{ c, p, session, ref, caption }]
  })

  const bySha = new Map(commits.map((c) => [c.sha, c]))
  const names = trackNames(commits, placed)
  // Commits main already has. Children come before parents, so one pass from main's tip reaches them all.
  const base = compared?.base
  const inBase = new Set<string>()
  for (const c of commits) if (inBase.has(c.sha) || (base && c.refs.includes(base))) [c.sha, ...c.parents].forEach((sha) => inBase.add(sha))
  const branch = (name: string) => {
    const session = tips.get(name)
    const lamp = session && sessionLamp(session)
    const tip = commits.find((c) => c.refs.includes(name))
    const path = worktrees?.find((w) => w.branch === name)?.path
    return (
      <>
        <p className="text-base font-semibold">{name}</p>
        {standing(compared, name) && <p className="text-ink-2">{standing(compared, name)}</p>}
        {path && <p className="font-mono text-xs text-ink-2">{path}</p>}
        {tip && <CommitLine commits={commits} head={tip.sha} />}
        {session && lamp && (
          <div className="grid gap-1 border-t border-rule pt-2">
            <div className="flex flex-wrap items-center gap-x-2">
              <Lamp state={lamp} />
              <b>{sessionName(session)}</b>
              {LAMP_LABEL[lamp] && <span className="text-ink-2">{LAMP_LABEL[lamp]}</span>}
            </div>
            <p className="text-ink-2">{[session.agent ? `${session.tool} as ${session.agent}` : session.tool, modelName(session), ago(session.last)].filter(Boolean).join(' · ')}</p>
          </div>
        )}
      </>
    )
  }
  const card = (id: string) => {
    const [kind, from, to] = id.split(':')
    const c = bySha.get(from)
    // The 5-second refresh can drop or move the hovered commit, such as after a rebase.
    if (!c || (kind === 'edge' && !bySha.has(to)) || (kind === 'branch' && !c.refs.length)) return null
    if (kind === 'branch') {
      return <>{branch(c.refs[0])}{c.refs.length > 1 && <p className="text-ink-2">Also {c.refs.slice(1).join(', ')}</p>}</>
    }
    if (kind === 'edge') {
      const merge = edges.some((e) => e.from === from && e.to === to && e.merge)
      const name = names.get(merge ? from : to)
      const fork = !merge && at.get(from)?.lane !== at.get(to)?.lane
      return (
        <>
          {name ? branch(name) : <p className="text-base font-semibold">{merge ? 'A merged branch' : 'An unnamed branch'}</p>}
          {merge && <p className="border-t border-rule pt-2">Merged into {names.get(to) ?? 'another branch'} by</p>}
          {fork && <p className="border-t border-rule pt-2">Branched off {names.get(from) ?? 'another branch'} at</p>}
          {(merge || fork) && <CommitLine commits={commits} head={merge ? to : from} />}
        </>
      )
    }
    const name = names.get(c.sha)
    return (
      <>
        <p className="text-base font-semibold">{c.subject}</p>
        <p className="text-ink-2"><code className="font-mono font-semibold text-ink">{c.sha.slice(0, 8)}</code> · {c.agent || c.author}, {ago(c.date)}</p>
        {c.madeOn && <p className="text-ink-2">Made {c.madeOn}</p>}
        {c.why && <p>Why: {c.why}</p>}
        {name && <p className="text-ink-2">On {name}{c.parents.length > 1 && ', a merge'}</p>}
        {base && <p>{inBase.has(c.sha) ? `In ${base}` : `Not in ${base} yet`}</p>}
        {c.refs.map((r) => <p key={r}><b>{r}</b>{standing(compared, r) && <span className="text-ink-2">, {standing(compared, r)}</span>}</p>)}
        {fresh.includes(c.sha) && <p className="text-ink-2">New since last visit</p>}
        {c.sha === seen && <p className="text-ink-2">Last visit saw up to here</p>}
      </>
    )
  }

  const content = target && card(target.id)

  return (
    <div ref={box} className="tracks-canvas" tabIndex={0} role="region" aria-label="Scrollable commit diagram">
      <svg width="100%" height={height} style={{ minWidth: width }} role="img" aria-label={`Commit tracks, ${commits.length} recent commits across ${lanes} lanes. The same commits are listed below.`}
        onPointerOver={(e) => { if (e.pointerType !== 'touch') show(e.target) }} onPointerLeave={hide} onClick={hide}>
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
          // The wide clear stroke makes the thin track easy to hover.
          return (
            <g key={`${e.from}-${e.to}`} data-node={`edge:${e.from}:${e.to}`}>
              <path d={d} fill="none" strokeWidth="14" stroke="transparent" />
              <path d={d} fill="none" strokeWidth="3.5" strokeLinejoin="round" stroke={COLORS[(e.merge ? a.lane : b.lane) % COLORS.length]} />
            </g>
          )
        })}

        {commits.map((c) => {
          const p = at.get(c.sha)!
          const on = c.sha === selected
          return (
            <g key={c.sha} data-node={`commit:${c.sha}`} onClick={() => onSelect(c.sha)} className="cursor-pointer">
              <circle cx={px(p.x)} cy={py(p.lane)} r="12" fill="transparent" />
              <circle cx={px(p.x)} cy={py(p.lane)} r={on ? 7 : 5} fill={on ? 'var(--color-accent)' : 'var(--workspace-canvas)'} stroke={on ? 'var(--color-accent)' : 'var(--color-ink)'} strokeWidth="2" />
            </g>
          )
        })}

        {labels.map(({ c, p, session, ref, caption }) => {
          const lamp = session ? sessionLamp(session) : 'off'
          return (
            <g key={c.sha} data-node={`branch:${c.sha}`} fontSize="12">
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
      {content && target && <HoverCard id="tracks-preview" node={target.node}>{content}</HoverCard>}
    </div>
  )
}
