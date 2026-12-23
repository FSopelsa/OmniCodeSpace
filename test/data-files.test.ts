import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readDataFiles } from '../server/data-files.ts'
import { DATASETS, savedCharts, specOf, suggest } from '../src/builder.ts'

test('local CSV, JSON and JSONL become chart rows with stable, safe field names', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'omni-files-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  assert.deepEqual(await readDataFiles(home), { files: {}, warnings: [] })
  const folder = join(home, '.omni', 'data')
  mkdirSync(folder, { recursive: true })
  const csv = join(folder, 'builds.csv')
  writeFileSync(csv, '\uFEFFDay,Name,Time.ms\r\n2026-03-27,"a, ""quoted""\ntask",1.5\r\n2026-03-28,b,\r\n')
  writeFileSync(join(folder, 'groups.json'), '[{"__proto__":"A","group.name":"x"},{"__proto__":"B","other":null}]')
  writeFileSync(join(folder, 'series.jsonl'), '{"cost":5}\n\n{"cost":0}\n')
  const { files, warnings } = await readDataFiles(home)
  assert.deepEqual(warnings, [])
  const data = files['file:builds.csv']
  const datasets = { ...DATASETS, ...files }
  const pick = suggest('file:builds.csv', datasets)
  assert.equal(data.fields[pick.x].type, 'temporal')
  assert.equal(data.fields[pick.y].label, 'Time.ms')
  assert.equal(data.rows[0][pick.color], 'a, "quoted"\ntask')
  assert.deepEqual(data.rows.map((r) => r[pick.y]), [1.5, null])
  assert.equal(data.rows[0][pick.x], new Date(2026, 2, 27).getTime())
  for (const [name, file] of Object.entries(files)) {
    const first = suggest(name, datasets)
    assert.ok(file.fields[first.x] && file.fields[first.y])
    assert.ok(Object.keys(file.fields).every((key) => /^[a-zA-Z0-9_]+$/.test(key) && key !== '__proto__'))
    assert.ok(specOf(first, datasets).encoding.y)
  }
  const saved = [{ ...pick, title: 'Builds' }]
  writeFileSync(csv, 'Name,Time.ms,Day\nc,7,2026-03-28\n')
  const reloaded = (await readDataFiles(home)).files
  assert.deepEqual(savedCharts(JSON.stringify(saved), reloaded), saved)
  assert.equal(reloaded[pick.dataset].rows[0][pick.y], 7)
})

test('unreadable, malformed and oversized datasets cannot spoil the other files or leak their contents', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'omni-files-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const folder = join(home, '.omni', 'data')
  mkdirSync(folder, { recursive: true })
  const put = (name: string, value: string) => writeFileSync(join(folder, name), value)
  put('ok.csv', 'x,n\nA,1\n')
  put('private.txt', 'x,n\nB,2\n')
  put('bad.jsonl', '{"x":1}\nprivate-data')
  put('nested.json', '[{"x":{"url":"private-data"}}]')
  put('bad.csv', 'a,b\n"unfinished,2')
  put('duplicate.csv', 'a,a\n1,2')
  put('wide.csv', 'a,b\n1,2,3')
  put('large.json', ' '.repeat(1_048_577))
  put('many.csv', 'a,b\n' + 'x,1\n'.repeat(2001))
  const { files, warnings } = await readDataFiles(home)
  assert.deepEqual(Object.keys(files), ['file:ok.csv'])
  assert.equal(warnings.length, 7)
  assert.doesNotMatch(JSON.stringify(warnings), /private-data/)
  const linked = join(home, 'linked')
  mkdirSync(linked)
  symlinkSync(join(home, '.omni'), join(linked, '.omni'), 'junction')
  assert.deepEqual((await readDataFiles(linked)).files, {})
})
