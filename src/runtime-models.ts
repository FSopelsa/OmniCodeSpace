import type { BenchmarkResult, Candidate } from '../server/observability/benchmarks.ts'
import type { Change, Cost } from '../server/observability/changes.ts'

export function stats(values: number[]) {
  const n = values.length
  if (!n) return
  const mean = values.reduce((a, b) => a + b) / n
  return { mean, n, sd: n > 1 ? Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (n - 1)) : undefined }
}

export function efficiency(percent: number | undefined, cost?: Cost) {
  if (percent != null && cost && cost.usd > 0) return percent / cost.usd
}

export function scores(result: BenchmarkResult) {
  function means(c: Candidate) {
    if (!result.finished || result.failure || c.failure || !c.passed || c.samples.length < 5) return
    return { latency: stats(c.samples.map(v => v.p95))!, rps: stats(c.samples.map(v => v.rps))!, memory: stats(c.samples.map(v => v.memory))! }
  }
  const base = means(result.candidates[0])
  return result.candidates.map(c => {
    const values = means(c)
    const improvement = base && values && base.latency.mean > 0 ? 100 * (1 - values.latency.mean / base.latency.mean) : undefined
    return { ...c, values, improvement, value: efficiency(improvement, c.cost) }
  })
}

export function historical(changes: Change[]) {
  const groups = new Map<string, { name: string; gains: number[]; costs: number[]; values: number[] }>()
  for (const row of changes) {
    const r = row.comparison
    if (row.warnings.length || !r?.before.p95 || r.after.p95 == null) continue
    const { agent, model } = row.contributors[0]
    const name = [agent, model, row.category, row.cost?.kind ?? 'Cost unknown'].join(' · ')
    const group = groups.get(name) ?? { name, gains: [], costs: [], values: [] }
    const gain = (1 - r.after.p95 / r.before.p95) * 100
    group.gains.push(gain)
    if (row.cost) group.costs.push(row.cost.usd)
    const value = efficiency(gain, row.cost)
    if (value != null) group.values.push(value)
    groups.set(name, group)
  }
  return [...groups.values()]
}
