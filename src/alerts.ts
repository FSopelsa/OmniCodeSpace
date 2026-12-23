import type { Card } from '../server/cards.ts'
import type { Order } from '../server/orders.ts'
import type { Run } from '../server/runs.ts'
import { sessionLamp } from './lamp.ts'
import type { RosterSession } from './roster.ts'

// A desktop notification. It names only the project, the agent or tool, and the state, because it can show on the lock screen:
// never prompt text, commands, file names or order text, which is untrusted input.
export type Alert = { key: string; title: string; body: string; open: { view: 'roster' | 'agents'; run?: string; chat?: string } }

// The alerts that weren't there at the last poll. The first poll only records what's there, so a reload doesn't notify again.
export const fresh = (before: Set<string> | undefined, now: Alert[]) => (before ? now.filter((a) => !before.has(a.key)) : [])

export const chatAlerts = (sessions: RosterSession[]): Alert[] =>
  sessions
    .filter((s) => !s.headless && sessionLamp(s) === 'wait')
    .map((s) => ({ key: `chat:${s.log}`, title: s.project, body: `${s.agent || s.tool} is waiting for you`, open: { view: 'roster', chat: s.log } }))

const RUN = { waiting: 'waits for Allow push', finished: 'finished', failed: 'failed' } as const

// The key holds the state, so a run that waits for a push twice notifies twice.
export const runAlerts = (runs: Run[]): Alert[] =>
  runs.flatMap((r) =>
    r.verification ? [{ key: `verification:${r.id}`, title: r.project, body: 'Runtime verification ready for review', open: { view: 'roster', run: r.id } } satisfies Alert] :
    r.status in RUN ? [{ key: `run:${r.id}:${r.status}`, title: r.project, body: `${r.agent?.split('/').pop() || r.tool} ${RUN[r.status as keyof typeof RUN]}`, open: { view: 'roster', run: r.id } } satisfies Alert] : [],
  )

const ORDER = { open: 'waits for you', ready: 'is done, waiting for you to send it back' } as const

export const orderAlerts = (orders: Order[]): Alert[] =>
  orders.flatMap((o) =>
    o.state === 'open' || o.state === 'ready'
      ? [{ key: `order:${o.repo}:${o.branch}:${o.sha}:${o.state}`, title: o.project, body: `${o.ask ? 'A question' : 'An order'} for ${o.to} ${ORDER[o.state]}`, open: { view: 'roster' } } satisfies Alert]
      : [],
  )

// The same cards the Agents tab counts.
export const cardAlerts = (cards: Card[]): Alert[] =>
  cards.filter((c) => c.isNew || c.state === 'needs you').map((c) => ({ key: `card:${c.key}`, title: c.project, body: 'A report needs you', open: { view: 'agents' } }))
