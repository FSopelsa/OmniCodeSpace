import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git, rev } from '../git.ts'
import { implement, trial, type BenchmarkResult } from './benchmarks.ts'
import { manual, type Investigation } from './investigations.ts'
import { automate, reviewCandidate, ruleFor } from './automation.ts'
import { configured, evidence, query } from './grafana.ts'
import { compare, defaults, type RuntimeComparison } from './metrics.ts'
import { listRuns, loadRuns } from '../runs.ts'
import { cost, deployment, measured, windows, type Change, type Deployment } from './changes.ts'

export type Mapping = { environment: string; service: string; dashboard: string; names?: typeof defaults }
export type ObservabilityConfig = { mappings: Mapping[] }
export type History = { config: ObservabilityConfig; deployments?: Deployment[]; benchmarks?: BenchmarkResult[]; investigations?: Investigation[] }
const running = (globalThis as { omniTrials?: Set<string> }).omniTrials ??= new Set<string>()

async function directory(repo: string) {
  return join(await git(repo, 'rev-parse', '--absolute-git-dir'), 'omni')
}

export function read(dir: string): History {
  try {
    return JSON.parse(readFileSync(join(dir, 'observability.json'), 'utf8'))
  } catch (error: any) {
    if (error.code !== 'ENOENT') throw error
    return { config: { mappings: [] } }
  }
}

export function change(dir: string, edit: (history: History) => void) {
  const history = read(dir)
  edit(history)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'observability.json')
  writeFileSync(file + '.tmp', JSON.stringify(history))
  renameSync(file + '.tmp', file)
}

export function mapping(input: Mapping) {
  const { environment, service, dashboard } = input
  for (const value of [environment, service]) {
    if (typeof value !== 'string' || !/^[\w.\-/:]{1,120}$/.test(value)) throw new Error('Enter a service and environment label value.')
  }
  if (typeof dashboard !== 'string') throw new Error('Enter a dashboard URL or leave it blank.')
  if (dashboard) evidence(dashboard, 0, 1)
  const names = { ...defaults }
  for (const key of Object.keys(names) as (keyof typeof defaults)[]) {
    const value = input.names?.[key] || defaults[key]
    if (typeof value !== 'string' || !/^[a-zA-Z_][\w]{0,119}$/.test(value)) throw new Error('Invalid metric or label name.')
    names[key] = value
  }
  return { environment, service, dashboard, names }
}

export async function observability(repo: string, params: URLSearchParams) {
  const dir = await directory(repo)
  const history = read(dir)
  const selected = params.get('environment') ? history.config.mappings.find(m => m.environment === params.get('environment')) : history.config.mappings[0]
  const hours = Number(params.get('hours') || 168)
  if (![1, 24, 168, 720].includes(hours)) throw new Error('Invalid period.')
  const to = Date.now()
  const from = to - hours * 3600000
  await loadRuns([repo])
  const runs = listRuns().filter(r => r.repo === repo)
  const revisions = runs.filter(r => r.result && r.result !== r.base).map(r => ({ id: r.id, result: r.result, model: r.used?.model || r.model }))
  const changes: Change[] = selected ? windows(repo, selected, history.deployments ?? [], runs, from, to) : []
  let runtime: RuntimeComparison | undefined, failure = ''
  if (params.get('tab') === 'Overview' && selected && configured()) {
    try { runtime = await compare(mapping(selected), from, to) }
    catch (e) { failure = (e as Error).message }
  }
  if (selected && configured() && ['Overview', 'Changes', 'Models', 'Investigations'].includes(params.get('tab') ?? '')) {
    const count = params.get('tab') === 'Overview' ? Math.min(3, changes.length) : changes.length
    for (let i = 0; i < count; i += 3) {
      const batch = await Promise.all(changes.slice(i, i + 3).map(row => measured(mapping(selected), row)))
      changes.splice(i, batch.length, ...batch)
    }
  }
  const benchmarks = (history.benchmarks ?? []).filter(b => b.environment === selected?.environment && b.at >= from).reverse()
  const investigations = (history.investigations ?? []).filter(i => i.environment === selected?.environment && i.at >= from).reverse()
  if (params.get('tab') === 'Investigations') {
    for (const item of investigations) if (item.verified) {
      try { await reviewCandidate(repo, dir, item) }
      catch { item.state = 'Candidate changed or unavailable. Review required.'; delete item.approved; delete item.verified }
    }
  }
  return { config: history.config, selected, defaults, runtime, failure, revisions, changes, benchmarks, investigations, rule: ruleFor(dir), running: running.has(dir),
    head: await rev(repo, 'HEAD'), configured: configured(), link: selected?.dashboard && evidence(selected.dashboard, from, to) }
}

export async function executeBenchmark(dir: string, result: BenchmarkResult, execute: (save: () => void) => Promise<void>) {
  if (running.has(dir)) throw new Error('A benchmark is already running in this project.')
  running.add(dir)
  const save = () => change(dir, history => {
    const list = history.benchmarks ??= []
    const previous = list.findIndex(b => b.id === result.id)
    if (previous < 0) list.push(result)
    else list[previous] = result
  })
  try {
    save()
    await execute(save)
  } catch (e) { result.failure = (e as Error).message }
  finally {
    running.delete(dir)
    result.finished = true
    save()
  }
}

export async function observe(repo: string, action: string, body: any, api: string) {
  const dir = await directory(repo)
  const selected = read(dir).config.mappings.find(m => m.environment === body.environment)
  if (!selected && !['map', 'test'].includes(action)) throw new Error('Map an environment in Settings first.')
  switch (action) {
    case 'cost': {
      const amount = cost(body.usd, body.kind)
      if (!amount) throw new Error('Enter the development cost.')
      change(dir, history => {
        const result = history.benchmarks?.find(b => b.environment === body.environment && b.id === body.id && b.finished)
        const candidate = result?.candidates.find(c => c.run && c.run === body.run)
        if (!candidate) throw new Error('Choose a completed benchmark run.')
        candidate.cost = amount
      })
      return { message: 'Development cost recorded.' }
    }
    case 'automate':
      return automate(repo, dir, api, selected!, body)
    case 'approve': {
      const item = read(dir).investigations?.find(i => i.id === body.id && i.environment === selected!.environment)
      if (!item || body.approved !== true || !body.revision) throw new Error('Review the candidate first.')
      await reviewCandidate(repo, dir, item, body.revision)
      return { message: 'Review recorded. Merge manually when ready.' }
    }
    case 'investigate':
    case 'candidate':
    case 'verify':
      return manual(repo, dir, api, selected!, action, body)
    case 'trial': {
      const result = await trial(repo, body)
      if (running.has(dir)) throw new Error('A benchmark is already running in this project.')
      void executeBenchmark(dir, result, save => implement(repo, api, result, save)).catch(() => {})
      return { message: 'Trial started. Follow the runs in Roster.' }
    }
    case 'deploy': {
      await loadRuns([repo])
      const row = await deployment(repo, selected!, body, listRuns())
      change(dir, history => (history.deployments ??= []).push(row))
      return { message: 'Deployment recorded.' }
    }
    case 'test':
      await query('vector(1)', Date.now())
      return { message: 'Connected to Grafana Cloud Metrics.' }
    case 'map': {
      const row = mapping(body)
      change(dir, ({ config }) => {
        config.mappings = [...config.mappings.filter(m => m.environment !== row.environment), row]
      })
      return { message: 'Mapping saved.' }
    }
    default: throw new Error('Unknown observability action.')
  }
}
