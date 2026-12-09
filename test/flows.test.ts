import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { git } from '../server/git.ts'
import { FLOW_DIR, gitPath, listFlows, readFlow } from '../server/flows.ts'
import { keys, sharedPath, typeOf } from '../src/explain.ts'

Object.assign(process.env, { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' })
const root = mkdtempSync(join(tmpdir(), 'omni-flows-'))
const repo = join(root, 'shop')
const outside = join(root, 'outside')
let sha = ''
after(() => rmSync(root, { recursive: true, force: true }))

const SRC = 'export function add(a, b) {\n  const sum = a + b\n  return sum\n}\n'
const step = (file: string, line: number, value: unknown, more = {}) => ({ file, line, value, ...more })
const flow = (steps: object[], over = {}) => ({
  title: 'Add two numbers',
  follows: 'sum',
  commit: sha,
  examples: [
    { name: 'Small', input: { a: 1, b: 2 }, steps },
    { name: 'Negative', input: { a: -1, b: 1 }, steps: [step('src/add.js', 2, 0)] },
  ],
  ...over,
})
const save = (slug: string, doc: unknown) => writeFileSync(join(repo, FLOW_DIR, `${slug}.json`), typeof doc === 'string' ? doc : JSON.stringify(doc))
const commitAll = async (message: string) => (await git(repo, 'add', '-A'), await git(repo, 'commit', '-q', '-m', message), git(repo, 'rev-parse', 'HEAD'))

before(async () => {
  mkdirSync(join(repo, 'src'), { recursive: true })
  mkdirSync(join(repo, FLOW_DIR), { recursive: true })
  mkdirSync(outside)
  await git(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'src', 'add.js'), SRC)
  writeFileSync(join(repo, 'src', 'other.js'), 'one\ntwo\n')
  sha = await commitAll('First')
})

test('a valid flow lists beside a malformed one, which keeps its own error', async () => {
  save('add', flow([step('src/add.js', 2, 3, { label: 'sum', changed: true }), step('src/add.js', 3, 3)]))
  save('broken', '{ not json')
  save('Bad_Name', flow([]))
  const list = await listFlows(repo)
  assert.deepEqual(list, [
    { slug: 'add', title: 'Add two numbers', follows: 'sum', examples: 2 },
    { slug: 'broken', error: 'Not valid JSON.' },
  ])
  const detail = await readFlow(repo, 'add')
  assert.deepEqual(detail.files, { 'src/add.js': 'same' })
  assert.deepEqual(detail.examples[0].steps[0].code, { start: 1, lines: SRC.split('\n').slice(0, 4) })
  assert.equal(detail.examples[0].steps[0].label, 'sum')
  assert.deepEqual(await listFlows(join(root, 'outside')), [])
})

test('bad input is refused: slug, commit, line, paths', async () => {
  await assert.rejects(readFlow(repo, '../add'), /lowercase letters/)
  await assert.rejects(readFlow(repo, 'missing'), /No flow with that name/)
  save('unknown', flow([step('src/add.js', 1, 1)], { commit: 'f'.repeat(40) }))
  await assert.rejects(readFlow(repo, 'unknown'), /isn't in this checkout/)
  save('short', flow([step('src/add.js', 1, 1)], { commit: sha.slice(0, 7) }))
  await assert.rejects(readFlow(repo, 'short'), /full SHA/)
  save('far', flow([step('src/add.js', 99, 1)]))
  await assert.rejects(readFlow(repo, 'far'), /past the end of the file/)
  for (const file of ['../shop/src/add.js', 'src/../src/add.js', '/etc/passwd', 'C:/Windows/win.ini', 'src\\add.js', './src/add.js', 'src//add.js']) {
    assert.equal(gitPath(file), false, file)
    save('path', flow([step(file, 1, 1)]))
    await assert.rejects(readFlow(repo, 'path'), /repo-relative/)
  }
  writeFileSync(join(repo, 'src', 'new.js'), 'untracked\n')
  save('untracked', flow([step('src/new.js', 1, 1)]))
  await assert.rejects(readFlow(repo, 'untracked'), /isn't a tracked file/)
  save('folder', flow([step('src', 1, 1)]))
  await assert.rejects(readFlow(repo, 'folder'), /isn't a tracked file/)
  save('glob', flow([step('src/*.js', 1, 1)]))
  await assert.rejects(readFlow(repo, 'glob'), /isn't a tracked file/)
  save('one', { ...flow([step('src/add.js', 1, 1)]), examples: [flow([step('src/add.js', 1, 1)]).examples[0]] })
  await assert.rejects(readFlow(repo, 'one'), /two or three examples/)
})

test('links are not followed, for flows or source', async () => {
  // A committed symlink is mode 120000, so it isn't a regular file at the commit.
  const target = await git(repo, 'rev-parse', `${sha}:src/other.js`)
  await git(repo, 'update-index', '--add', '--cacheinfo', `120000,${target},src/link.js`)
  const linked = await git(repo, 'commit', '-q', '-m', 'Link').then(() => git(repo, 'rev-parse', 'HEAD'))
  save('link', flow([step('src/link.js', 1, 1)], { commit: linked }))
  await assert.rejects(readFlow(repo, 'link'), /isn't a tracked file/)

  // A project whose flows folder is a junction to a folder outside it.
  const linkedRepo = join(root, 'linked')
  mkdirSync(join(linkedRepo, '.omni'), { recursive: true })
  await git(linkedRepo, 'init', '-q', '-b', 'main')
  writeFileSync(join(outside, 'escape.json'), JSON.stringify(flow([step('src/add.js', 1, 1)])))
  symlinkSync(outside, join(linkedRepo, FLOW_DIR), 'junction')
  const list = await listFlows(linkedRepo)
  assert.equal(list.length, 1)
  assert.match(list[0].error!, /goes through a link/)
  await assert.rejects(readFlow(linkedRepo, 'escape'), /goes through a link/)
})

test('stale state follows committed, staged and unstaged edits, and saved values stay readable', async () => {
  save('add', flow([step('src/add.js', 2, 3), step('src/other.js', 2, 'two')]))
  const files = async () => (await readFlow(repo, 'add')).files
  assert.deepEqual(await files(), { 'src/add.js': 'same', 'src/other.js': 'same' })

  writeFileSync(join(repo, 'src', 'add.js'), SRC.replace('a + b', 'b + a'))
  assert.equal((await files())['src/add.js'], 'changed', 'unstaged')
  await git(repo, 'add', 'src/add.js')
  assert.equal((await files())['src/add.js'], 'changed', 'staged')
  await git(repo, 'commit', '-q', '-m', 'Swap', '--', 'src/add.js')
  const after = await readFlow(repo, 'add')
  assert.equal(after.files['src/add.js'], 'changed', 'committed')
  assert.equal(after.examples[0].steps[0].code!.lines[1], '  const sum = b + a', 'live lines with the stale label')

  // Moved: the line is past the end now. Deleted: no excerpt. Values stay either way.
  writeFileSync(join(repo, 'src', 'other.js'), 'one\n')
  let shown = (await readFlow(repo, 'add')).examples[0].steps[1]
  assert.deepEqual([shown.value, shown.code, Boolean(shown.note)], ['two', undefined, true])
  rmSync(join(repo, 'src', 'other.js'))
  const gone = await readFlow(repo, 'add')
  shown = gone.examples[0].steps[1]
  assert.deepEqual([gone.files['src/other.js'], shown.value, shown.code], ['gone', 'two', undefined])
  assert.match(shown.note!, /gone/)
})

test('another example matches by ordered file:line, so loop passes stay apart', () => {
  const at = (...lines: number[]) => lines.map((line) => ({ file: 'a.js', line }))
  // Shown: 1, loop 2-3 twice, 4. Other: 1, loop once, then leaves for 9.
  assert.deepEqual(keys(at(1, 2, 2)), ['a.js:1#0', 'a.js:2#0', 'a.js:2#1'])
  assert.deepEqual(sharedPath(at(1, 2, 3, 2, 3, 4), at(1, 2, 3, 9)), { rows: [0, 1, 2], splits: [2] })
  assert.deepEqual(sharedPath(at(1, 2), at(1, 2)), { rows: [0, 1], splits: [] })
  // Two branches that meet again at the end: the split is where they part, not where they end.
  assert.deepEqual(sharedPath(at(1, 2, 3, 9), at(1, 2, 5, 9)), { rows: [0, 1, 3], splits: [1] })
  // A detour between shared lines is a split too.
  assert.deepEqual(sharedPath(at(1, 2), at(1, 7, 2)), { rows: [0, 1], splits: [0] })
  assert.equal(sharedPath(at(1), at(5)), null)
  assert.deepEqual([typeOf({ value: [1, 2] }), typeOf({ value: null }), typeOf({ value: 'x', type: 'date' })], ['array of 2', 'null', 'date'])
})

test('a live excerpt is not read through a junction the index does not know about', async () => {
  writeFileSync(join(outside, 'add.js'), SRC)
  renameSync(join(repo, 'src'), join(repo, 'src-real'))
  symlinkSync(outside, join(repo, 'src'), 'junction')
  try {
    save('junction', flow([step('src/add.js', 1, 1)]))
    const shown = await readFlow(repo, 'junction')
    assert.equal(shown.files['src/add.js'], 'gone')
    assert.equal(shown.examples[0].steps[0].code, undefined)
  } finally {
    rmSync(join(repo, 'src'))
    renameSync(join(repo, 'src-real'), join(repo, 'src'))
  }
})
