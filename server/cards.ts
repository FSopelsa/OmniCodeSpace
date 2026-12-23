import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { git } from './git.ts'
import type { Run } from './runs.ts'

export type Outcome = { n: number; state: 'fixed' | 'not fixed'; sha?: string; why?: string }
export type Card = {
  key: string
  title: string
  project: string
  branch: string
  state: 'needs you' | 'working' | 'done'
  reason: string
  isNew: boolean
  fixed: number
  total: number | null
  maybe: { n: number; sha: string }[]
  runs: { id: string; kind: 'review' | 'fix' | 'check' | 'run'; agent: string; ended: string; note: string }[]
  dirty: boolean
  unpushed: number
  // The run's folder while it exists. The branch is checked out there, so git switch fails elsewhere until it's removed.
  worktree: string
}

const REPORT = /^\s*(?:[-*+]\s+)?(?:\*\*)?#(\d+)(?:\*\*)?:?\s+(fixed in|not fixed)\b:?\s*(.*)$/i

// One line per finding, with or without bullets or bold. A later line about the same finding wins.
export function parseOutcome(text: string): Outcome[] {
  const found = new Map<number, Outcome>()
  for (const line of text.split(/\r?\n/)) {
    const m = REPORT.exec(line)
    if (!m) continue
    const n = Number(m[1])
    if (m[2].toLowerCase() === 'not fixed') found.set(n, { n, state: 'not fixed', why: m[3].replace(/\*\*/g, '').trim() })
    else {
      const sha = /\b[0-9a-f]{7,40}\b/.exec(m[3])?.[0]
      found.set(n, sha ? { n, state: 'fixed', sha } : { n, state: 'fixed' })
    }
  }
  return [...found.values()].sort((a, b) => a.n - b.n)
}

// A finding starts with a numbered heading, such as "## 1. Title" or "1. **Title**". A plain numbered list item isn't one.
const HEADING = /^(?:#{1,6}\s+(\d+)[.)]\s+\S|(\d+)[.)]\s+\*\*)/

function sections(review: string) {
  const out = new Map<number, string>()
  let n = 0
  for (const line of review.split(/\r?\n/)) {
    const m = HEADING.exec(line)
    if (m) n = Number(m[1] ?? m[2])
    if (n) out.set(n, `${out.get(n) ?? ''}${line}\n`)
  }
  return out
}

export const countFindings = (review: string) => sections(review).size || null

// The files a finding names: backticked paths and bare ones with a folder, without a :line suffix.
function pathsIn(text: string) {
  const found = new Set<string>()
  const add = (p: string) => {
    const path = p.replace(/:\d+(-\d+)?$/, '').replace(/^\.\//, '')
    if (/^[\w@][\w@.\/-]*$/.test(path) && (path.includes('/') || /\.\w+$/.test(path))) found.add(path)
  }
  for (const m of text.matchAll(/`([^`\s]+)`/g)) add(m[1])
  for (const m of text.matchAll(/(?:^|[\s(])((?:[\w@.-]+\/)+[\w@.-]+(?::\d+)?)/g)) add(m[1])
  return [...found]
}

// Answers that depend only on commit ids, so each poll doesn't run git for every old card again.
// shortcut: emptied all at once past 2,000 entries, use an LRU if polls start missing it.
const memo = new Map<string, Promise<string>>()
function cached(key: string, read: () => Promise<string>) {
  if (memo.size > 2000) memo.clear()
  if (!memo.has(key)) memo.set(key, read().catch(() => ''))
  return memo.get(key)!
}

// The review.md this run's branch wrote or changed. Read from the folder, since a project may git-ignore it and then it isn't in the diff.
// One the project already had at the run's base is an old report, not this run's findings.
export async function findings(run: Pick<Run, 'worktree' | 'base'>, max = Infinity) {
  const file = join(run.worktree, 'review.md')
  if (!(await lstat(file).catch(() => null))?.isFile()) return ''
  const text = await readFile(file, 'utf8').catch(() => '')
  if (!text) return ''
  // \0 marks a base without review.md, which differs from an empty one.
  const before = await cached(`show|${run.worktree}|${run.base}`, () => git(run.worktree, 'show', `${run.base}:review.md`).catch(() => '\0'))
  const same = (a: string, b: string) => a.replaceAll('\r\n', '\n').trimEnd() === b.replaceAll('\r\n', '\n').trimEnd()
  return before !== '\0' && same(before, text) ? '' : text.slice(0, max)
}

const ended = (r: Run) => r.status !== 'running' && r.status !== 'waiting'
const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'now')
const STATUS_WORD: Record<Run['status'], string> = { running: 'working', waiting: 'waiting for you', finished: 'finished', failed: 'failed', stopped: 'stopped' }

type Refs = { into: string; tips: Map<string, string>; remotes: string; hasRemote: boolean }

// Read once per repo and poll: the checkout's branch, every branch and remote tip, and whether there is a remote.
async function refsOf(repo: string): Promise<Refs> {
  const [into, refs, remote] = await Promise.all([
    git(repo, 'branch', '--show-current').catch(() => ''),
    git(repo, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes').catch(() => ''),
    git(repo, 'remote').catch(() => ''),
  ])
  const tips = new Map(refs.split('\n').filter(Boolean).map((l) => l.split(' ') as [string, string]))
  const remotes = createHash('sha1').update([...tips].filter(([r]) => r.startsWith('refs/remotes/')).join('\n')).digest('hex')
  return { into, tips, remotes, hasRemote: Boolean(remote) }
}

async function card(group: Run[], refs: Promise<Refs>): Promise<Card> {
  const [head] = group
  const last = group.at(-1)!
  const { repo, branch, base, worktree } = head
  const { into, tips, remotes, hasRemote } = await refs
  const intoTip = tips.get(`refs/heads/${into}`)
  const branchTip = tips.get(`refs/heads/${branch}`)
  const review = await findings(head)
  const reported = new Map<number, Outcome>()
  for (const r of group) for (const o of r.outcome ?? []) reported.set(o.n, o)
  // The fix task deletes review.md once everything is fixed, so the reports then say how many there were.
  const total = countFindings(review) ?? (reported.size ? Math.max(...reported.keys()) : null)
  const isReview = Boolean(review || reported.size || head.agent?.endsWith('/reviewer'))
  const fixedNs = [...reported.values()].filter((o) => o.state === 'fixed').map((o) => o.n)
  const open = total ? Array.from({ length: total }, (_, i) => i + 1).filter((n) => !fixedNs.includes(n)) : [...reported.values()].filter((o) => o.state === 'not fixed').map((o) => o.n)

  // git cherry also sees cherry-picked copies on the checkout's branch, which have other ids. + marks a commit that isn't there.
  const unmerged = into && into !== branch ? (await cached(`cherry|${repo}|${intoTip}|${branchTip}|${base}`, () => git(repo, 'cherry', into, branch, base))).split('\n').filter((l) => l.startsWith('+')).length : 0
  const maybe: Card['maybe'] = []
  if (isReview && into) {
    for (const [n, text] of sections(review)) {
      const paths = pathsIn(text)
      if (fixedNs.includes(n) || !paths.length) continue
      const sha = await cached(`log|${repo}|${base}|${intoTip}|${paths.join('\0')}`, () => git(repo, 'log', '-1', '--format=%h', `${base}..${into}`, '--', ...paths))
      if (sha) maybe.push({ n, sha })
    }
  }

  const hasFolder = existsSync(worktree)
  const status = hasFolder ? await git(worktree, 'status', '--porcelain').catch(() => '') : ''
  // review.md is the report, which the fix task says not to commit.
  const dirty = status.split('\n').some((l) => l && l.slice(3) !== 'review.md')
  const unpushed = hasRemote ? Number((await cached(`ahead|${repo}|${base}|${branchTip}|${remotes}`, () => git(repo, 'rev-list', '--count', `${base}..${branch}`, '--not', '--remotes'))) || 0) : 0

  const reasons: string[] = []
  if (group.some((r) => r.status === 'waiting')) reasons.push('a push waits for your approval')
  if (ended(last) && (last.status === 'failed' || last.status === 'stopped')) reasons.push(`the last run ${last.status}`)
  if (last.refused) reasons.push('commands were refused')
  if (isReview) {
    // Each open finding counts once: maybe fixed, else reported not fixed, else still to fix.
    const maybes = maybe.map((m) => m.n)
    const notFixed = open.filter((n) => !maybes.includes(n) && reported.get(n)?.state === 'not fixed').length
    const unreported = open.length - notFixed - maybes.filter((n) => open.includes(n)).length
    if (notFixed) reasons.push(`${notFixed} not fixed`)
    if (maybe.length) reasons.push(`${maybe.length} maybe fixed`)
    if (unreported > 0 || (total === null && !reported.size)) reasons.push(total === null ? 'findings not numbered' : `${unreported} to fix`)
    if (unmerged) reasons.push(`fixes not merged into ${into} yet`)
  } else if (ended(last) && last.seen === '') reasons.push('not opened yet')

  const state: Card['state'] = group.some((r) => r.status === 'waiting') ? 'needs you' : group.some((r) => r.status === 'running') ? 'working' : reasons.length ? 'needs you' : 'done'
  const newest = [...group].reverse().find(ended)
  const count = (o?: Outcome[]) => o?.filter((x) => x.state === 'fixed').length ?? 0
  return {
    key: `${repo}|${branch}`,
    title: head.task,
    project: head.project,
    branch,
    state,
    reason: reasons.join('; '),
    isNew: newest?.seen === '',
    fixed: fixedNs.length,
    total,
    maybe,
    runs: group.map((r, i) => ({
      id: r.id,
      kind: r.check ? 'check' : i === 0 ? (isReview ? 'review' : 'run') : r.after ? 'fix' : 'run',
      agent: r.agent ?? r.template ?? '',
      ended: r.ended,
      note: `${day(r.ended)}, ${r.refused ? 'refused commands' : r.outcome?.length ? `${count(r.outcome)}/${total ?? r.outcome.length} fixed` : STATUS_WORD[r.status]}`,
    })),
    dirty,
    unpushed,
    worktree: hasFolder ? worktree : '',
  }
}

const ORDER: Record<Card['state'], number> = { 'needs you': 0, working: 1, done: 2 }

// One card per branch: the first run there, plus every run that carried on in its folder. Order runs have their own section.
export async function cards(runs: Run[]) {
  const groups = new Map<string, Run[]>()
  for (const r of [...runs].filter((r) => !r.order && !r.trial).sort((a, b) => a.started.localeCompare(b.started))) {
    const key = `${r.repo}|${r.branch}`
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  const repos = new Map<string, Promise<Refs>>()
  const refs = (repo: string) => repos.get(repo) ?? repos.set(repo, refsOf(repo)).get(repo)!
  const all = await Promise.all([...groups.values()].map((group) => card(group, refs(group[0].repo))))
  const latest = (c: Card) => c.runs.at(-1)!.ended || '~'
  return all.sort((a, b) => ORDER[a.state] - ORDER[b.state] || Number(b.isNew) - Number(a.isNew) || latest(b).localeCompare(latest(a)))
}
