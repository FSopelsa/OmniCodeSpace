import type { FlowStep } from '../server/flows.ts'

// Each step as file:line plus how often that line came before, so a line a loop passes twice stays two places.
export function keys(steps: Pick<FlowStep, 'file' | 'line'>[]) {
  const seen = new Map<string, number>()
  return steps.map((s) => {
    const at = `${s.file}:${s.line}`
    const n = seen.get(at) ?? 0
    seen.set(at, n + 1)
    return `${at}#${n}`
  })
}

// Where another example runs the same lines as the shown one: the shown rows it shares, so its dashed lane ends at its
// last shared point, and the shared rows it leaves from, where its next step isn't the shown one's. Null when they share nothing.
export function sharedPath(shown: Pick<FlowStep, 'file' | 'line'>[], other: Pick<FlowStep, 'file' | 'line'>[]) {
  const mine = keys(shown)
  const theirs = keys(other)
  const rows = mine.flatMap((k, i) => (theirs.includes(k) ? [i] : []))
  if (!rows.length) return null
  return { rows, splits: rows.filter((i) => theirs[theirs.indexOf(mine[i]) + 1] !== mine[i + 1]) }
}

export const typeOf = (s: Pick<FlowStep, 'type' | 'value'>) =>
  s.type ?? (s.value === null ? 'null' : Array.isArray(s.value) ? `array of ${s.value.length}` : typeof s.value)
