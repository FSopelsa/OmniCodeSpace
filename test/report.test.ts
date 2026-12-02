import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reportParts, splitIdentifiers } from '../src/report.ts'

test('only actual Markdown headings open disclosures and the summary and next step surface first', () => {
  const parsed = reportParts([
    '# Review', '', '## Summary', '', 'One finding is open.', '',
    '## 1. Recognize exit code 1', '', '~~~log', '# Not a heading', 'EACCES', '~~~', '',
    '## Next steps', '', 'Fix the path.', '',
    '## Verification', '', 'Reproduced with `test/run.ts:42`.',
  ].join('\n'))
  assert.equal(parsed.summary, 'One finding is open.')
  assert.equal(parsed.next, 'Fix the path.')
  assert.deepEqual(parsed.details.map((part) => part.title), ['1. Recognize exit code 1', 'Verification'])
  assert.match(parsed.details[0].markdown, /# Not a heading/)
})

test('agent report fields keep evidence and unchecked work below the outcome', () => {
  const parsed = reportParts('- **Done:** Updated the report.\n- **Checked:** Tests passed.\n- **Not done or not checked:** Live accounts.')
  assert.match(parsed.summary, /Updated the report/)
  assert.deepEqual(parsed.details.map((part) => part.title), ['Checked', 'Not done or not checked'])
  assert.match(parsed.details[1].markdown, /Live accounts/)
})

test('older numbered reviews keep each finding visible in the list of disclosures', () => {
  const parsed = reportParts('# Review\n\n## Findings\n\n1. **EACCES on startup**\n\n   Details.\n\n2. **Exit code 2**\n\n   More evidence.')
  assert.deepEqual(parsed.details.map((part) => part.title), ['1. EACCES on startup', '2. Exit code 2'])
  assert.match(parsed.details[0].markdown, /Details/)
  assert.equal(reportParts('# 1. EACCES\n\nReproduced.').details[0].title, '1. EACCES')
})

test('plain report previews remain short and retain the full text in details', () => {
  const markdown = `The operation finished. ${'This is supporting context. '.repeat(60)}`
  const parsed = reportParts(markdown)
  assert.ok(parsed.summary.length < 720)
  assert.equal(parsed.details[0].markdown, markdown.trim())
  assert.equal(parsed.details[0].title, 'Full summary')
})

test('identifiers stand out without interpreting their punctuation as markup', () => {
  const parts = splitIdentifiers('Saw HTTP 429, exit code 1, EACCES, src/run.ts:42 and 1aa203f.')
  assert.deepEqual(parts.filter((_, i) => i % 2), ['HTTP 429', 'exit code 1', 'EACCES', 'src/run.ts:42', '1aa203f'])
})
