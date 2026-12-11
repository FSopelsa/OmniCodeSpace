import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { EVENT_COMMAND, LOGIN, check, eventsOn, install, installEvents, installedOwner, ownerOf, readState, removeEvents, skip, turnOff, turnOn } from '../server/everywhere.ts'
import { git } from '../server/git.ts'

const CLI = join(import.meta.dirname, '..', 'server', 'cli.ts')
const work = mkdtempSync(join(tmpdir(), 'omni-everywhere-'))
const repo = join(work, 'shop')

async function makeRepo(dir: string) {
  mkdirSync(dir)
  await git(dir, 'init', '-b', 'main')
  await git(dir, 'config', '--local', 'user.name', 'Test')
  await git(dir, 'config', '--local', 'user.email', 'test@example.com')
  await git(dir, 'config', '--local', 'commit.gpgsign', 'false')
}

before(() => makeRepo(repo))
// The retries cover the timed-out commit's signer script, which can outlive its test for a moment.
after(() => rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 }))

test('reads the owner from GitHub URLs only', () => {
  assert.equal(ownerOf('https://github.com/FSopelsa/OmniCodeSpace.git'), 'FSopelsa')
  assert.equal(ownerOf('git@github.com:Loamasa/us-mobile.git'), 'Loamasa')
  assert.equal(ownerOf('ssh://git@github.com/FSopelsa/x'), 'FSopelsa')
  assert.equal(ownerOf('ssh://git@github.com:22/FSopelsa/x'), 'FSopelsa')
  assert.equal(ownerOf('https://gitlab.com/FSopelsa/x.git'), '')
  // github.com must be the host, not part of another host or of a path.
  assert.equal(ownerOf('https://notgithub.com/FSopelsa/x.git'), '')
  assert.equal(ownerOf('https://github.com.evil.example/FSopelsa/x'), '')
  assert.equal(ownerOf('https://evil.example/github.com/FSopelsa/x'), '')
})

test('without an origin, the first remote decides whose repo it is', async () => {
  const other = join(work, 'upstream-only')
  await makeRepo(other)
  await git(other, 'remote', 'add', 'upstream', 'https://github.com/FSopelsa/shop.git')
  assert.equal((await readState(other, 'FSopelsa')).own, true)
  await git(other, 'remote', 'set-url', 'upstream', 'git@github.com:Loamasa/shop.git')
  assert.equal((await readState(other, 'FSopelsa')).own, false)
})

test('a repo is on, off or skipped, and whose it is', async () => {
  // fresh repo, no remotes
  assert.deepEqual(await readState(repo, 'FSopelsa'), { state: 'off', own: true })
  await git(repo, 'remote', 'add', 'origin', 'https://github.com/fsopelsa/shop.git')
  assert.equal((await readState(repo, 'FSopelsa')).own, true) // case ignored
  await git(repo, 'remote', 'set-url', 'origin', 'git@github.com:Loamasa/shop.git')
  assert.equal((await readState(repo, 'FSopelsa')).own, false)
  await git(repo, 'config', '--local', 'omni.skip', 'true')
  assert.equal((await readState(repo)).state, 'skipped')
  await git(repo, 'config', '--local', 'alias.omni', '!node x')
  assert.equal((await readState(repo)).state, 'on') // on wins over skipped
})

const commitCount = (dir: string) => git(dir, 'rev-list', '--count', 'HEAD').then(Number)

test('turn on commits only the notes, including new files, in a repo with no commits yet', async () => {
  const dir = join(work, 'unborn')
  await makeRepo(dir)
  writeFileSync(join(dir, 'other.txt'), 'mine')
  await git(dir, 'add', 'other.txt')
  const done = await turnOn(dir)
  assert.equal(done.committed, true)
  assert.equal(done.reason, '')
  assert.deepEqual((await git(dir, 'log', '-1', '--name-only', '--format=')).split('\n').sort(), ['AGENTS.md', 'CLAUDE.md'])
  assert.match(await git(dir, 'log', '-1', '--format=%B'), /^Agent: OmniCodeSpace$/m)
  // A file you had staged stays staged and out of the notes commit.
  assert.equal(await git(dir, 'status', '--porcelain'), 'A  other.txt')
  assert.equal(await git(dir, 'config', '--local', 'omni.orders'), 'true')
  assert.equal((await readState(dir)).state, 'on')
})

test('turn on commits AGENTS.md and leaves out a gitignored CLAUDE.md', async () => {
  const dir = join(work, 'ignored')
  await makeRepo(dir)
  writeFileSync(join(dir, '.gitignore'), 'CLAUDE.md\n')
  const done = await turnOn(dir)
  assert.equal(done.committed, true)
  assert.equal(await git(dir, 'log', '-1', '--name-only', '--format='), 'AGENTS.md')
  assert.equal(await git(dir, 'status', '--porcelain'), '?? .gitignore')
})

test('turn on leaves the notes uncommitted when you had edits in them', async () => {
  const dir = join(work, 'edited')
  await makeRepo(dir)
  writeFileSync(join(dir, 'AGENTS.md'), '# Mine\n')
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-m', 'first')
  writeFileSync(join(dir, 'AGENTS.md'), '# Mine\n\nedited\n')
  const done = await turnOn(dir)
  assert.equal(done.committed, false)
  assert.match(done.reason, /uncommitted changes of yours/)
  assert.equal(await commitCount(dir), 1)
})

// Signing is the one step of a commit that these repos can make fail or stall without a hook.
async function signWith(dir: string, script: string) {
  const file = join(work, `signer-${dir.split(/[\\/]/).pop()}`)
  writeFileSync(file, `#!/bin/sh\n${script}\n`)
  chmodSync(file, 0o755)
  await git(dir, 'config', '--local', 'gpg.program', file)
  await git(dir, 'config', '--local', 'commit.gpgsign', 'true')
}

test('turn on commits even when the repo has a failing pre-commit hook', async () => {
  const dir = join(work, 'hooked')
  await makeRepo(dir)
  const hooks = join(work, 'failing-hooks')
  mkdirSync(hooks)
  writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n')
  chmodSync(join(hooks, 'pre-commit'), 0o755)
  await git(dir, 'config', '--local', 'core.hooksPath', hooks)
  assert.equal((await turnOn(dir)).committed, true)
})

test('turn on reports a failing commit and keeps the repo on', async () => {
  const dir = join(work, 'unsigned')
  await makeRepo(dir)
  await signWith(dir, 'exit 1')
  // Makes git print a line-ending warning first, as it does on Windows, so the reason must skip it.
  await git(dir, 'config', '--local', 'core.autocrlf', 'true')
  const done = await turnOn(dir)
  assert.equal(done.committed, false)
  assert.match(done.reason, /^git commit failed: (error|fatal): /)
  assert.doesNotMatch(done.reason, /warning|Command failed/)
  assert.equal((await readState(dir)).state, 'on')
})

test('turn on says so when the commit takes too long', async () => {
  const dir = join(work, 'slow')
  await makeRepo(dir)
  await signWith(dir, 'sleep 3')
  const done = await turnOn(dir, 500)
  assert.equal(done.committed, false)
  assert.match(done.reason, /timed out after 0\.5 s.*index\.lock/)
  assert.doesNotMatch(done.reason, /Command failed/)
})

test('turn on leaves the notes uncommitted on a detached HEAD', async () => {
  const dir = join(work, 'detached')
  await makeRepo(dir)
  await git(dir, 'commit', '--allow-empty', '-m', 'first')
  await git(dir, 'checkout', '--detach')
  const done = await turnOn(dir)
  assert.equal(done.committed, false)
  assert.match(done.reason, /detached/)
  assert.equal(await commitCount(dir), 1)
})

test('turn off commits the removal and is remembered as skipped', async () => {
  const dir = join(work, 'off')
  await makeRepo(dir)
  await turnOn(dir)
  const done = await turnOff(dir)
  assert.equal(done.committed, true)
  assert.equal(await git(dir, 'log', '-1', '--format=%s'), 'Turn off OmniCodeSpace')
  assert.deepEqual((await git(dir, 'log', '-1', '--name-only', '--format=')).split('\n').sort(), ['AGENTS.md', 'CLAUDE.md'])
  assert.equal(await git(dir, 'status', '--porcelain'), '')
  assert.deepEqual(await readState(dir), { state: 'skipped', own: true })
})

test('turn off removes a CLAUDE.md an older turn on committed, before git config remembered it', async () => {
  const dir = join(work, 'off-legacy')
  await makeRepo(dir)
  await turnOn(dir)
  await git(dir, 'config', '--local', '--unset', 'omni.createdclaudemd')
  assert.equal((await turnOff(dir)).committed, true)
  assert.equal(existsSync(join(dir, 'CLAUDE.md')), false)
})

test('turn on clears a skip', async () => {
  const dir = join(work, 'unskip')
  await makeRepo(dir)
  await skip(dir)
  assert.equal((await readState(dir)).state, 'skipped')
  await turnOn(dir)
  assert.equal((await readState(dir)).state, 'on')
})

test('a login is a GitHub login or it is not used', () => {
  for (const ok of ['FSopelsa', 'a', 'a-b', 'a1-2b', 'a'.repeat(39)]) assert.ok(LOGIN.test(ok), ok)
  for (const bad of ['', '-a', 'a-', 'a--b', 'a b', 'a"b', 'a/b', 'a'.repeat(40)]) assert.ok(!LOGIN.test(bad), bad)
})

// A repo with a commit, so it can have linked worktrees.
async function committedRepo(dir: string) {
  await makeRepo(dir)
  await git(dir, 'commit', '--allow-empty', '-m', 'first')
}

test('the check is quiet when on, skipped, in a linked worktree, or outside a repo', async () => {
  const on = join(work, 'quiet-on')
  await makeRepo(on)
  await turnOn(on)
  assert.equal(await check(on, 'claude-code', 'FSopelsa'), '')

  const skipped = join(work, 'quiet-skipped')
  await makeRepo(skipped)
  await skip(skipped)
  assert.equal(await check(skipped, 'claude-code', 'FSopelsa'), '')

  const main = join(work, 'quiet-main')
  await committedRepo(main)
  const linked = join(work, 'quiet-linked')
  await git(main, 'worktree', 'add', linked)
  assert.equal(await check(linked, 'claude-code', 'FSopelsa'), '')
  assert.equal((await readState(main)).state, 'off')

  assert.equal(await check(mkdtempSync(join(work, 'plain-')), 'claude-code', 'FSopelsa'), '')
})

test('the check turns on an own repo from a subfolder and says so', async () => {
  const dir = join(work, 'auto-own')
  await makeRepo(dir)
  mkdirSync(join(dir, 'sub'))
  assert.match(await check(join(dir, 'sub'), 'claude-code', 'FSopelsa'), /^Turned on OmniCodeSpace here .* committed its notes/)
  assert.equal((await readState(dir)).state, 'on')
})

test('the check says so when the notes were already in place', async () => {
  const dir = join(work, 'auto-placed')
  await makeRepo(dir)
  await turnOn(dir)
  // Like a repo cloned on another PC: the notes are committed, this PC's alias is not set.
  await git(dir, 'config', '--local', '--unset', 'alias.omni')
  assert.match(await check(dir, 'claude-code', 'FSopelsa'), /^Turned on OmniCodeSpace here .* Its notes were already in place\./)
  assert.equal((await readState(dir)).state, 'on')
})

test('the check says why the notes are uncommitted', async () => {
  const dir = join(work, 'auto-detached')
  await committedRepo(dir)
  await git(dir, 'checkout', '--detach')
  const line = await check(dir, 'claude-code', 'FSopelsa')
  assert.match(line, /^Turned on OmniCodeSpace here .* uncommitted, because HEAD is detached\./)
  assert.doesNotMatch(line, /\.\./)
})

test('the check says so when enable fails', async () => {
  const dir = join(work, 'auto-broken')
  await makeRepo(dir)
  mkdirSync(join(dir, '.claude'))
  writeFileSync(join(dir, '.claude', 'settings.local.json'), '{ not json')
  const line = await check(dir, 'claude-code', 'FSopelsa')
  assert.match(line, /^Couldn't turn on OmniCodeSpace here: .*isn't valid JSON.*outside this session\.$/)
  assert.doesNotMatch(line, /\.\./)
})

test('the check only notes a repo cloned from someone else', async () => {
  const dir = join(work, 'auto-theirs')
  await makeRepo(dir)
  await git(dir, 'remote', 'add', 'origin', 'git@github.com:Loamasa/x.git')
  const before = await git(dir, 'status', '--porcelain')
  assert.match(await check(dir, 'claude-code', 'FSopelsa'), /cloned from someone else/)
  assert.equal((await readState(dir)).state, 'off')
  assert.equal(await git(dir, 'status', '--porcelain'), before)
  // Without a valid login nothing is known to be the owner's.
  await git(dir, 'remote', 'set-url', 'origin', 'https://github.com/-bad/x.git')
  assert.match(await check(dir, 'claude-code', '-bad'), /cloned from someone else/)
})

test('the check only reminds in Codex', async () => {
  const dir = join(work, 'auto-codex')
  await makeRepo(dir)
  assert.match(await check(dir, 'codex', 'FSopelsa'), /Codex's sandbox can't/)
  assert.equal((await readState(dir)).state, 'off')
})

test('omni auto prints hook JSON and never blocks a session', async () => {
  const dir = join(work, 'cli-auto')
  await makeRepo(dir)
  const auto = (input: string) => spawnSync(process.execPath, [CLI, 'auto', '--agent', 'claude-code', '--owner', 'FSopelsa'], { input, encoding: 'utf8' })
  const turnedOn = auto(JSON.stringify({ cwd: dir }))
  assert.equal(turnedOn.status, 0)
  const out = JSON.parse(turnedOn.stdout)
  assert.match(out.systemMessage, /^Turned on/)
  assert.deepEqual(out.hookSpecificOutput, { hookEventName: 'SessionStart', additionalContext: out.systemMessage })
  // Now on, so there is nothing to say.
  assert.equal(auto(JSON.stringify({ cwd: dir })).stdout, '')
  assert.equal(auto('not json').status, 0)

  const other = join(work, 'cli-codex')
  await makeRepo(other)
  const codex = spawnSync(process.execPath, [CLI, 'auto', '--agent', 'codex', '--owner', 'FSopelsa'], { cwd: other, encoding: 'utf8' })
  assert.equal(codex.status, 0)
  assert.match(codex.stdout, /^This repo isn't in OmniCodeSpace yet/)
})

test('omni disable leaves the repo skipped, so the next session does not turn it back on', async () => {
  const dir = join(work, 'cli-disable')
  await makeRepo(dir)
  await turnOn(dir)
  const out = spawnSync(process.execPath, [CLI, 'disable', '--repo', dir], { encoding: 'utf8' })
  assert.equal(out.status, 0)
  assert.match(out.stdout, /won't turn it back on/)
  assert.equal((await readState(dir)).state, 'skipped')
  // The deleted notes are still uncommitted, and the check must neither touch them nor blame them on you.
  const before = await git(dir, 'status', '--porcelain')
  assert.match(before, /AGENTS\.md/)
  assert.equal(await check(dir, 'claude-code', 'FSopelsa'), '')
  assert.equal(await git(dir, 'status', '--porcelain'), before)
})

test('setup adds the hook and the Codex note once, keeping what was there', async () => {
  const home = join(work, 'home-keep')
  mkdirSync(join(home, '.claude'), { recursive: true })
  mkdirSync(join(home, '.codex'))
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ theme: 'dark', hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'mine' }] }] } }))
  writeFileSync(join(home, '.codex', 'AGENTS.md'), '# Mine\r\n')
  assert.equal(installedOwner(home), '')
  assert.equal((await install('FSopelsa', home)).changed.length, 2)
  assert.deepEqual((await install('FSopelsa', home)).changed, [])

  const config = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'))
  const commands: string[] = config.hooks.SessionStart.flatMap((group: any) => group.hooks.map((hook: any) => hook.command))
  assert.equal(config.theme, 'dark')
  assert.ok(commands.includes('mine'))
  assert.equal(commands.filter((command) => command.includes('auto --agent claude-code --owner FSopelsa')).length, 1)

  const codex = readFileSync(join(home, '.codex', 'AGENTS.md'), 'utf8')
  assert.ok(codex.startsWith('# Mine\r\n'))
  assert.ok(!/(?<!\r)\n/.test(codex), 'the Codex file keeps its CRLF line endings')
  assert.equal(codex.split('auto --agent codex --owner FSopelsa').length - 1, 1)
  assert.equal(installedOwner(home), 'FSopelsa')
})

test('setup with another login replaces the old one, and refuses a bad login', async () => {
  const home = join(work, 'home-swap')
  await install('FSopelsa', home)
  await install('Other', home)
  assert.equal(installedOwner(home), 'Other')
  for (const file of ['.claude/settings.json', '.codex/AGENTS.md']) assert.ok(!readFileSync(join(home, file), 'utf8').includes('FSopelsa'), file)
  await assert.rejects(install('bad login; rm', home), /GitHub login/)
  assert.equal(installedOwner(home), 'Other')
})

test('setup leaves a settings file that is not valid JSON alone', async () => {
  const home = join(work, 'home-broken')
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(join(home, '.claude', 'settings.json'), '{ "theme": ')
  await assert.rejects(install('FSopelsa', home), /isn't valid JSON, so it was left alone/)
  assert.equal(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'), '{ "theme": ')
})

const EVENTS = ['UserPromptSubmit', 'PermissionRequest', 'Notification', 'Stop', 'StopFailure']
test('hook setup, detection and removal use CLAUDE_CONFIG_DIR', async (t) => {
  const home = join(work, 'alternate-home')
  const config = join(work, 'alternate-claude')
  const settings = join(config, 'settings.json')
  const previous = process.env.CLAUDE_CONFIG_DIR
  t.after(() => {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = previous
  })
  process.env.CLAUDE_CONFIG_DIR = config
  assert.ok((await install('FSopelsa', home)).changed.includes(settings))
  assert.equal(installedOwner(home), 'FSopelsa')
  assert.deepEqual((await installEvents(home)).changed, [settings, '~/.codex/hooks.json'])
  assert.equal(eventsOn(home), true)
  assert.deepEqual((await removeEvents(home)).changed, [settings, '~/.codex/hooks.json'])
  assert.equal(eventsOn(home), false)
  assert.throws(() => readFileSync(join(home, '.claude', 'settings.json')), { code: 'ENOENT' })
})

const settingsIn = (home: string) => JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'))
const codexHooksIn = (home: string) => JSON.parse(readFileSync(join(home, '.codex', 'hooks.json'), 'utf8'))
const commandsOf = (groups: any[] = []): string[] => groups.flatMap((group) => group.hooks.map((hook: any) => hook.command))

test('events switch adds its hook entries once and keeps the rest', async () => {
  const home = join(work, 'home-events')
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ theme: 'dark', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }] } }))
  await install('FSopelsa', home)
  writeFileSync(join(home, '.codex', 'hooks.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine', timeout: 10 }] }] } }))
  assert.equal(eventsOn(home), false)
  assert.equal((await installEvents(home)).changed.length, 2)
  assert.deepEqual((await installEvents(home)).changed, [])

  const config = settingsIn(home)
  for (const event of EVENTS) {
    const ours = config.hooks[event].flatMap((group: any) => group.hooks).filter((hook: any) => hook.command === EVENT_COMMAND)
    assert.equal(ours.length, 1, event)
    assert.equal(ours[0].async, true, event)
  }
  assert.equal(config.hooks.Notification[0].matcher, 'permission_prompt|elicitation_dialog|elicitation_url_dialog')
  assert.ok(commandsOf(config.hooks.Stop).includes('mine'))
  assert.equal(config.theme, 'dark')
  assert.equal(installedOwner(home), 'FSopelsa')
  assert.equal(eventsOn(home), true)

  // Codex gets only the events it has, with the fields its own hooks use, after the hooks already there.
  const codex = codexHooksIn(home)
  assert.deepEqual(Object.keys(codex.hooks).sort(), ['PermissionRequest', 'Stop', 'UserPromptSubmit'])
  assert.deepEqual(commandsOf(codex.hooks.Stop), ['mine', EVENT_COMMAND])
  assert.deepEqual(codex.hooks.PermissionRequest, [{ hooks: [{ type: 'command', command: EVENT_COMMAND, timeout: 10 }] }])
})

test('events switch off removes only its entries', async () => {
  const home = join(work, 'home-events')
  assert.equal((await removeEvents(home)).changed.length, 2)
  assert.deepEqual((await removeEvents(home)).changed, [])
  assert.deepEqual(codexHooksIn(home), { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine', timeout: 10 }] }] } })
  const config = settingsIn(home)
  assert.deepEqual(commandsOf(config.hooks.Stop), ['mine'])
  for (const event of ['UserPromptSubmit', 'PermissionRequest', 'Notification', 'StopFailure']) assert.ok(!(event in config.hooks), event)
  assert.equal(installedOwner(home), 'FSopelsa')
  assert.equal(eventsOn(home), false)
})

test('events switch leaves a settings file that is not valid JSON alone', async () => {
  const home = join(work, 'home-events-broken')
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(join(home, '.claude', 'settings.json'), '{ "theme": ')
  await assert.rejects(installEvents(home), /isn't valid JSON, so it was left alone/)
  await assert.rejects(removeEvents(home), /isn't valid JSON, so it was left alone/)
  assert.equal(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'), '{ "theme": ')
  assert.equal(eventsOn(home), false)

  // A broken Codex file stops the switch before it writes Claude Code's settings either.
  writeFileSync(join(home, '.claude', 'settings.json'), '{}')
  mkdirSync(join(home, '.codex'), { recursive: true })
  writeFileSync(join(home, '.codex', 'hooks.json'), '{ "hooks": ')
  await assert.rejects(installEvents(home), /hooks\.json isn't valid JSON, so it was left alone/)
  assert.equal(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'), '{}')
})
