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

// Where another example runs the same lines as the shown one: the shown rows it shares, up to its last shared point,
// and whether it leaves there. Null when they share nothing.
export function sharedPath(shown: Pick<FlowStep, 'file' | 'line'>[], other: Pick<FlowStep, 'file' | 'line'>[]) {
  const mine = keys(shown)
  const theirs = keys(other)
  const last = theirs.findLastIndex((k) => mine.includes(k))
  if (last < 0) return null
  const end = mine.indexOf(theirs[last])
  const rows = mine.flatMap((k, i) => (i <= end && theirs.includes(k) ? [i] : []))
  return { rows, end, leaves: last < other.length - 1 || end < shown.length - 1 }
}

export const typeOf = (s: Pick<FlowStep, 'type' | 'value'>) =>
  s.type ?? (s.value === null ? 'null' : Array.isArray(s.value) ? `array of ${s.value.length}` : typeof s.value)
