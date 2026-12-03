import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { defaults, frontmatter, keyPath, setup, toml } from '../server/setup.ts'

const work = mkdtempSync(join(tmpdir(), 'omni-setup-'))
const home = join(work, 'home')
const repo = join(work, 'Shop')
const plugin = join(home, '.claude', 'plugins', 'cache', 'market', 'helper', '1.0.0')
after(() => rmSync(work, { recursive: true, force: true }))

function put(file: string, content: string | object) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
}

put(join(repo, '.claude', 'agents', 'builder.md'), '---\nname: builder\ndescription: >\n  Makes small changes\n  and commits them.\ntools:\n  - Read\n  - Bash(git *)\nmodel: sonnet\n---\n\nYou are Builder.\n')
put(join(repo, '.claude', 'settings.local.json'), { permissions: { deny: ['Bash(git push *)'] } })
put(join(home, '.claude', 'settings.json'), { enabledPlugins: { 'helper@market': true, 'off@market': false }, permissions: { allow: ['Read'], defaultMode: 'acceptEdits' }, env: { API_KEY: 'secret-env' } })
put(join(home, '.claude', 'plugins', 'installed_plugins.json'), {
  plugins: { 'helper@market': [{ scope: 'user', installPath: plugin }], 'off@market': [{ scope: 'user', installPath: join(work, 'off') }] },
})
put(join(plugin, 'agents', 'reviewer.md'), '---\ndescription: "Reviews diffs"\ntools: Read, Grep\n---\nReview carefully.')
put(join(plugin, 'skills', 'tidy', 'SKILL.md'), '---\nname: tidy\n---\n')
put(join(plugin, 'skills', 'tidy', 'examples', 'nested', 'SKILL.md'), 'an example, not a skill')
put(join(home, '.claude', 'skills', 'synced', 'bucket-1', 'notes', 'SKILL.md'), '---\nname: notes\n---\n')
put(join(plugin, '.mcp.json'), { mcpServers: { tracker: { command: 'tracker', env: { TOKEN: 'secret-token' } } } })
put(join(work, 'off', 'agents', 'ghost.md'), '---\nname: ghost\n---\n')
put(join(home, '.claude.json'), { projects: { [repo.replaceAll('\\', '/')]: { allowedTools: ['Bash(npm test)'], mcpServers: { db: { env: { PASSWORD: 'hunter2' } } } } } })

put(
  join(home, '.codex', 'config.toml'),
  [
    'approval_policy = "on-request"',
    "sandbox_mode = 'workspace-write' # comment",
    '[sandbox_workspace_write]',
    'network_access = false',
    `[projects.'${repo.toLowerCase()}']`,
    'trust_level = "trusted"',
    '[mcp_servers.search]',
    'command = "search"',
    '[mcp_servers.search.env]',
    'KEY = "secret-key"',
    '[plugins."docs@openai"]',
    'enabled = true',
    '[plugins."old@openai"]',
    'enabled = false',
  ].join('\n'),
)
put(join(home, '.codex', 'agents', 'reviewer.toml'), 'name = "reviewer"\ndescription = "Reads and reviews"\nsandbox_mode = "read-only"\ndeveloper_instructions = """\nReview the diff.\nNever edit files.\n"""\n')
put(join(home, '.agents', 'skills', 'caveman', 'SKILL.md'), '---\nname: caveman\n---\n')
put(join(home, '.codex', 'skills', 'caveman', 'SKILL.md'), '---\nname: caveman\n---\n')
put(join(repo, '.agents', 'skills', 'caveman', 'SKILL.md'), '---\nname: caveman\n---\n')
put(join(home, '.codex', 'skills', '.system', 'built-in', 'SKILL.md'), 'hidden')

test('frontmatter reads lists and folded text', () => {
  const { fields, body } = frontmatter('---\ntools: [Read, "Grep"]\ndescription: |\n  one\n  two\n---\nBody')
  assert.equal(fields.tools, '[Read, "Grep"]')
  assert.equal(fields.description, 'one two')
  assert.equal(body, 'Body')
  assert.deepEqual(frontmatter('no frontmatter').fields, {})
})

test('toml reads quoted table names, comments and triple-quoted text', () => {
  assert.deepEqual(keyPath(`projects.'C:\\work'`), ['projects', 'C:\\work'])
  assert.deepEqual(keyPath('projects."C:\\\\work".x'), ['projects', 'C:\\work', 'x'])
  const t = toml('a = "x # not a comment"\nb = 3 # comment\nc = \'\'\'\nline\n\'\'\'\n[[skills.config]]\npath = "ignored"')
  assert.deepEqual(t.get(''), { a: 'x # not a comment', b: '3', c: 'line' })
})

test('finds agent definitions in the project, the user folder and enabled plugins', async () => {
  const { agents } = await setup(repo, home)
  const byName = Object.fromEntries(agents.map((a) => [`${a.tool}:${a.name}`, a]))
  assert.deepEqual(Object.keys(byName).sort(), ['Claude Code:builder', 'Claude Code:helper:reviewer', 'Codex:reviewer'])

  const builder = byName['Claude Code:builder']
  assert.equal(builder.from, 'project')
  assert.equal(builder.description, 'Makes small changes and commits them.')
  assert.deepEqual(builder.tools, ['Read', 'Bash(git *)'])
  assert.equal(builder.instructions, 'You are Builder.')
  assert.equal(byName['Claude Code:helper:reviewer'].from, 'plugin helper')

  const codex = byName['Codex:reviewer']
  assert.equal(codex.sandbox, 'read-only')
  assert.equal(codex.instructions, 'Review the diff.\nNever edit files.')
})

test('reports what each tool can touch, by name only', async () => {
  const s = await setup(repo, home)
  assert.deepEqual(
    s.claude.rules.map((r) => [r.from, r.mode, r.allow, r.deny]),
    [
      ['user settings', 'acceptEdits', ['Read'], []],
      ['local settings', '', [], ['Bash(git push *)']],
      ['approved in earlier sessions', '', ['Bash(npm test)'], []],
    ],
  )
  assert.deepEqual(s.claude.mcp, [{ name: 'db', from: 'local' }, { name: 'tracker', from: 'plugin helper' }])
  assert.deepEqual(s.claude.skills, [{ name: 'notes', from: 'synced from claude.ai' }, { name: 'helper:tidy', from: 'plugin helper' }])
  assert.deepEqual(s.claude.plugins, ['helper@market'])

  assert.equal(s.codex.sandbox, 'workspace-write')
  assert.equal(s.codex.approval, 'on-request')
  assert.equal(s.codex.network, 'false')
  // Codex keeps project paths lowercased, so the match ignores case and slash direction.
  assert.equal(s.codex.trust, 'trusted')
  assert.deepEqual(s.codex.mcp, [{ name: 'search', from: 'user config' }])
  assert.deepEqual(s.codex.plugins, ['docs@openai'])
  assert.deepEqual(s.codex.skills, [{ name: 'caveman', from: 'project' }, { name: 'caveman', from: 'user' }])

  assert.doesNotMatch(JSON.stringify(s), /secret|hunter2/)
})

test('a missing home or repo just means nothing set up', async () => {
  const s = await setup(join(work, 'nowhere'), join(work, 'nobody'))
  assert.deepEqual(s.agents, [])
  assert.deepEqual(s.claude, { rules: [], mcp: [], skills: [], plugins: [] })
  assert.equal(s.codex.trust, '')
})

test('managed settings are read, and an untrusted project config is left out', async () => {
  const home2 = join(work, 'home2')
  const repo2 = join(work, 'Managed')
  const managed = join(work, 'managed-settings.json')
  put(managed, { permissions: { deny: ['Bash(curl:*)'] } })
  put(join(repo2, '.codex', 'config.toml'), 'sandbox_mode = "danger-full-access"\n')
  put(join(home2, '.codex', 'config.toml'), 'sandbox_mode = "read-only"\n')
  const s = await setup(repo2, home2, managed)
  assert.deepEqual(s.claude.rules.at(-1), { from: 'managed settings', mode: '', allow: [], ask: [], deny: ['Bash(curl:*)'], dirs: [] })
  assert.equal(s.codex.sandbox, 'read-only')
  assert.equal(s.codex.project, 'ignored')

  put(join(home2, '.codex', 'config.toml'), `sandbox_mode = "read-only"\n[projects.'${repo2}']\ntrust_level = "trusted"\n`)
  const trusted = await setup(repo2, home2, managed)
  assert.equal(trusted.codex.sandbox, 'danger-full-access')
  assert.equal(trusted.codex.project, 'applied')
  assert.equal((await setup(repo, home, managed)).codex.project, '')
})

test('bad Codex TOML leaves the other setup information available', async () => {
  const home = join(work, 'bad-toml-home')
  const repo = join(work, 'bad-toml-repo')
  const userConfig = join(home, '.codex', 'config.toml')
  const broken = 'model = "bad\\q"'
  put(userConfig, broken)
  put(join(home, '.claude', 'settings.json'), { permissions: { deny: ['Bash'] } })
  put(join(home, '.codex', 'agents', 'bad.toml'), broken)
  put(join(home, '.codex', 'agents', 'good.toml'), 'name = "good"')
  const userBad = await setup(repo, home)
  assert.equal(userBad.codex.userConfigUnreadable, true)
  assert.deepEqual(userBad.claude.rules[0].deny, ['Bash'])
  assert.deepEqual(userBad.agents.map((agent) => agent.name), ['good'])
  assert.equal((await defaults(home)).Codex.model, '')

  put(userConfig, `[projects.${JSON.stringify(repo)}]\ntrust_level = "trusted"\n[mcp_servers.good]\ncommand = "node"`)
  put(join(repo, '.codex', 'config.toml'), '[mcp_servers."bad\\q"]\ncommand = "node"')
  const projectBad = await setup(repo, home)
  assert.equal(projectBad.codex.userConfigUnreadable, false)
  assert.equal(projectBad.codex.project, 'unreadable')
  assert.deepEqual(projectBad.codex.mcp, [{ name: 'good', from: 'user config' }])
})

test('CLAUDE_CONFIG_DIR replaces ~/.claude and ~/.claude.json', async () => {
  const config = join(work, 'config')
  cpSync(join(home, '.claude'), config, { recursive: true })
  cpSync(join(home, '.claude.json'), join(config, '.claude.json'))
  const expected = await setup(repo, home)
  put(join(config, 'agents', 'mine.md'), '---\nname: mine\n---\n')
  process.env.CLAUDE_CONFIG_DIR = config
  try {
    const moved = await setup(repo, join(work, 'nobody'))
    assert.deepEqual(moved.claude, expected.claude)
    assert.deepEqual(moved.agents.filter((a) => a.tool === 'Claude Code').map((a) => a.name), ['builder', 'mine', 'helper:reviewer'])
    put(join(config, 'settings.json'), { model: 'opus' })
    assert.equal((await defaults(join(work, 'nobody')))['Claude Code'].model, 'opus')
  } finally {
    delete process.env.CLAUDE_CONFIG_DIR
  }
})

test('defaults name the model and effort, matching an alias to its full model id', async () => {
  const home3 = join(work, 'home3')
  put(join(home3, '.claude', 'settings.json'), { model: 'opus', modelSettings: { 'claude-sonnet-5-5': { effortLevel: 'xhigh' }, 'claude-opus-5-5': { effortLevel: 'high' } } })
  put(join(home3, '.codex', 'config.toml'), 'model = "gpt-6.2-sol"\nmodel_reasoning_effort = "medium"\n[profiles.fast]\nmodel = "other"\n')
  assert.deepEqual(await defaults(home3), { 'Claude Code': { model: 'opus', effort: 'high' }, Codex: { model: 'gpt-6.2-sol', effort: 'medium' } })
  assert.deepEqual(await defaults(join(work, 'nobody')), { 'Claude Code': { model: '', effort: '' }, Codex: { model: '', effort: '' } })
})
