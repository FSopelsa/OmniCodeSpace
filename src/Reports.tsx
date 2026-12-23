import { useRef, useState, type CSSProperties } from 'react'
import type { Card } from '../server/cards.ts'
import type { Run } from '../server/runs.ts'
import { RunReportReader } from './ReportReader.tsx'
import { usePanelWidth } from './panel-width.ts'
import { RunPanel, StartDialog } from './Runs.tsx'
import { button, post, primary, useJson } from './ui.tsx'

const KIND = { review: 'Review', fix: 'Fix', check: 'Check', run: 'Run' }
const GROUPS: [Card['state'], string][] = [['needs you', 'Needs you'], ['working', 'Working'], ['done', 'Done']]
const code = 'font-mono text-code'

// What the Agents tab label counts: cards you haven't opened, and cards that need you.
export const needsYou = (cards: Card[]) => cards.filter((c) => c.isNew || c.state === 'needs you').length

function ReportCard({ card, runs, open, onOpen, onRead, onChanged }: { card: Card; runs: Run[]; open?: string; onOpen: (id: string) => void; onRead: (id: string, title: string) => void; onChanged: () => void }) {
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
  const document = isReview && review.ended ? review : latest

  return (
    <li className="min-w-0 border-t border-rule py-4">
      <p className="flex items-baseline gap-2">
        {card.isNew && <span className="rounded-md bg-ink px-1.5 text-xs font-bold text-sheet">New</span>}
        <b className={`line-clamp-2 ${card.isNew ? 'font-bold' : 'font-semibold'}`}>{card.title}</b>
      </p>
      <p className="text-sm break-words text-ink-2">{card.project} · <code className={code}>{card.branch}</code>{isReview && ` · ${score}`}</p>
      {card.reason && <p className="text-sm font-semibold">{card.reason[0].toUpperCase() + card.reason.slice(1)}.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {document
          ? <button onClick={() => onRead(document.id, card.title)} className={primary}>Read report</button>
          : <button onClick={() => onOpen(card.runs.at(-1)!.id)} className={primary}>Open run</button>}
        {isReview && card.state !== 'done' && card.state !== 'working' && after && <button onClick={() => setFixing(true)} className={button}>Fix these findings</button>}
        {card.maybe.length > 0 && card.state !== 'working' && <button onClick={() => act('/api/runs/check', review.id, (r: Run) => (onOpen(r.id), 'Check started.'))} disabled={busy} className={button}>Check</button>}
        {(card.dirty || card.unpushed > 0) && card.state !== 'working' && latest && (
          <button onClick={() => act('/api/runs/push', latest.id, (r: { note: string }) => r.note)} disabled={busy} className={button}>Commit and push</button>
        )}
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer rounded-sm font-semibold">Runs and checkout</summary>
        <ul className="mt-2 divide-y divide-rule">
          {card.runs.map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-1.5">
              <span>{KIND[r.kind]}{r.agent && ` as ${r.agent.replace(/^[^/]+\//, '')}`} · {r.note}</span>
              {r.ended && r.id !== document?.id && <button onClick={() => onRead(r.id, `${KIND[r.kind]} · ${card.title}`)} className="underline underline-offset-2">Read {KIND[r.kind].toLowerCase()}</button>}
              <button onClick={() => onOpen(r.id)} aria-current={r.id === open} className="underline underline-offset-2">Open run</button>
            </li>
          ))}
        </ul>
        {card.maybe.map((m) => <p key={m.n}>Finding {m.n} may be fixed in <code className={code}>{m.sha}</code></p>)}
        <p className="mt-2 break-words">Check out <code className={`${code} select-all`}>git switch {card.branch}</code></p>
        {card.worktree && <p>Worktree <code className={`${code} select-all break-all`}>cd "{card.worktree}"</code></p>}
      </details>
      {note && <p role="status" className="mt-1 text-sm">{note}</p>}
      {fixing && after && <StartDialog repos={[]} after={after} onClose={() => setFixing(false)} onStarted={(r) => (setFixing(false), onChanged(), onOpen(r.id))} />}
    </li>
  )
}

export function Reports({ initial }: { initial?: string }) {
  const [panelWidth, setPanelWidth] = usePanelWidth()
  const [version, setVersion] = useState(0)
  const { data, error } = useJson<Card[]>(`/api/runs/cards?v=${version}`, 15_000)
  const { data: runs } = useJson<Run[]>(`/api/runs?v=${version}`, 15_000)
  // Keeps the cards on screen while the ones after a click load, so a card's note isn't lost.
  const last = useRef<Card[]>(undefined)
  if (data) last.current = data
  const cards = last.current
  const [open, setOpen] = useState(initial)
  const [reading, setReading] = useState<{ id: string; title: string }>()
  const changed = () => setVersion((v) => v + 1)

  return (
    <div style={{ '--run-w': `${panelWidth}px` } as CSSProperties} className={`grid min-h-0 grid-cols-[minmax(0,1fr)] ${open ? 'xl:grid-cols-[minmax(0,1fr)_var(--run-w)]' : ''}`}>
      <div className="min-w-0">
        <h2 className="text-xl font-semibold">Reports</h2>
        {error && <p role="alert" className="mt-2 text-stop">{error}</p>}
        {!cards && !error && <p role="status" className="mt-2 text-ink-2">Loading reports…</p>}
        {cards?.length === 0 && <p className="mt-2 text-ink-2">No runs started from here yet.</p>}
        {GROUPS.map(([state, title]) => {
          const list = (cards ?? []).filter((c) => c.state === state)
          if (!list.length) return null
          return (
            <details key={state} open={state !== 'done'} className="mt-4">
              <summary className="cursor-pointer text-lg font-semibold">{title} <span className="font-normal text-ink-2">{list.length}</span></summary>
              <ul>{list.map((c) => <ReportCard key={c.key} card={c} runs={runs ?? []} open={open} onOpen={setOpen} onRead={(id, title) => setReading({ id, title })} onChanged={changed} />)}</ul>
            </details>
          )
        })}
      </div>
      {open && <RunPanel key={open} at="xl" width={panelWidth} onWidth={setPanelWidth} id={open} onClose={() => (setOpen(undefined), changed())} onOpen={setOpen} />}
      {reading && <RunReportReader id={reading.id} title={reading.title} onClose={() => { setReading(undefined); changed() }} onOpenRun={() => setOpen(reading.id)} />}
    </div>
  )
}
