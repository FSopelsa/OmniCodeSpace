import { useRef, useState } from 'react'
import type { Card } from '../server/cards.ts'
import type { Run } from '../server/runs.ts'
import { RunPanel, StartDialog } from './Runs.tsx'
import { button, post, primary, useJson } from './ui.tsx'

const KIND = { review: 'Review', fix: 'Fix', check: 'Check', run: 'Run' }
const GROUPS: [Card['state'], string][] = [['needs you', 'Needs you'], ['working', 'Working'], ['done', 'Done']]
const code = 'font-mono text-[13px]'

// What the Agents tab label counts: cards you haven't opened, and cards that need you.
export const needsYou = (cards: Card[]) => cards.filter((c) => c.isNew || c.state === 'needs you').length

function ReportCard({ card, runs, open, onOpen, onChanged }: { card: Card; runs: Run[]; open?: string; onOpen: (id: string) => void; onChanged: () => void }) {
  const [fixing, setFixing] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [review] = card.runs
  // A fix carries on from the newest ended run, so it finds that run's folder and branch.
  const latest = [...card.runs].reverse().find((r) => r.ended)
  const after = runs.find((r) => r.id === latest?.id)
  const act = async (path: string, id: string, done: (body: any) => string) => {
    setBusy(true)
    try {
      setNote(done(await post(path, { id })))
      onChanged()
    } catch (e) {
      setNote((e as Error).message)
    }
    setBusy(false)
  }
  const score = card.total === null ? (card.fixed ? `findings not numbered, ${card.fixed} fixed` : 'findings not numbered') : `${card.fixed}/${card.total} fixed`
  const isReview = review.kind === 'review'

  return (
    <li className={`border-t border-rule py-3 ${card.state === 'needs you' ? 'border-l-4 border-l-wait pl-3' : ''}`}>
      <p className="flex items-baseline gap-2">
        {card.isNew && <span className="rounded-sm bg-ink px-1.5 text-xs font-bold text-sheet">New</span>}
        <b className={`line-clamp-2 ${card.isNew ? 'font-extrabold' : 'font-semibold'}`}>{card.title}</b>
      </p>
      <p className="text-sm text-ink-2">{card.project}, on <span className={code}>{card.branch}</span>{isReview && `. ${score}`}</p>
      {card.reason && <p className="text-sm font-semibold">{card.reason[0].toUpperCase() + card.reason.slice(1)}.</p>}
      {card.maybe.map((m) => <p key={m.n} className="text-sm">Finding {m.n} maybe fixed in <span className={code}>{m.sha}</span></p>)}
      <ul className="mt-1 text-sm">
        {card.runs.map((r) => (
          <li key={r.id}>
            <button onClick={() => onOpen(r.id)} aria-current={r.id === open} className={`text-left underline-offset-2 hover:underline ${r.id === open ? 'font-semibold' : ''}`}>
              {KIND[r.kind]}{r.agent && ` as ${r.agent.replace(/^[^/]+\//, '')}`}, {r.note}
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap gap-2">
        {isReview && card.state !== 'done' && card.state !== 'working' && after && <button onClick={() => setFixing(true)} className={primary}>Fix these findings</button>}
        {card.maybe.length > 0 && card.state !== 'working' && <button onClick={() => act('/api/runs/check', review.id, (r: Run) => (onOpen(r.id), 'Check started.'))} disabled={busy} className={button}>Check</button>}
        {(card.dirty || card.unpushed > 0) && card.state !== 'working' && latest && (
          <button onClick={() => act('/api/runs/push', latest.id, (r: { note: string }) => r.note)} disabled={busy} className={button}>Commit and push</button>
        )}
        {isReview && <button onClick={() => onOpen(review.id)} className={button}>Open review.md</button>}
      </div>
      <p className="mt-2 text-sm">Check out: <code className={`${code} select-all`}>git switch {card.branch}</code></p>
      {card.worktree && <p className="text-sm">Or open its worktree: <code className={`${code} select-all break-all`}>cd "{card.worktree}"</code></p>}
      {note && <p role="status" className="mt-1 text-sm">{note}</p>}
      {fixing && after && <StartDialog repos={[]} after={after} onClose={() => setFixing(false)} onStarted={(r) => (setFixing(false), onChanged(), onOpen(r.id))} />}
    </li>
  )
}

export function Reports() {
  const [version, setVersion] = useState(0)
  const { data, error } = useJson<Card[]>(`/api/runs/cards?v=${version}`, 15_000)
  const { data: runs } = useJson<Run[]>(`/api/runs?v=${version}`, 15_000)
  // Keeps the cards on screen while the ones after a click load, so a card's note isn't lost.
  const last = useRef<Card[]>(undefined)
  if (data) last.current = data
  const cards = last.current
  const [open, setOpen] = useState<string>()
  const changed = () => setVersion((v) => v + 1)

  return (
    <div className={`grid min-h-0 grid-cols-1 ${open ? 'xl:grid-cols-[1fr_440px]' : ''}`}>
      <div className="min-w-0">
        <h2 className="text-xl font-extrabold">Reports</h2>
        <p className="text-ink-2">One card per branch: a review or run, and every fix and check that carried on from it.</p>
        {error && <p role="alert" className="mt-2 text-stop">{error}</p>}
        {cards?.length === 0 && <p className="mt-2 text-ink-2">No runs started from here yet.</p>}
        {GROUPS.map(([state, title]) => {
          const list = (cards ?? []).filter((c) => c.state === state)
          if (!list.length) return null
          return (
            <details key={state} open={state !== 'done'} className="mt-4">
              <summary className="cursor-pointer text-lg font-extrabold">{title} <span className="font-normal text-ink-2">{list.length}</span></summary>
              <ul>{list.map((c) => <ReportCard key={c.key} card={c} runs={runs ?? []} open={open} onOpen={setOpen} onChanged={changed} />)}</ul>
            </details>
          )
        })}
      </div>
      {open && <RunPanel key={open} id={open} onClose={() => (setOpen(undefined), changed())} onOpen={setOpen} />}
    </div>
  )
}
