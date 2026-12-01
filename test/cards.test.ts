import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { cards, countFindings, parseOutcome } from '../server/cards.ts'
import { git } from '../server/git.ts'
import type { Run } from '../server/runs.ts'

const root = mkdtempSync(join(tmpdir(), 'omni-cards-'))
const repo = join(root, 'shop')
let base = ''
after(() => rmSync(root, { recursive: true, force: true }))

const ident = ['-c', 'user.name=T', '-c', 'user.email=t@example.com']
async function commit(dir: string, file: string, text: string) {
  mkdirSync(dirname(join(dir, file)), { recursive: true })
  writeFileSync(join(dir, file), text)
  await git(dir, 'add', file)
  await git(dir, ...ident, 'commit', '-q', '-m', `Change ${file}`)
  return git(dir, 'rev-parse', '--short', 'HEAD')
}

before(async () => {
  mkdirSync(repo)
  await git(repo, 'init', '-b', 'main')
  await commit(repo, 'src/a.txt', 'a\n')
  base = await git(repo, 'rev-parse', 'HEAD')
})

// A branch with its own worktree, cut from the first commit, the way a run leaves one.
async function branch(name: string) {
  const worktree = `${repo}.worktrees/${name}`
  await git(repo, 'worktree', 'add', '-b', `omni/${name}`, worktree, base)
  return { branch: `omni/${name}`, worktree }
}

let n = 0
function make(b: { branch: string; worktree: string }, over: Partial<Run> = {}): Run {
  n++
  const at = (m: number) => new Date(Date.UTC(2026, 10, 14, 10, m)).toISOString()
  return { id: `run${String(n).padStart(3, '0')}`, tool: 'Codex', repo, project: 'shop', status: 'finished', model: '', ask: '', lines: [], base, task: 'Review the shop', started: at(n * 2), ended: at(n * 2 + 1), seen: '', ...b, ...over }
}
const review = (b: { branch: string; worktree: string }, text: string, over: Partial<Run> = {}) => (writeFileSync(join(b.worktree, 'review.md'), text), make(b, { agent: 'built-in/reviewer', ...over }))
const card = async (runs: Run[], b: { branch: string }) => (await cards(runs)).find((c) => c.branch === b.branch)!
const TWO = '## 1. First bug\nIn `src/a.txt:1`, it breaks.\n\n## 2. Second bug\nIn `docs/b.md`, it also breaks.\n'

test('the fix report is read finding by finding, and later reports win', () => {
  assert.deepEqual(parseOutcome('#2 fixed in ce3f319\n- #3 not fixed: needs a design decision\n**#2** not fixed: x'), [
    { n: 2, state: 'not fixed', why: 'x' },
    { n: 3, state: 'not fixed', why: 'needs a design decision' },
  ])
  assert.deepEqual(parseOutcome('All done.\n* **#1** fixed in `ab12cd3`\nNothing else.'), [{ n: 1, state: 'fixed', sha: 'ab12cd3' }])
  assert.deepEqual(parseOutcome('I will look at #1 first, then report.'), [])
})

test('findings are counted by numbered headings', () => {
  assert.equal(countFindings('## 1. A\ntext\n2. **B**\nmore'), 2)
  assert.equal(countFindings('# Review\n- a bullet\n1. a list item that is not a heading\nverdict'), null)
  assert.equal(countFindings('## 1. A\n## 1. A again'), 1)
})

test('card states follow the design order', async () => {
  const fresh = await branch('fresh')
  const r = review(fresh, TWO)
  const unopened = await card([r], fresh)
  assert.deepEqual([unopened.state, unopened.isNew, unopened.total, unopened.fixed, unopened.title], ['needs you', true, 2, 0, 'Review the shop'])
  assert.deepEqual([unopened.runs[0].kind, unopened.project], ['review', 'shop'])

  const opened = { ...r, seen: '2026-11-14T12:00:00Z' }
  assert.equal((await card([opened], fresh)).isNew, false)

  const failedB = await branch('failed')
  const failed = await card([review(failedB, TWO, { seen: 'x' }), make(failedB, { after: 'run', status: 'failed', seen: 'x' })], failedB)
  assert.deepEqual([failed.state, /failed/.test(failed.reason)], ['needs you', true])

  const refusedB = await branch('refused')
  const all = [{ n: 1, state: 'fixed' as const, sha: base.slice(0, 7) }, { n: 2, state: 'fixed' as const, sha: base.slice(0, 7) }]
  const refused = await card([review(refusedB, TWO, { seen: 'x' }), make(refusedB, { after: 'run', refused: true, outcome: all, seen: 'x' })], refusedB)
  assert.deepEqual([refused.state, /refused/.test(refused.reason)], ['needs you', true])

  const notFixedB = await branch('notfixed')
  const notFixed = await card([review(notFixedB, TWO, { seen: 'x' }), make(notFixedB, { after: 'run', outcome: [all[0], { n: 2, state: 'not fixed', why: 'needs a design' }], seen: 'x' })], notFixedB)
  assert.deepEqual([notFixed.state, notFixed.fixed, notFixed.total], ['needs you', 1, 2])

  const runningB = await branch('running')
  assert.equal((await card([review(runningB, TWO, { seen: 'x' }), make(runningB, { after: 'run', status: 'running', ended: '', seen: 'x' })], runningB)).state, 'working')
  const waitingB = await branch('waiting')
  assert.equal((await card([review(waitingB, TWO, { seen: 'x' }), make(waitingB, { after: 'run', status: 'waiting', ended: '', seen: 'x' })], waitingB)).state, 'needs you')

  const doneB = await branch('done')
  const done = await card([review(doneB, TWO, { seen: 'x' }), make(doneB, { after: 'run', outcome: all, seen: 'x' })], doneB)
  assert.deepEqual([done.state, done.fixed, done.isNew], ['done', 2, false])
  assert.deepEqual(done.runs.map((x) => x.kind), ['review', 'fix'])

  // A plain run is done once you have opened it, and old records without the new fields count as opened.
  const plainB = await branch('plain')
  const plain = make(plainB, { agent: undefined, seen: '' })
  assert.deepEqual([(await card([plain], plainB)).state, (await card([plain], plainB)).isNew], ['needs you', true])
  assert.deepEqual([(await card([{ ...plain, seen: 'x' }], plainB)).state, (await card([{ ...plain, seen: undefined }], plainB)).isNew], ['done', false])
})

test('the cherry check sees copies of fixes on main', async () => {
  const b = await branch('cherry')
  const sha = await commit(b.worktree, 'fix.txt', 'fixed\n')
  const runs = [review(b, '## 1. Only bug\nIn `fix.txt`.\n', { seen: 'x' }), make(b, { after: 'run', outcome: [{ n: 1, state: 'fixed', sha }], seen: 'x' })]
  const before = await card(runs, b)
  assert.deepEqual([before.state, /merged/.test(before.reason)], ['needs you', true])
  // A cherry-pick has a different id, so only a patch comparison sees it.
  await git(repo, ...ident, 'cherry-pick', sha)
  const after = await card(runs, b)
  assert.deepEqual([after.state, after.reason], ['done', ''])
})

test('maybe fixed names a later commit touching the finding files', async () => {
  const b = await branch('maybe')
  const runs = [review(b, TWO, { seen: 'x' })]
  assert.deepEqual((await card(runs, b)).maybe, [])
  const sha = await commit(repo, 'docs/b.md', 'changed on main\n')
  assert.deepEqual((await card(runs, b)).maybe, [{ n: 2, sha }])
  // A finding counts once in the reason: maybe fixed wins over an earlier "not fixed".
  const notFixed = [...runs, make(b, { after: 'run', outcome: [{ n: 2, state: 'not fixed', why: 'later' }], seen: 'x' })]
  assert.equal((await card(notFixed, b)).reason, '1 maybe fixed; 1 to fix')
  // Reported fixed, so it is no longer a maybe.
  const fixed = [...runs, make(b, { after: 'run', outcome: [{ n: 2, state: 'fixed', sha }], seen: 'x' })]
  assert.deepEqual((await card(fixed, b)).maybe, [])
})

test('dirty and unpushed are counted for Commit and push', async () => {
  const b = await branch('push')
  const runs = [make(b, { seen: 'x' })]
  assert.deepEqual([(await card(runs, b)).dirty, (await card(runs, b)).unpushed], [false, 0])
  // review.md is the report, which the fix task says not to commit.
  writeFileSync(join(b.worktree, 'review.md'), 'report\n')
  assert.equal((await card(runs, b)).dirty, false)
  writeFileSync(join(b.worktree, 'work.txt'), 'x\n')
  assert.equal((await card(runs, b)).dirty, true)
  await commit(b.worktree, 'work.txt', 'x\n')
  // With no remote there is nothing to push to.
  assert.deepEqual([(await card(runs, b)).dirty, (await card(runs, b)).unpushed], [false, 0])

  const remote = join(root, 'origin.git')
  await git(root, 'init', '--bare', '-b', 'main', remote)
  await git(repo, 'remote', 'add', 'origin', remote)
  assert.equal((await card(runs, b)).unpushed, 1)
  await git(b.worktree, 'push', '-q', '-u', 'origin', b.branch)
  assert.equal((await card(runs, b)).unpushed, 0)
  await commit(b.worktree, 'more.txt', 'y\n')
  assert.equal((await card(runs, b)).unpushed, 1)
})

test('the card names the run folder only while it exists', async () => {
  const b = await branch('folder')
  const runs = [make(b, { seen: 'x' })]
  assert.equal((await card(runs, b)).worktree, b.worktree)
  await git(repo, 'worktree', 'remove', '--force', b.worktree)
  assert.equal((await card(runs, b)).worktree, '')
})
