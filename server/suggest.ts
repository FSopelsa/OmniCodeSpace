import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { EFFORTS } from './agents.ts'
import type { Bench, Candidate } from './benchmarks.ts'
import type { Rating } from './ratings.ts'
import type { Tool } from './runs.ts'

export { applyPick } from '../src/apply-pick.ts'

const FOCUS = ['general', 'engineering', 'tooluse', 'design'] as const
export type Focus = typeof FOCUS[number]
export type Weights = { quality: number; cost: number; speed: number; focus: Focus[] }
export type WeightsEntry = {
  weights: Weights
  savedAt: string
  applied?: { tool: Tool; model: string; effort: string; at: string; dataAsOf: string }
}
export type Row = {
  tool: Tool; model: string; effort: string; score: number; partial: string[]
  numbers: { source: 'aa' | 'openrouter'; metric: string; value: number | null; asOf: string; allEfforts?: boolean }[]
  stars: { avg: number; count: number; latest: string } | null
  usedHere: boolean
}

export function defaultWeights(agentName: string): Weights {
  switch (agentName) {
    case 'implementer':
    case 'bug-fixer': return { quality: 8, cost: 5, speed: 2, focus: ['general', 'engineering', 'tooluse'] }
    case 'reviewer': return { quality: 9, cost: 3, speed: 1, focus: ['general', 'engineering'] }
    case 'test-writer': return { quality: 6, cost: 7, speed: 2, focus: ['engineering', 'tooluse'] }
    case 'docs-writer': return { quality: 5, cost: 7, speed: 4, focus: ['general'] }
    default: return { quality: 6, cost: 5, speed: 3, focus: ['general', 'tooluse'] }
  }
}

const weightsFile = () => process.env.OMNI_WEIGHTS ?? join(homedir(), '.omni', 'weights.json')
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const isDate = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value))

function weightsError(weights: unknown) {
  if (!object(weights)) return 'Provide weights.'
  const { quality, cost, speed, focus } = weights
  if (![quality, cost, speed].every((value) => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10)) {
    return 'Use whole numbers from 0 to 10 for weights.'
  }
  if (quality === 0 && cost === 0 && speed === 0) return 'Weights cannot all be zero.'
  if (!Array.isArray(focus) || !focus.length || !focus.every((value) => FOCUS.includes(value))) {
    return 'Choose at least one valid focus.'
  }
}

function validApplied(value: unknown) {
  return object(value) && (value.tool === 'Codex' || value.tool === 'Claude Code') && typeof value.model === 'string'
    && value.model.length > 0 && typeof value.effort === 'string' && EFFORTS.includes(value.effort)
    && isDate(value.at) && isDate(value.dataAsOf)
}

export async function readWeights(file = weightsFile()): Promise<Record<string, WeightsEntry>> {
  try {
    const entries: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (object(entries) && Object.values(entries).every((entry) => object(entry) && !weightsError(entry.weights)
      && isDate(entry.savedAt) && (entry.applied === undefined || validApplied(entry.applied)))) {
      return entries as Record<string, WeightsEntry>
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
  }
  throw new Error(`The weights file couldn't be read, so it was left alone: ${file}`)
}

// Serialize read-modify-write so overlapping requests keep each other's changes.
let lastWrite = Promise.resolve()

export async function saveWeights(agentKey: string, entry: Partial<WeightsEntry>, file = weightsFile()): Promise<WeightsEntry> {
  if (entry.weights !== undefined) {
    const error = weightsError(entry.weights)
    if (error) throw new Error(error)
  }
  if (entry.applied !== undefined && !validApplied(entry.applied)) throw new Error('Invalid applied pick or effort.')
  if (entry.savedAt !== undefined && !isDate(entry.savedAt)) throw new Error('Invalid weight date.')

  const write = lastWrite.then(async () => {
    const entries = await readWeights(file)
    const previous = Object.hasOwn(entries, agentKey) ? entries[agentKey] : undefined
    const applied = entry.applied ?? previous?.applied
    const saved: WeightsEntry = {
      weights: entry.weights ?? previous?.weights ?? defaultWeights(agentKey.slice(agentKey.lastIndexOf('/') + 1)),
      savedAt: entry.savedAt ?? (entry.weights === undefined ? previous?.savedAt : undefined) ?? new Date().toISOString(),
      ...(applied && { applied }),
    }
    const tmp = `${file}.${randomUUID()}.tmp`
    await mkdir(dirname(file), { recursive: true })
    try {
      await writeFile(tmp, JSON.stringify({ ...entries, [agentKey]: saved }, null, 2))
      await rename(tmp, file)
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => {})
      throw e
    }
    return saved
  })
  lastWrite = write.then(() => {}, () => {})
  return write
}

const TAU_BENCH = 'tau_bench_verified_airline'
const DESIGN_CATEGORIES = ['codecategories', 'website', 'uicomponent']

function mean(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
}

function scale(values: (number | null)[]) {
  const present = values.filter((value) => value !== null)
  const min = Math.min(...present)
  const max = Math.max(...present)
  return values.map((value) => value === null ? null : min === max ? 0.5 : (value - min) / (max - min))
}

export function rank(cands: Candidate[], w: Weights, ratings: Rating[], seenModels: string[], sources: Pick<Bench, 'aa' | 'openrouter'> = {}): Row[] {
  const focus = [...new Set(w.focus)]
  const metrics = cands.map(({ aa, evals, arena }) => {
    const tau = evals.find(({ type }) => type === TAU_BENCH)
    const design = DESIGN_CATEGORIES.map((category) => arena.find((entry) => entry.category === category)?.elo ?? null)
    const quality: Record<Focus, number | null> = {
      general: aa?.intelligence ?? null,
      engineering: aa?.engineering ?? null,
      tooluse: tau?.accuracy ?? null,
      design: mean(design.filter((value) => value !== null)),
    }
    // τ-bench cost is per airline task, AA's is per AA suite run: different scales, so only AA's is scored.
    const cost = aa?.costPerTask ?? null
    const speed = aa?.outputSpeed ?? null
    const numbers: Row['numbers'] = []
    if (aa) {
      for (const metric of ['intelligence', 'engineering', 'costPerTask', 'outputSpeed'] as const) {
        numbers.push({ source: 'aa', metric, value: aa[metric], asOf: sources.aa?.asOf ?? '' })
      }
    }
    if (tau) {
      numbers.push(
        { source: 'openrouter', metric: TAU_BENCH, value: tau.accuracy, asOf: tau.asOf, allEfforts: true },
        { source: 'openrouter', metric: 'costPerTask', value: tau.costPerTask, asOf: tau.asOf, allEfforts: true },
      )
    }
    if (arena.length) {
      DESIGN_CATEGORIES.forEach((metric, i) => {
        numbers.push({ source: 'openrouter', metric, value: design[i], asOf: sources.openrouter?.asOf ?? '', allEfforts: true })
      })
    }
    return { quality, cost, speed, numbers }
  })

  const quality = focus.map((name) => scale(metrics.map((row) => row.quality[name])))
  const cost = scale(metrics.map((row) => row.cost === null || row.cost < 0 ? null : -Math.log10(Math.max(row.cost, Number.MIN_VALUE))))
  const speed = scale(metrics.map((row) => row.speed))
  const seen = new Set(seenModels)
  const rows: Row[] = []
  cands.forEach(({ tool, model, effort }, i) => {
    const scores = quality.map((values) => values[i])
    if (scores.every((score) => score === null)) return
    // A missing focus value counts as the lowest, so one strong benchmark can't stand in for the others.
    const qualityScore = mean(scores.map((score) => score ?? 0))!

    const partial: string[] = focus.filter((_, j) => scores[j] === null)
    let total = qualityScore * w.quality
    let weight = w.quality
    for (const [name, score] of [['cost', cost[i]], ['speed', speed[i]]] as const) {
      if (score !== null) {
        total += score * w[name]
        weight += w[name]
      } else if (w[name] > 0) {
        partial.push(name)
      }
    }

    const matching = ratings.filter((rating) => rating.tool === tool && rating.model === model && rating.effort === effort)
    const stars = matching.length ? {
      avg: matching.reduce((sum, rating) => sum + rating.stars, 0) / matching.length,
      count: matching.length,
      latest: matching.reduce((latest, { at }) => Date.parse(at) > Date.parse(latest) ? at : latest, matching[0].at),
    } : null
    rows.push({ tool, model, effort, score: weight ? total / weight : 0, partial, numbers: metrics[i].numbers, stars, usedHere: seen.has(model) })
  })
  return rows.sort((a, b) => b.score - a.score).slice(0, 10)
}
