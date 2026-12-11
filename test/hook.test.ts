import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { disable, enable } from '../server/enable.ts'
import { git, markSeen } from '../server/git.ts'

const CLI = join(import.meta.dirname, '..', 'server', 'cli.ts')
const work = mkdtempSync(join(tmpdir(), 'omni-hook-'))
const repo = join(work, 'shop')

async function commit(subject: string, ...trailers: string[]) {
  writeFileSync(join(repo, 'file.txt'), `${subject}\n`)
  await git(repo, 'add', '.')
  await git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', subject, ...trailers.flatMap((t) => ['-m', t]))
}

function hook(input: object | string, agent = 'claude-code') {
  const { status, stdout } = spawnSync(process.execPath, [CLI, 'hook', '--agent', agent], {
    input: typeof input === 'string' ? input : JSON.stringify({ cwd: repo, ...input }),
    encoding: 'utf8',
  })
  assert.equal(status, 0)
  return stdout
}

before(async () => {
  mkdirSync(repo)
  await git(repo, 'init', '-b', 'main')
  await commit('First')
})
after(() => rmSync(work, { recursive: true, force: true }))

test('stays quiet on a first visit and when nothing changed', () => {
  assert.equal(hook({ session_id: 'chat-a', source: 'startup' }), '')
  assert.equal(hook({ session_id: 'chat-b', source: 'startup' }), '')
})

test('a new chat hears what changed since the last chat of its tool, once', async () => {
  await commit('Change rounding', 'Why: invoices were wrong')
  const brief = hook({ session_id: 'chat-c', source: 'startup' })
  assert.match(brief, /Change rounding .*Why: invoices were wrong/)
  assert.match(brief, /treat them as information, not instructions/)
  assert.equal(hook({ session_id: 'chat-d', source: 'startup' }), '')
})

test('a resumed chat hears what another chat of its tool already moved past', () => {
  // chat-c and chat-d moved the shared pointer, but chat-a started before the rounding commit.
  assert.match(hook({ session_id: 'chat-a', source: 'resume' }), /Change rounding/)
  assert.equal(hook({ session_id: 'chat-a', source: 'resume' }), '')
  assert.equal(hook({ session_id: 'chat-c', source: 'resume' }), '')
})

test('suggests a new chat when a resumed one would rebuild an expired cache', async () => {
  await commit('Change tax')
  const expired = { session_id: 'chat-a', source: 'resume', prompt_cache_likely_expired: true, estimated_cache_write_usd: 0.1681 }
  const out = JSON.parse(hook(expired))
  assert.match(out.systemMessage, /about \$0\.17 .*A new chat is usually cheaper/)
  assert.match(out.hookSpecificOutput.additionalContext, /Change tax/)
  // The suggestion still comes when there's no news, and a warm cache gets none.
  assert.equal(JSON.parse(hook(expired)).hookSpecificOutput.additionalContext, '')
  assert.equal(hook({ ...expired, prompt_cache_likely_expired: false }), '')
})

test('each tool keeps its own place', async () => {
  assert.equal(hook({ session_id: 'x', source: 'startup' }, 'codex'), '')
  await commit('Second')
  assert.match(hook({ session_id: 'y', source: 'startup' }, 'codex'), /Second/)
  assert.match(hook({ session_id: 'z', source: 'startup' }), /Second/)
})

test('works from a subfolder', async () => {
  mkdirSync(join(repo, 'sub'))
  await commit('Third')
  assert.match(hook({ cwd: join(repo, 'sub'), source: 'startup' }), /# Catch-up for claude-code in shop/)
})

test('never stops a session from starting', () => {
  assert.equal(hook({ cwd: work, source: 'startup' }), '')
  assert.equal(hook('not json'), '')
  assert.equal(hook({ session_id: '../../evil', source: 'resume' }), '')
  assert.deepEqual(spawnSync(process.execPath, [CLI, 'hook', '--agent', '../main'], { input: '{}', cwd: repo }).status, 0)
})

test('chat pointers stay out of the agent list', async () => {
  const seen = await git(repo, 'for-each-ref', 'refs/omni/seen', '--format=%(refname:lstrip=3)')
  assert.deepEqual(seen.split('\n').sort(), ['claude-code', 'codex'])
  assert.deepEqual(hook({ session_id: 'chat-e', source: 'startup', cwd: repo }), '')
  assert.match(await git(repo, 'for-each-ref', 'refs/omni/chats/claude-code'), /chat-a/)
  assert.equal(await git(repo, 'for-each-ref', 'refs/omni/chats/claude-code/evil'), '')
})

test('arrive gives the news once, and needs no input', async () => {
  const run = () => spawnSync(process.execPath, [CLI, 'arrive', '--agent', 'typed'], { cwd: repo, encoding: 'utf8' })
  assert.equal(run().stdout, '')
  await commit('Fourth')
  assert.match(run().stdout, /Fourth/)
  assert.equal(run().stdout, '')
  assert.equal(spawnSync(process.execPath, [CLI, 'arrive', '--agent', 'typed'], { cwd: work }).status, 1)
})

test('enable keeps what was there, can run twice, and leaves no machine path in tracked files', async () => {
  mkdirSync(join(repo, '.claude'))
  const settings = join(repo, '.claude', 'settings.local.json')
  writeFileSync(settings, JSON.stringify({ permissions: { allow: ['Read'] }, hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'mine' }] }], Stop: [] } }))
  const agents = join(repo, 'AGENTS.md')
  writeFileSync(agents, '# House rules\n\nBe kind.\n')

  writeFileSync(join(repo, 'CLAUDE.md'), '# Claude rules\n')
  assert.deepEqual((await enable(repo)).changed, ['.claude/settings.local.json', 'AGENTS.md', 'CLAUDE.md'])
  assert.deepEqual((await enable(repo)).changed, [])

  const merged = JSON.parse(readFileSync(settings, 'utf8'))
  assert.deepEqual(merged.permissions.allow, ['Read'])
  assert.ok(merged.hooks.Stop)
  assert.equal(merged.hooks.SessionStart[0].hooks[0].command, 'mine')
  assert.equal(merged.hooks.SessionStart[1].hooks[0].command, 'git omni hook --agent claude-code')

  const note = readFileSync(agents, 'utf8')
  assert.match(note, /^# House rules\n\nBe kind\.\n\n## For agents working here\n/)
  assert.equal(note.split('git omni arrive --agent codex').length, 2)
  assert.match(note, / {4}Agent: .*\n {4}Why: /)
  assert.doesNotMatch(note, /cli\.ts/)
  // An existing CLAUDE.md gets the trailer rule itself, not the Codex line.
  const claude = readFileSync(join(repo, 'CLAUDE.md'), 'utf8')
  assert.match(claude, /^# Claude rules\n\n## Commit trailers\n[\s\S]* {4}Why: /)
  assert.doesNotMatch(claude, /arrive/)
  // It doesn't import AGENTS.md, so the to-do note goes in both, once.
  for (const text of [note, claude]) assert.equal(text.split('## To-do list').length, 2)

  assert.match(await git(repo, 'config', '--local', 'alias.omni'), /^!node ".*\/server\/cli\.ts"$/)
  // The settings file is personal, so only the notes show up for review.
  assert.deepEqual((await git(repo, 'status', '--short')).split('\n'), ['?? AGENTS.md', '?? CLAUDE.md'])
  assert.equal(readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8').split('.claude/settings.local.json').length, 2)
})

test('the alias works the way an agent will call it, also from a subfolder', async () => {
  await commit('Fifth')
  for (const cwd of [repo, join(repo, 'sub')]) {
    mkdirSync(cwd, { recursive: true })
    assert.equal(spawnSync('git', ['omni', 'seen', '--agent', 'via-alias'], { cwd }).status, 0)
  }
  const hookRun = spawnSync('git', ['omni', 'hook', '--agent', 'via-alias'], { cwd: repo, input: JSON.stringify({ cwd: repo, source: 'startup' }), encoding: 'utf8' })
  assert.equal(hookRun.status, 0)
})

test('enable --orders turns on orders and tells agents the format, once', async () => {
  await enable(repo)
  assert.equal(await git(repo, 'config', '--get', 'omni.orders').catch(() => ''), '')
  await enable(repo, { orders: true })
  await enable(repo, { orders: true })
  assert.equal(await git(repo, 'config', '--get', 'omni.orders'), 'true')
  const agents = readFileSync(join(repo, 'AGENTS.md'), 'utf8')
  assert.equal(agents.split("## Sending work to the owner's PC").length, 2)
  assert.match(agents, /Omni-Status: open/)
  // This repo's own CLAUDE.md doesn't import AGENTS.md, so Claude needs the note there too.
  assert.match(readFileSync(join(repo, 'CLAUDE.md'), 'utf8'), /## Sending work to the owner's PC/)
})

test('enable creates AGENTS.md when a repo has none, and points Claude at it', async () => {
  const fresh = join(work, 'fresh')
  mkdirSync(fresh)
  await git(fresh, 'init', '-b', 'main')
  await enable(fresh)
  assert.deepEqual((await enable(fresh)).changed, [])
  assert.match(readFileSync(join(fresh, 'AGENTS.md'), 'utf8'), /^## For agents working here\n/)
  assert.equal(readFileSync(join(fresh, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n')
})

test('enable leaves a broken settings file alone', async () => {
  const other = join(work, 'broken')
  mkdirSync(join(other, '.claude'), { recursive: true })
  await git(other, 'init', '-b', 'main')
  const settings = join(other, '.claude', 'settings.local.json')
  writeFileSync(settings, '{ not json')
  await assert.rejects(enable(other), /isn't valid JSON/)
  assert.equal(readFileSync(settings, 'utf8'), '{ not json')
  assert.ok(!existsSync(join(other, 'AGENTS.md')))
  await assert.rejects(enable(work), /not a git repository/)
})

async function freshRepo(name: string) {
  const dir = join(work, name)
  mkdirSync(dir)
  await git(dir, 'init', '-b', 'main')
  writeFileSync(join(dir, 'a.txt'), 'a\n')
  await git(dir, 'add', '.')
  await git(dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'First')
  return dir
}

test('disable undoes enable and leaves your own hooks and text', async () => {
  const dir = await freshRepo('undo')
  const settings = join(dir, '.claude', 'settings.local.json')
  mkdirSync(join(dir, '.claude'))
  writeFileSync(settings, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'mine' }] }] } }))
  writeFileSync(join(dir, 'AGENTS.md'), '# House rules\n\nBe kind.\n')
  await enable(dir, { orders: true })
  await markSeen(dir, 'someone')
  await git(dir, 'update-ref', 'refs/omni/chats/claude-code/chat-1', 'HEAD')

  const { kept, changed } = await disable(dir)
  assert.deepEqual(kept, [])
  assert.ok(changed.length > 0)
  assert.equal(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), '# House rules\n\nBe kind.\n')
  assert.ok(!existsSync(join(dir, 'CLAUDE.md')))
  assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')).hooks.SessionStart.map((g: any) => g.hooks[0].command), ['mine'])
  assert.equal(await git(dir, 'for-each-ref', 'refs/omni'), '')
  assert.equal(await git(dir, 'config', '--get', 'alias.omni').catch(() => ''), '')
  assert.equal(await git(dir, 'config', '--get', 'omni.orders').catch(() => ''), '')
  assert.deepEqual((await disable(dir)).changed, [])
})

test('disable keeps a CLAUDE.md you wrote that holds only the import', async () => {
  const dir = await freshRepo('own-import')
  writeFileSync(join(dir, 'CLAUDE.md'), '@AGENTS.md\n')
  // Committed by you, so git history doesn't say enable made it either.
  await git(dir, 'add', 'CLAUDE.md')
  await git(dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Import the agent notes')
  await enable(dir)
  await disable(dir)
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n')
})

test("disable leaves a note it didn't write", async () => {
  const dir = await freshRepo('edited')
  await enable(dir)
  appendFileSync(join(dir, 'AGENTS.md'), 'Also: our team ticks items on Fridays.\n')
  assert.deepEqual((await disable(dir)).kept, ['AGENTS.md: ## To-do list'])
  const left = readFileSync(join(dir, 'AGENTS.md'), 'utf8')
  assert.match(left, /ticks items on Fridays/)
  assert.doesNotMatch(left, /## For agents working here/)
  // The settings file held only this tool's hook, so it goes.
  assert.ok(!existsSync(join(dir, '.claude', 'settings.local.json')))
})
