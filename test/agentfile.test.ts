import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { UNSAFE, readClaude, readCodex, writeClaude, writeCodex } from '../server/agentfile.ts'
import { claudeAgents, codexAgents } from '../server/setup.ts'

const work = mkdtempSync(join(tmpdir(), 'omni-agentfile-'))
after(() => rmSync(work, { recursive: true, force: true }))

const tutor = { name: 'tutor', description: 'Reviews code: "quotes", #hash, - dash, ünïcode', model: 'claude-sonnet-5-5', effort: 'high', tools: ['Read', 'Grep'] }

test('a new Claude file reads back exactly', () => {
  const body = "Line one\n---\n'''\n\"\"\"\nEnd"
  const text = writeClaude('', tutor, body)
  assert.deepEqual(readClaude(text), { ...tutor, body })
})

// Written by hand, the way a person or another tool might: CRLF, a BOM, comments, nested keys, a list and folded text.
const builder = [
  '﻿---',
  'name: builder',
  '# kept as it is',
  'description: >',
  '  Makes small changes',
  '  and commits them.',
  'color: blue',
  'hooks:',
  '  PreToolUse:',
  '    - matcher: Bash',
  'tools:',
  '  - Read',
  '  - Bash(git *)',
  'model: sonnet',
  '---',
  '',
  'You are Builder.',
  '',
].join('\r\n')

test('saving keeps every line the form does not show', () => {
  const { body, ...fields } = readClaude(builder)!
  assert.deepEqual(fields, { name: 'builder', description: 'Makes small changes and commits them.', model: 'sonnet', effort: '', tools: ['Read', 'Bash(git *)'] })
  assert.equal(writeClaude(builder, { ...fields, model: 'opus' }, body), builder.replace('model: sonnet', 'model: opus'))

  const tooled = writeClaude(builder, { ...fields, tools: ['Read'] }, body)
  assert.ok(tooled.startsWith('﻿---\r\n'))
  assert.match(tooled, /\r\nhooks:\r\n {2}PreToolUse:\r\n {4}- matcher: Bash\r\ntools: Read\r\nmodel: sonnet\r\n---\r\n/)
  assert.doesNotMatch(tooled, / {2}- Read/)

  const rewritten = writeClaude(builder, fields, 'You are the new Builder.\nTwo lines.')
  assert.ok(rewritten.endsWith('---\r\n\r\nYou are the new Builder.\r\nTwo lines.\r\n'))
})

test('an emptied field removes its key', () => {
  const text = writeClaude('', tutor, 'Hi')
  const emptied = writeClaude(text, { ...tutor, effort: '', tools: [] }, 'Hi')
  assert.doesNotMatch(emptied, /effort:|tools:/)
  assert.deepEqual(readClaude(emptied), { ...tutor, effort: '', tools: [], body: 'Hi' })
})

const codexTutor = { name: 'tutor', description: 'Says "hi" with a \\ backslash', model: 'gpt-x', effort: 'high', instructions: "Use '''triple''' quotes\nand \"\"\" too\nwith a \\ backslash" }

test('a new Codex file reads back exactly', () => {
  const text = writeCodex('', codexTutor)
  assert.match(text, /developer_instructions = """/)
  assert.deepEqual(readCodex(text), codexTutor)

  const plain = { ...codexTutor, instructions: 'No triple single quotes here.\nTwo lines, with """ and a \\ inside.' }
  const literal = writeCodex('', plain)
  assert.match(literal, /developer_instructions = '''/)
  assert.deepEqual(readCodex(literal), plain)
})

test('Codex saving changes only the part before the first table', () => {
  const original = [
    'name = "helper"',
    'description = "Helps"',
    'features.shell_tool = false',
    "developer_instructions = '''",
    'Help out.',
    '[not a table, still the instructions]',
    "'''",
    '',
    '[mcp_servers.x]',
    'command = "x"',
    '"model" = "inner"',
    '',
  ].join('\n')
  const now = readCodex(original)!
  assert.deepEqual(now, { name: 'helper', description: 'Helps', model: '', effort: '', instructions: 'Help out.\n[not a table, still the instructions]' })
  const saved = writeCodex(original, { ...now, model: 'gpt-x' })
  assert.equal(saved, original.replace("'''\n\n[mcp", `'''\nmodel = "gpt-x"\n\n[mcp`))
  assert.equal(readCodex(saved)!.model, 'gpt-x')
})

test('text the readers cannot parse is refused', () => {
  assert.equal(readClaude('---\nname: x\nno closing line\n'), null)
  assert.equal(readClaude('No frontmatter at all'), null)
  assert.equal(readCodex('name = "x"\ndeveloper_instructions = """\nnever closes\n'), null)
  assert.throws(() => writeClaude('---\nname: x\n', tutor, 'Hi'), { message: UNSAFE })
  assert.throws(() => writeCodex('developer_instructions = """\nopen\n', codexTutor), { message: UNSAFE })
  // Two model lines: Omni changes the first, a reader takes the last, so the save would not read back.
  assert.throws(() => writeClaude('---\nname: x\nmodel: a\nmodel: b\n---\nHi\n', { ...tutor, name: 'x', model: 'c' }, 'Hi'), { message: UNSAFE })
})

test('agent definitions carry their effort', async () => {
  mkdirSync(join(work, 'claude'))
  mkdirSync(join(work, 'codex'))
  writeFileSync(join(work, 'claude', 'a.md'), '---\nname: a\ndescription: A\neffort: high\n---\nHi\n')
  writeFileSync(join(work, 'codex', 'b.toml'), 'name = "b"\ndescription = "B"\nmodel_reasoning_effort = "low"\ndeveloper_instructions = "Hi"\n')
  assert.equal((await claudeAgents(join(work, 'claude'), 'user'))[0].effort, 'high')
  assert.equal((await codexAgents(join(work, 'codex'), 'user'))[0].effort, 'low')
})
