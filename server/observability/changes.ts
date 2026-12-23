import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { git, hash, rev, safe } from '../git.ts'
import type { Run } from '../runs.ts'
import type { Mapping } from './index.ts'
import { compare, type RuntimeComparison } from './metrics.ts'

export type Cost = { usd: number; kind: 'actual' | 'estimated' }
export type Deployment = {
  id: string; environment: string; revision: string; at: number; until?: number; category: string; cost?: Cost
}

export async function resultRevision(folder: string) {
  const head = await git(folder, 'rev-parse', 'HEAD')
  const diff = await git(folder, 'diff', '--binary', '--no-ext-diff', '--no-textconv', 'HEAD')
  const files = (await git(folder, 'ls-files', '-z', '--others', '--exclude-standard')).split('\0').filter(Boolean)
  if (!diff && !files.length) return head
  const entries = []
  for (const file of files) entries.push([file, createHash('sha256').update(await readFile(safe(folder, file))).digest('hex')])
  return 'tree-' + hash(JSON.stringify([head, diff, entries]))
}

export function cost(usd: unknown, kind: unknown): Cost | undefined {
  if (usd == null || usd === '') return
  if (!['number', 'string'].includes(typeof usd) || !String(usd).trim() || !Number.isFinite(Number(usd)) || Number(usd) < 0 || (kind !== 'actual' && kind !== 'estimated')) throw new Error('Invalid cost.')
  return { usd: Number(usd), kind }
}

export async function deployment(repo: string, m: Mapping, body: any, runs: Run[]): Promise<Deployment> {
  const { at, until, category } = body
  if (!Number.isSafeInteger(at) || at <= 0 || at > Date.now() || (until != null && (!Number.isSafeInteger(until) || until <= at))) throw new Error('Check deployment dates.')
  if (typeof category !== 'string' || !category.trim() || category.length > 80) throw new Error('Enter a task category.')
  const ref = String(body.revision).trim()
  const revision = /^[a-f0-9]{7,64}$/.test(ref) ? await rev(repo, ref)
    : /^tree-[a-f0-9]{64}$/.test(ref) && runs.some(r => r.repo === repo && r.result === ref && r.ended && Date.parse(r.ended) <= at) ? ref : ''
  if (!revision) throw new Error('Pick a commit in this project or a completed run fingerprint.')
  return { id: randomUUID(), environment: m.environment, at, until, revision, category: category.trim(), cost: cost(body.usd, body.kind) }
}

export function windows(repo: string, m: Mapping, records: Deployment[], runs: Run[], from: number, now: number) {
  const rows = records.filter(d => d.environment === m.environment).sort((a, b) => a.at - b.at)
  return rows.flatMap((d, i) => {
    if (d.at < from || d.at >= now) return []
    const prev = rows[i - 1], next = rows[i + 1]
    const end = Math.min(d.until ?? now, next?.at ?? now, now)
    const duration = Math.min(end - d.at, prev ? d.at - prev.at : Infinity, d.at - from, 3600000)
    const overlap = rows.some(other => other !== d && (other.at === d.at || (other.at < d.at && (other.until ?? d.at) > d.at) || (other.at > d.at && other.at < (d.until ?? other.at))))
    const contributors = runs.filter(r => r.repo === repo && !r.check && r.status === 'finished' && r.result === d.revision && r.base !== r.result && Date.parse(r.ended) <= d.at)
      .map(r => ({ id: r.id, agent: r.agent || r.tool, model: r.used?.model || r.model, effort: r.used?.effort || r.effort, tokens: r.used?.tokens, base: r.base, worktree: r.worktree, cost: r.cost }))
    const warnings: string[] = []
    if (overlap) warnings.push('Overlapping deployments')
    if (prev?.until && prev.until < d.at) warnings.push('Gap before deployment')
    if (duration < 60000) warnings.push('Less than one minute of evidence')
    if (contributors.length !== 1) warnings.push(contributors.length ? 'Ambiguous attribution' : 'No matching run')
    if (contributors.some(r => !r.model)) warnings.push('Missing model')
    return [{ ...d, cost: d.cost ?? (contributors.length === 1 ? contributors[0].cost : undefined), contributors, warnings, duration, overlap }]
  }).reverse()
}

export type Change = ReturnType<typeof windows>[number] & { comparison?: RuntimeComparison; failure?: string }
export async function measured(m: Mapping, row: Change, get?: Parameters<typeof compare>[3]): Promise<Change> {
  if (row.overlap || row.duration < 60000) return row
  try {
    return { ...row, comparison: await compare(m, row.at, row.at + row.duration, get) }
  } catch (e) { return { ...row, failure: (e as Error).message } }
}
