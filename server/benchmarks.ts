import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { EFFORTS } from './agents.ts'
import type { Tool } from './runs.ts'

export type SourceData = { fetchedAt: string; asOf: string; error?: string; failedAt?: string; skipped?: number }
export type AaModel = {
  slug: string; name: string; creator: string; released: string
  intelligence: number | null; engineering: number | null; costPerTask: number | null; outputSpeed: number | null
  priceIn: number | null; priceOut: number | null
}
export type OrEval = { model: string; type: string; accuracy: number | null; costPerTask: number | null; asOf: string }
export type OrArena = { model: string; category: string; elo: number | null }
export type Bench = {
  aa?: SourceData & { models: AaModel[] }
  openrouter?: SourceData & { evals: OrEval[]; arena: OrArena[] }
}
export type Candidate = { tool: Tool; model: string; effort: string; aa?: AaModel; evals: OrEval[]; arena: OrArena[] }

const benchFile = () => process.env.OMNI_BENCHMARKS ?? join(homedir(), '.omni', 'benchmarks.json')
const week = 7 * 86_400_000
const effortSuffix = new RegExp(`-(${EFFORTS.filter((effort) => effort !== 'max').join('|')})$`)

export function splitSlug(slug: string, name: string): { model: string; effort: string } | null {
  const suffix = effortSuffix.exec(slug)
  if (suffix) return { model: slug.slice(0, suffix.index), effort: suffix[1] }
  return /\(Max(?=[,)])/.test(name) ? { model: slug, effort: 'max' } : null
}

export function orModel(permaslug: string): string {
  return permaslug.slice(permaslug.indexOf('/') + 1).replace(/-\d{8}$/, '').replaceAll('.', '-')
}

export function candidates(bench: Bench, tool: Tool, codexSlugs: string[], now = Date.now()): Candidate[] {
  const cutoff = new Date(now)
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1)
  const oldest = cutoff.setUTCHours(0, 0, 0, 0)
  const codexModels = new Map(codexSlugs.map((slug) => [slug.replaceAll('.', '-'), slug]))
  const rows: Candidate[] = []
  for (const aa of bench.aa?.models ?? []) {
    const split = splitSlug(aa.slug, aa.name)
    if (!split) continue
    const { model, effort } = split
    const id = tool === 'Codex' ? codexModels.get(model) : model
    if (!id) continue
    if (tool === 'Claude Code') {
      const released = Date.parse(aa.released)
      if (aa.creator !== 'Anthropic' || !(released >= oldest && released <= now) || !/^claude-(opus|sonnet|haiku|fable)-\d+(-\d+)?$/.test(model)) continue
    }
    rows.push({ tool, model: id, effort, aa,
      evals: bench.openrouter?.evals.filter((entry) => entry.model === model) ?? [],
      arena: bench.openrouter?.arena.filter((entry) => entry.model === model) ?? [],
    })
  }
  return rows
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const numeric = (value: unknown): value is number | null => value === null || (typeof value === 'number' && Number.isFinite(value))
const strings = (value: Record<string, unknown>, keys: string[]) => keys.every((key) => typeof value[key] === 'string')
const numbers = (value: Record<string, unknown>, keys: string[]) => keys.every((key) => numeric(value[key]))
const aaNumbers = ['intelligence', 'engineering', 'costPerTask', 'outputSpeed', 'priceIn', 'priceOut']

function validSource(value: unknown): value is SourceData & Record<string, unknown> {
  return object(value) && strings(value, ['asOf', 'fetchedAt'])
    && ['error', 'failedAt'].every((key) => value[key] === undefined || typeof value[key] === 'string')
    && (value.skipped === undefined || (typeof value.skipped === 'number' && Number.isInteger(value.skipped) && value.skipped >= 0))
}

export async function readBench(file = benchFile()): Promise<Bench> {
  try {
    const bench: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (object(bench) && Object.keys(bench).every((key) => key === 'aa' || key === 'openrouter')) {
      const { aa, openrouter } = bench
      const validAa = aa === undefined || (validSource(aa) && Array.isArray(aa.models) && aa.models.every((row) =>
        object(row) && strings(row, ['slug', 'name', 'creator', 'released']) && numbers(row, aaNumbers)))
      const validRouter = openrouter === undefined || (validSource(openrouter) && Array.isArray(openrouter.evals)
        && openrouter.evals.every((row) => object(row) && strings(row, ['model', 'type', 'asOf']) && numbers(row, ['accuracy', 'costPerTask']))
        && Array.isArray(openrouter.arena) && openrouter.arena.every((row) => object(row) && strings(row, ['model', 'category']) && numeric(row.elo)))
      if (validAa && validRouter) return bench as Bench
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
  }
  throw new Error('The benchmark cache could not be read.')
}

function wrongShape(): never {
  throw new Error('Unexpected benchmark response shape.')
}

function aaModel(row: unknown): AaModel {
  if (!object(row)) wrongShape()
  const { slug, name, release_date: released, model_creator: creator, evaluations, pricing, performance } = row
  if (typeof slug !== 'string' || typeof name !== 'string' || (released !== null && typeof released !== 'string')
    || !object(evaluations) || !object(pricing) || !object(performance)) wrongShape()
  const cost = row.artificial_analysis_intelligence_index_cost
  if (cost !== null && !object(cost)) wrongShape()
  const perTask = cost === null ? null : cost.cost_per_task
  if (perTask !== null && !object(perTask)) wrongShape()
  const creatorName = creator === null ? '' : object(creator) ? creator.name : undefined
  const costPerTask = perTask === null ? null : perTask.total_cost
  const { artificial_analysis_intelligence_index: intelligence, artificial_analysis_engineering_index: engineering } = evaluations
  const { price_1m_input_tokens: priceIn, price_1m_output_tokens: priceOut } = pricing
  const outputSpeed = performance.median_output_tokens_per_second
  if (typeof creatorName !== 'string' || !numeric(intelligence) || !numeric(engineering) || !numeric(costPerTask)
    || !numeric(outputSpeed) || !numeric(priceIn) || !numeric(priceOut)) wrongShape()
  return { slug, name, creator: creatorName, released: released ?? '', intelligence, engineering, costPerTask, outputSpeed, priceIn, priceOut }
}

async function request(fetcher: typeof fetch, url: string, headers: HeadersInit) {
  const response = await fetcher(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`Benchmark request failed (HTTP ${response.status}).`)
  const body: unknown = await response.json().catch(() => wrongShape())
  if (!object(body) || !Array.isArray(body.data)) wrongShape()
  return { data: body.data as unknown[], pagination: body.pagination, meta: body.meta }
}

async function fetchAa(fetcher: typeof fetch, key: string, fetchedAt: string): Promise<NonNullable<Bench['aa']>> {
  const models: AaModel[] = []
  let page = 1
  while (true) {
    const { data, pagination } = await request(fetcher, `https://artificialanalysis.ai/api/v2/language/models/free?page=${page}`, { 'x-api-key': key })
    if (!object(pagination) || typeof pagination.has_more !== 'boolean') wrongShape()
    models.push(...data.map(aaModel))
    if (!pagination.has_more) break
    page++
  }
  return { models, fetchedAt, asOf: fetchedAt, skipped: models.filter((model) => !splitSlug(model.slug, model.name)).length }
}

async function fetchOpenRouter(fetcher: typeof fetch, key: string, fetchedAt: string): Promise<NonNullable<Bench['openrouter']>> {
  async function get(source: 'openrouter' | 'design-arena') {
    const { data, meta } = await request(fetcher, `https://openrouter.ai/api/v1/benchmarks?source=${source}`, { Authorization: `Bearer ${key}` })
    if (!object(meta) || typeof meta.as_of !== 'string' || !Number.isFinite(Date.parse(meta.as_of))) wrongShape()
    return { data, asOf: meta.as_of }
  }
  const evalData = await get('openrouter')
  const evals: OrEval[] = []
  for (const row of evalData.data) {
    if (!object(row)) wrongShape()
    if (row.source === 'artificial-analysis') continue
    if (row.source !== 'openrouter' || typeof row.model_permaslug !== 'string' || typeof row.benchmark_type !== 'string') wrongShape()
    if (row.benchmark_type !== 'tau_bench_verified_airline' && row.benchmark_type !== 'gpqa_diamond') continue
    if (!numeric(row.accuracy) || !numeric(row.avg_cost_per_task)) wrongShape()
    evals.push({ model: orModel(row.model_permaslug), type: row.benchmark_type, accuracy: row.accuracy, costPerTask: row.avg_cost_per_task, asOf: evalData.asOf })
  }
  const arenaData = await get('design-arena')
  const arena: OrArena[] = []
  for (const row of arenaData.data) {
    if (!object(row)) wrongShape()
    if (row.source === 'artificial-analysis') continue
    if (row.source !== 'design-arena' || typeof row.model_permaslug !== 'string' || typeof row.category !== 'string' || !numeric(row.elo)) wrongShape()
    arena.push({ model: orModel(row.model_permaslug), category: row.category, elo: row.elo })
  }
  // The combined source is only as fresh as its older dataset.
  const asOf = Date.parse(evalData.asOf) <= Date.parse(arenaData.asOf) ? evalData.asOf : arenaData.asOf
  return { fetchedAt, asOf, evals, arena }
}

async function writeBench(file: string, bench: Bench) {
  const tmp = `${file}.${randomUUID()}.tmp`
  await mkdir(dirname(file), { recursive: true })
  try {
    await writeFile(tmp, JSON.stringify(bench, null, 2))
    await rename(tmp, file)
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {})
    throw e
  }
}

const kept = globalThis as { omniBenchRefresh?: Promise<Bench> }

export function refresh({ force = false, now = Date.now(), file = benchFile(), fetcher = fetch }: {
  force?: boolean; now?: number; file?: string; fetcher?: typeof fetch
} = {}): Promise<Bench> {
  kept.omniBenchRefresh ??= update().finally(() => { delete kept.omniBenchRefresh })
  return kept.omniBenchRefresh

  async function update() {
    const bench = await readBench(file)
    const aaKey = process.env.OMNI_AA_KEY
    const routerKey = process.env.OMNI_OPENROUTER_KEY
    const at = new Date(now).toISOString()
    const due = (source?: SourceData) => force || !(Date.parse(source?.fetchedAt ?? '') > now - week)
    const failure = (e: unknown) => {
      let error = String(e instanceof Error ? e.message : e)
      for (const key of [aaKey, routerKey].sort((a, b) => (b?.length ?? 0) - (a?.length ?? 0))) {
        if (key) error = error.replaceAll(key, '…')
      }
      return { error: error.slice(0, 200), failedAt: at }
    }
    let changed = false
    if (aaKey && due(bench.aa)) {
      const previous = bench.aa ?? { fetchedAt: '', asOf: '', models: [] }
      bench.aa = await fetchAa(fetcher, aaKey, at).catch((e) => ({ ...previous, ...failure(e) }))
      changed = true
    }
    if (routerKey && due(bench.openrouter)) {
      const previous = bench.openrouter ?? { fetchedAt: '', asOf: '', evals: [], arena: [] }
      bench.openrouter = await fetchOpenRouter(fetcher, routerKey, at).catch((e) => ({ ...previous, ...failure(e) }))
      changed = true
    }
    if (changed) await writeBench(file, bench)
    return bench
  }
}
