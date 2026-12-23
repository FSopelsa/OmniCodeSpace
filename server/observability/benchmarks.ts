import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { cpus, hostname, platform } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { git, hash, NO_HOOKS, rev } from '../git.ts'
import { getRun, startRun, watchRun, type Run, type Tool } from '../runs.ts'
import { resultRevision, type Cost } from './changes.ts'

type Sample = { p95: number; rps: number; memory: number }
export type Candidate = {
  model: string; run?: string; revision?: string; cost?: Cost; passed: boolean; failure?: string; samples: Sample[]
}
export type BenchmarkResult = {
  id: string; base: string; tool: Tool; task: string; category: string; environment: string; at: number
  controls: string; candidates: Candidate[]; budget: number; finished?: boolean; failure?: string
}

const execute = promisify(execFile)
const k6 = () => process.env.OMNI_K6 || 'k6'
const cleanEnv = () => ({ PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, NODE_ENV: 'test' })
const workload = join(import.meta.dirname, 'http.k6.js')

export async function definition(repo: string, base: string) {
  if (!/^[a-f0-9]{40,64}$/.test(base) || await rev(repo, base) !== base) throw new Error('Select an existing base revision.')
  const harness = await git(repo, 'show', base + ':.omni/benchmark.mjs').catch(() => '')
  if (!harness) throw new Error('The base commit needs a trusted .omni/benchmark.mjs harness.')
  const script = await readFile(workload, 'utf8')
  const version = await execute(k6(), ['version'], { env: cleanEnv(), windowsHide: true, timeout: 5000 }).catch(() => null)
  if (!version) throw new Error('Install k6 or set OMNI_K6 to its executable on the server.')
  const controls = hash(JSON.stringify([hash(harness), hash(script), hostname(), platform(), cpus()[0]?.model, cpus().length, process.version, version.stdout, cleanEnv()]))
  return { harness, script, controls }
}

// Run the base commit's harness from stdin. Candidate files cannot replace the tests or workload.
export async function sample(folder: string, def: Awaited<ReturnType<typeof definition>>) {
  const child = spawn(process.execPath, ['--input-type=module', '-'], {
    cwd: folder, env: cleanEnv(), windowsHide: true, stdio: ['pipe', 'ignore', 'ignore', 'ipc'], timeout: 45000,
  })
  try {
    const ready = new Promise<number>((resolve, reject) => {
      child.once('error', () => reject(new Error('Harness could not start.')))
      child.once('exit', () => reject(new Error('Acceptance tests or server startup failed.')))
      child.once('message', (port: number) => Number.isInteger(port) && port > 1023 && port <= 65535 ? resolve(port) : reject(new Error('Invalid benchmark server.')))
    })
    let memory = 0
    child.on('message', message => {
      if (typeof message === 'object' && message && 'rss' in message && typeof message.rss === 'number') memory = Math.max(memory, message.rss / 1000000)
    })
    child.stdin!.on('error', () => {})
    child.stdin!.end(def.harness + `
await test()
const target = await serve()
process.send(target.address().port)
setInterval(() => process.send({rss: process.memoryUsage.rss()}), 100)
`)
    const port = await ready
    const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) => {
      const job = execFile(k6(), ['run', '--quiet', '--no-usage-report', '-e', 'PORT=' + port, '-'],
        { env: cleanEnv(), windowsHide: true, timeout: 30000 }, (err, stdout) => err ? reject(new Error('k6 workload failed.')) : resolve({ stdout }))
      job.stdin!.on('error', () => {})
      job.stdin!.end(def.script)
    })
    const { p95, rps, count, errors, dropped } = JSON.parse(stdout)
    if (errors !== 0 || dropped !== 0 || count < 20 || !Number.isFinite(p95) || !(rps > 0) || !memory || child.exitCode !== null) throw new Error('Incomplete workload or HTTP errors.')
    return { p95, rps, memory }
  } finally { child.kill() }
}

export function trialOptions(input: any) {
  if (input.approved !== true || !Number.isFinite(input.budget) || input.budget <= 0) throw new Error('Approve a positive trial budget before starting.')
  if (input.tool !== 'Claude Code' && input.tool !== 'Codex') throw new Error('Choose a supported tool.')
  if (!Array.isArray(input.models) || input.models.length !== 2 || new Set(input.models).size !== 2 || input.models.some((m: unknown) => typeof m !== 'string' || !/^[\w][\w.:/-]{0,100}$/.test(m))) throw new Error('Enter two different models.')
  if (input.tool === 'Codex' && input.budget !== 2) throw new Error('Codex requires approval for exactly two launches.')
  if (![input.task, input.category].every(v => typeof v === 'string' && v.trim() && v.length <= 8000)) throw new Error('Enter a task and category.')
}

export async function ended(run: Run) {
  if (getRun(run.id).ended) return getRun(run.id)
  return new Promise<Run>(resolve => {
    const watcher = watchRun(run.id, () => {
      if (watcher.run.ended) {
        watcher.stop()
        resolve(watcher.run)
      }
    })
  })
}

export const order = (n: number) => Array.from({ length: 5 }, (_, i) =>
  Array.from({ length: n }, (_, j) => i % 2 ? n - 1 - j : j))

export async function benchmark(repo: string, result: BenchmarkResult, save: () => void) {
  const { base, candidates } = result
  const baseline = repo + '.worktrees/benchmark-' + result.id
  await git(repo, ...NO_HOOKS, 'worktree', 'add', '--detach', baseline, base)
  try {
    for (const round of order(candidates.length)) {
      for (const index of round) {
        const c = candidates[index]
        if (c.failure) continue
        const def = await definition(repo, base)
        if (result.controls !== def.controls) throw new Error('Benchmark environment changed.')
        try {
          const folder = index === 0 ? baseline : getRun(c.run).worktree
          if (await resultRevision(folder) !== c.revision) throw new Error('Candidate revision changed.')
          const values = await sample(folder, def)
          if (await resultRevision(folder) !== c.revision) throw new Error('Benchmark changed the revision.')
          c.samples.push(values)
          c.passed = c.samples.length === 5
        } catch (e) { c.failure = (e as Error).message }
        save()
      }
    }
  } finally {
    await git(repo, ...NO_HOOKS, 'worktree', 'remove', baseline).catch(() => {})
  }
}

export async function trial(repo: string, input: any): Promise<BenchmarkResult> {
  trialOptions(input)
  const { base, task, category, tool, environment, budget } = input
  const { controls } = await definition(repo, base)
  return { id: randomUUID(), at: Date.now(), base, task, category, tool, environment, budget, controls,
    candidates: ['Baseline', ...input.models].map((model, i) => ({ model, revision: i ? undefined : base, passed: false, samples: [] })) }
}

export async function implement(repo: string, api: string, result: BenchmarkResult, save: () => void) {
  for (const c of result.candidates.slice(1)) {
    try {
      const run = await startRun(repo, { tool: result.tool, model: c.model, task: result.task, revision: result.base,
        budget: result.tool === 'Claude Code' ? result.budget / 2 : undefined }, api)
      c.run = run.id
      save()
      const done = await ended(run)
      c.cost = done.cost
      c.revision = done.result
      if (done.status !== 'finished' || !done.result || done.result === result.base) c.failure = 'Implementation failed or produced no changes.'
    } catch (e) { c.failure = (e as Error).message }
    save()
  }
  await benchmark(repo, result, save)
}
