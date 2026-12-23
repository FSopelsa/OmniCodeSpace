import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { createAgent, deleteAgent, findAgent, installAgent, listAgents, markDefaults, saveAgent, setDefault } from '../server/agents.ts'
import { checksFor, standaloneTools, statsOf, winner, type AgentChat } from '../src/agents.ts'
import type { Agent } from '../server/agents.ts'
import type { Run } from '../server/runs.ts'

const work = mkdtempSync(join(tmpdir(), 'omni-agents-'))
const home = join(work, 'home')
const repo = join(work, 'shop')
const plugin = join(home, '.claude', 'plugins', 'cache', 'market', 'p', '1.0.0')
after(() => rmSync(work, { recursive: true, force: true }))

function put(file: string, content: string | object) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
}

put(join(home, '.claude', 'settings.json'), { enabledPlugins: { 'p@market': true, 'quiet@synced': false } })
// Synced from claude.ai: the manifest lists the current folders, and an older copy beside them is skipped.
const synced = join(home, '.claude', 'plugins', 'synced', 'bucket')
put(join(synced, 'manifest.json'), { plugins: [{ name: 'f1' }, { name: 'f2' }, { name: 'f3' }] })
put(join(synced, 'f1', '.claude-plugin', 'plugin.json'), { name: 'cloud' })
put(join(synced, 'f1', 'agents', 'planner.md'), '---\nname: planner\ndescription: Plans\n---\nPlan.\n')
put(join(synced, 'f1~g2', '.claude-plugin', 'plugin.json'), { name: 'cloud' })
put(join(synced, 'f1~g2', 'agents', 'old.md'), '---\nname: old\ndescription: Old\n---\nOld.\n')
put(join(synced, 'f2', '.claude-plugin', 'plugin.json'), { name: 'quiet' })
put(join(synced, 'f2', 'agents', 'hush.md'), '---\nname: hush\ndescription: Off in settings\n---\nHush.\n')
put(join(synced, 'f3', '.claude-plugin', 'plugin.json'), { name: 'p' })
put(join(synced, 'f3', 'agents', 'shadowed.md'), '---\nname: shadowed\ndescription: Loses to the installed p\n---\nNo.\n')
put(join(home, '.claude', 'plugins', 'installed_plugins.json'), { plugins: { 'p@market': [{ scope: 'user', installPath: plugin }] } })
put(join(plugin, 'agents', 'helper.md'), '---\nname: helper\ndescription: Helps\n---\nHelp.\n')
put(join(home, '.claude', 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: My reviewer\n---\nReview my way.\n')
put(join(home, '.claude', 'agents', 'broken.md'), 'No frontmatter, so no agent Omni can edit.\n')
put(join(repo, '.codex', 'agents', 'x.toml'), 'name = "x"\ndescription = "X"\ndeveloper_instructions = "Do x."\n')

const fields = { description: 'Teaches', model: 'haiku', effort: 'low', tools: [], instructions: 'Teach.' }

test('lists every scope, and the same name twice stays two rows', async () => {
  const all = await listAgents([repo], home)
  const builtIns = all.filter((a) => a.scope === 'built-in')
  for (const name of ['bug-fixer', 'docs-writer', 'explainer', 'implementer', 'planner', 'researcher', 'reviewer', 'test-writer']) {
    assert.ok(builtIns.some((agent) => agent.name === name), `Expected built-in agent ${name}`)
  }
  assert.ok(builtIns.every((a) => a.claude?.instructions && a.codex?.instructions))
  assert.equal(builtIns.find((a) => a.name === 'reviewer')?.tool, 'Codex')
  assert.equal(builtIns.find((a) => a.name === 'docs-writer')?.claude?.model, 'sonnet')

  assert.deepEqual(all.filter((a) => a.name === 'reviewer').map((a) => a.scope), ['built-in', 'user'])
  const x = all.find((a) => a.scope === 'project')
  assert.deepEqual([x?.name, x?.repo, x?.codex?.instructions, x?.claude], ['x', repo, 'Do x.', undefined])
  const helper = all.find((a) => a.scope === 'plugin')
  assert.deepEqual([helper?.name, helper?.plugin, helper?.claude?.description], ['helper', 'p', 'Helps'])
  assert.deepEqual(all.filter((a) => a.scope === 'plugin').map((a) => `${a.plugin}:${a.name}`).sort(), ['cloud:planner', 'p:helper'])
})

test('workflow workers stay listed, and only standalone versions can start directly', async () => {
  const skillHome = join(work, 'workflow-home')
  const description = 'Read-only worker for the qt-qml-review skill. Do not invoke directly for general tasks.'
  put(join(skillHome, '.claude', 'agents', 'qml.md'), `---\nname: qml\ndescription: ${description}\n---\nUse the supplied rules.\n`)
  put(join(skillHome, '.codex', 'agents', 'qml.toml'), 'name = "qml"\ndescription = "Standalone review"\ndeveloper_instructions = "Review the checkout."\n')
  const installPath = join(skillHome, 'one-shot')
  put(join(skillHome, '.claude', 'settings.json'), { enabledPlugins: { 'one-shot-prompting@market': true } })
  put(join(skillHome, '.claude', 'plugins', 'installed_plugins.json'), { plugins: { 'one-shot-prompting@market': [{ scope: 'user', installPath }] } })
  put(join(installPath, 'agents', 'critic.md'), '---\nname: critic\ndescription: Integration check\n---\nRead the earlier stages.\n')
  put(join(installPath, 'agents', 'phase-planner.md'), '---\nname: phase-planner\ndescription: Plan a phase\n---\nRead the roadmap.\n')

  const agents = await listAgents([], skillHome)
  const qml = agents.find((a) => a.scope === 'user' && a.name === 'qml')!
  assert.match(qml.claude?.launchHint ?? '', /qt-qml-review/)
  assert.equal(qml.claude?.instructions.trim(), 'Use the supplied rules.')
  assert.deepEqual(standaloneTools(qml), ['Codex'])
  await assert.rejects(setDefault({ scope: 'user', name: 'qml' }, true, '', skillHome), /qt-qml-review/)

  const critic = agents.find((a) => a.plugin === 'one-shot-prompting' && a.name === 'critic')!
  assert.match(critic.claude?.launchHint ?? '', /\/one-shot/)
  assert.deepEqual(standaloneTools(critic), [])
  assert.deepEqual(standaloneTools(agents.find((a) => a.plugin === 'one-shot-prompting' && a.name === 'phase-planner')!), ['Claude Code'])
})

test('set as default writes the agent setting where Claude Code reads it, and unset clears only its own value', async () => {
  const settings = join(home, '.claude', 'settings.json')
  const helper = { scope: 'plugin' as const, plugin: 'p', name: 'helper' }
  const local = join(repo, '.claude', 'settings.local.json')
  const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
  const placesOf = async (w: { scope: string; name: string }) => (await markDefaults(await listAgents([repo], home), [repo], home)).find((a) => a.scope === w.scope && a.name === w.name)?.defaultIn

  await setDefault(helper, true, '', home)
  assert.equal(read(settings).agent, 'p:helper')
  assert.equal(read(settings).enabledPlugins['p@market'], true)
  assert.deepEqual(await placesOf(helper), [''])

  // Clearing names the agent, so it never clears a different agent's default.
  await setDefault({ scope: 'user', name: 'reviewer' }, false, '', home)
  assert.equal(read(settings).agent, 'p:helper')
  await setDefault(helper, false, '', home)
  assert.equal('agent' in read(settings), false)

  // One project only: the project's own settings.local.json, and your user settings stay as they were.
  await setDefault({ scope: 'user', name: 'reviewer' }, true, repo, home)
  assert.equal(read(local).agent, 'reviewer')
  assert.equal('agent' in read(settings), false)
  assert.deepEqual(await placesOf({ scope: 'user', name: 'reviewer' }), [repo])
  await setDefault({ scope: 'user', name: 'reviewer' }, false, repo, home)
  assert.equal('agent' in read(local), false)

  // A project agent is the default only in its own project, and there it hides a user agent of the same name.
  await saveAgent({ scope: 'project', repo, name: 'reviewer' }, 'Claude Code', fields, { create: true }, home)
  await setDefault({ scope: 'project', repo, name: 'reviewer' }, true, '', home)
  assert.equal(read(local).agent, 'reviewer')
  assert.deepEqual(await placesOf({ scope: 'project', name: 'reviewer' }), [repo])
  assert.deepEqual(await placesOf({ scope: 'user', name: 'reviewer' }), [])
  await assert.rejects(setDefault({ scope: 'project', repo, name: 'reviewer' }, true, join(work, 'elsewhere'), home), /its own project/)
  await assert.rejects(setDefault({ scope: 'project', repo, name: 'x' }, true, '', home), /Only Claude Code/)
  await assert.rejects(setDefault({ scope: 'built-in', name: 'reviewer' }, true, '', home), /Install this agent first/)
  rmSync(join(repo, '.claude', 'agents', 'reviewer.md'))
  rmSync(local)
})

test('an unreadable file lists read-only with its path', async () => {
  // A bad escape in a quoted value is unreadable too, and must not take the rest of the list with it.
  const badEscape = join(home, '.codex', 'agents', 'bad.toml')
  put(badEscape, 'name = "bad"\ndescription = "\\q"\ndeveloper_instructions = "Hi"\n')
  const all = await listAgents([], home)
  assert.equal(all.find((a) => a.codex?.file === badEscape)?.codex?.readable, false)
  rmSync(badEscape)
  const broken = (await listAgents([], home)).find((a) => a.name === 'broken')
  assert.equal(broken?.claude?.readable, false)
  assert.equal(broken?.claude?.file, join(home, '.claude', 'agents', 'broken.md'))
  assert.deepEqual(checksFor(broken!, [], []), [`Omni can’t read the Claude Code file. Open ${broken!.claude!.file} and check its format and permissions.`])
  await assert.rejects(saveAgent({ scope: 'user', name: 'broken' }, 'Claude Code', fields, { stamp: broken!.claude!.stamp }, home), /couldn't be read/)
})

test('save writes only to the scope folder the server works out', async () => {
  const saved = await saveAgent({ scope: 'user', name: 'tutor' }, 'Claude Code', fields, { create: true }, home)
  assert.equal(saved.claude?.file, join(home, '.claude', 'agents', 'tutor.md'))
  assert.deepEqual([saved.claude?.description, saved.claude?.model, saved.claude?.effort, saved.claude?.instructions], ['Teaches', 'haiku', 'low', 'Teach.'])
  const project = await saveAgent({ scope: 'project', repo, name: 'tutor' }, 'Codex', fields, { create: true }, home)
  assert.equal(project.codex?.file, join(repo, '.codex', 'agents', 'tutor.toml'))
  for (const name of ['../x', 'a:b', '-a', 'A']) {
    await assert.rejects(saveAgent({ scope: 'user', name }, 'Claude Code', fields, { create: true }, home), /That isn't an agent name/, name)
  }
  await assert.rejects(saveAgent({ scope: 'built-in', name: 'reviewer' }, 'Claude Code', fields, { create: true }, home), /Install/)
  await deleteAgent({ scope: 'user', name: 'tutor' }, 'Claude Code', saved.claude!.stamp, home)
  assert.ok(!existsSync(join(home, '.claude', 'agents', 'tutor.md')))
})

test('create refuses an existing file, and a save refuses a missing one', async () => {
  await assert.rejects(saveAgent({ scope: 'user', name: 'reviewer' }, 'Claude Code', fields, { create: true }, home), /already/)
  await assert.rejects(saveAgent({ scope: 'user', name: 'nobody' }, 'Claude Code', fields, { stamp: '1:1' }, home), /No agent with that name there/)
  await assert.rejects(saveAgent({ scope: 'user', name: 'reviewer' }, 'Codex', fields, { stamp: '1:1' }, home), /no Codex file/)
})

test('a save or delete refuses when the file changed since it was listed', async () => {
  const where = { scope: 'user', name: 'reviewer' } as const
  const file = join(home, '.claude', 'agents', 'reviewer.md')
  const listed = await findAgent(where, home)
  writeFileSync(file, readFileSync(file, 'utf8').replace('My reviewer', 'Edited in IntelliJ meanwhile'))
  await assert.rejects(saveAgent(where, 'Claude Code', { ...fields, description: 'Mine' }, { stamp: listed.claude!.stamp }, home), /changed on disk/)
  await assert.rejects(deleteAgent(where, 'Claude Code', listed.claude!.stamp, home), /changed on disk/)
  assert.match(readFileSync(file, 'utf8'), /Edited in IntelliJ meanwhile/)

  const fresh = await findAgent(where, home)
  const saved = await saveAgent(where, 'Claude Code', { ...fields, description: 'Mine' }, { stamp: fresh.claude!.stamp }, home)
  assert.equal(saved.claude?.description, 'Mine')
})

test('saving refuses quoted TOML keys and leaves the agent file intact', async () => {
  const where = { scope: 'user', name: 'quoted-model' } as const
  const file = join(home, '.codex', 'agents', 'quoted-model.toml')
  for (const key of ['"model"', "'model'", String.raw`"\u006Dodel"`]) {
    const original = 'name = "quoted-model"\ndescription = "Teaches"\ndeveloper_instructions = "Teach."\n' + key + ' = "gpt-old"\n'
    put(file, original)
    const listed = await findAgent(where, home)
    assert.match(checksFor(listed, [], [])[0], /quoted top-level keys/)
    await assert.rejects(saveAgent(where, 'Codex', { ...fields, model: 'gpt-new' }, { stamp: listed.codex!.stamp }, home), /can't safely edit/)
    assert.equal(readFileSync(file, 'utf8'), original)
  }
})

test('required fields are enforced', async () => {
  await assert.rejects(saveAgent({ scope: 'user', name: 'quiet' }, 'Codex', { ...fields, instructions: ' ' }, { create: true }, home), /instructions/)
  await assert.rejects(saveAgent({ scope: 'user', name: 'quiet' }, 'Claude Code', { ...fields, description: ' ' }, { create: true }, home), /description/)
  assert.ok(!existsSync(join(home, '.claude', 'agents', 'quiet.md')))
})

test('creating both versions writes neither when one is refused, so a corrected retry works', async () => {
  const where = { scope: 'user', name: 'pair' } as const
  const both = (codex: typeof fields) => createAgent(where, [{ tool: 'Claude Code', fields }, { tool: 'Codex', fields: codex }], home)
  await assert.rejects(both({ ...fields, instructions: '' }), /instructions/)
  assert.ok(!existsSync(join(home, '.claude', 'agents', 'pair.md')), 'the valid Claude Code version was not written either')
  const made = await both(fields)
  assert.deepEqual([made.claude?.instructions, made.codex?.instructions], ['Teach.', 'Teach.'])
  await assert.rejects(createAgent({ scope: 'user', name: 'twice' }, [{ tool: 'Codex', fields }, { tool: 'Codex', fields }], home), /once/)
})

test('install writes both tools and refuses a taken name', async () => {
  const other = join(work, 'other-home')
  const installed = await installAgent('reviewer', { scope: 'user' }, ['Claude Code', 'Codex'], other)
  assert.equal(installed.scope, 'user')
  const md = readFileSync(join(other, '.claude', 'agents', 'reviewer.md'), 'utf8')
  assert.match(md, /^---\nname: reviewer\ndescription: /)
  assert.doesNotMatch(md, /^(tool|claude-|codex-)/m)
  assert.match(readFileSync(join(other, '.codex', 'agents', 'reviewer.toml'), 'utf8'), /developer_instructions = '''/)
  await assert.rejects(installAgent('reviewer', { scope: 'user' }, ['Codex'], other), /already/)
  await assert.rejects(installAgent('nobody', { scope: 'user' }, ['Codex'], other), /No agent with that name there/)
})

test('user Claude agents, plugins and defaults use CLAUDE_CONFIG_DIR', async (t) => {
  const config = join(work, 'alternate-claude')
  const settings = join(config, 'settings.json')
  const originalSettings = readFileSync(join(home, '.claude', 'settings.json'), 'utf8')
  const previous = process.env.CLAUDE_CONFIG_DIR
  t.after(() => {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = previous
  })
  process.env.CLAUDE_CONFIG_DIR = config
  put(settings, { enabledPlugins: { 'p@market': true } })
  put(join(config, 'plugins', 'installed_plugins.json'), { plugins: { 'p@market': [{ scope: 'user', installPath: plugin }] } })
  const where = { scope: 'user', name: 'alternate' } as const
  const made = await createAgent(where, [{ tool: 'Claude Code', fields }], home)
  assert.equal(made.claude?.file, join(config, 'agents', 'alternate.md'))
  await setDefault(where, true, '', home)
  const all = await markDefaults(await listAgents([repo], home), [repo], home)
  assert.deepEqual(all.find((agent) => agent.name === 'alternate')?.defaultIn, [''])
  assert.ok(all.some((agent) => agent.scope === 'plugin' && agent.name === 'helper'))
  assert.equal(JSON.parse(readFileSync(settings, 'utf8')).agent, 'alternate')
  assert.equal(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'), originalSettings)
})

test('a plugin agent can be saved', async () => {
  const where = { scope: 'plugin', plugin: 'p', name: 'helper' } as const
  const helper = await findAgent(where, home)
  await saveAgent(where, 'Claude Code', { description: 'Helps more', model: '', effort: '', tools: [], instructions: 'Help.' }, { stamp: helper.claude!.stamp }, home)
  assert.equal(readFileSync(join(plugin, 'agents', 'helper.md'), 'utf8'), '---\nname: helper\ndescription: Helps more\n---\nHelp.\n')
})

test('a bad effort or model is refused', async () => {
  await assert.rejects(saveAgent({ scope: 'user', name: 'odd' }, 'Claude Code', { ...fields, effort: 'ultra' }, { create: true }, home), /Effort/)
  await assert.rejects(saveAgent({ scope: 'user', name: 'odd' }, 'Claude Code', { ...fields, model: '--x' }, { create: true }, home), /model name/)
})

test('checks distinguish shared chat names, saved models and descriptions by tool', async () => {
  const root = join(work, 'checks')
  const file = join(root, '.claude', 'agents', 'helper.md')
  put(file, '---\nname: helper\nmodel: haiku\ndescription: Helps\n---\nExample:\nmodel: another\n')
  put(join(root, '.codex', 'agents', 'helper.toml'), 'name = "helper"\nmodel = "new"\ndeveloper_instructions = "Help"\n')
  put(join(repo, '.claude', 'agents', 'helper.md'), '---\nname: helper\ndescription: Helps locally\n---\nHelp.\n')
  const agents = await listAgents([repo], root)
  const mine = agents.find((a) => a.scope === 'user')!
  const project = agents.find((a) => a.scope === 'project' && a.name === 'helper')!
  const seen = { 'Claude Code': ['claude-haiku-4-5', 'new'], Codex: [] }
  const messages = checksFor(mine, agents, [], seen)
  assert.equal(messages.length, 3)
  assert.ok(messages[0].includes(repo))
  assert.match(messages[0], /project agent takes priority.*Claude Code/)
  assert.match(messages[1], /Codex description/)
  assert.match(messages[2], /Codex.*“new”/)
  assert.match(checksFor(project, agents, [])[0], /priority over your user agent/)
  const corrected = { ...mine, codex: { ...mine.codex!, description: 'Helps' } }
  assert.deepEqual(checksFor(corrected, [corrected], []), [], 'model history still loading')
  assert.deepEqual(checksFor(corrected, [corrected], [], { ...seen, Codex: ['new'] }), [])
  put(file, '---\nname: helper\nmodel: a\nmodel: b\n---\nHelp.\n')
  assert.match(checksFor(await findAgent(mine, root), [], [])[0], /duplicate frontmatter keys/)
})

test('checks flag at least three failures in the latest five app runs', () => {
  const agent: Agent = { scope: 'user', name: 'reviewer' }
  const failed = { status: 'failed' } as const
  const finished = { status: 'finished' } as const
  const runs = [failed, finished, failed, finished, failed]
  assert.match(checksFor(agent, [], runs)[0], /3 of the last 5 runs failed/)
  assert.deepEqual(checksFor(agent, [], [finished, ...runs]), [])
})

test('stats match runs by key and chats by the agent that wins in their folder', () => {
  const mine = { scope: 'user', name: 'rev' } as Agent
  const local = { scope: 'project', repo: '/w/shop', name: 'rev' } as Agent
  const agents = [mine, local]
  assert.equal(winner(agents, 'rev', '/w/shop'), local)
  assert.equal(winner(agents, 'rev', '/w/other'), mine)
  const codexOnly = { scope: 'project', repo: '/w/shop', name: 'rev', codex: {} } as Agent
  const claudeMine = { scope: 'user', name: 'rev', claude: {} } as Agent
  assert.equal(winner([codexOnly, claudeMine], 'rev', '/w/shop', 'Claude Code'), claudeMine, 'a Claude chat skips a Codex-only agent')

  const hour = (h: number) => new Date(Date.UTC(2026, 0, 1, h)).toISOString()
  const run = (id: string, agent: string, repo: string, status: Run['status'], from: number, to: number, input = 0) =>
    ({ id, agent, repo, project: repo, status, started: hour(from), ended: status === 'running' ? '' : hour(to), used: { model: 'm', effort: '', tokens: { input, cached: 0, output: 1 }, from: 'log' } }) as unknown as Run
  const runs = [
    run('a', 'user/rev', '/w/other', 'finished', 1, 2, 9),
    run('b', 'user/rev', '/w/other', 'failed', 3, 7),
    run('c', 'project/rev', '/w/shop', 'finished', 1, 2),
    run('d', 'user/rev', '/w/other', 'running', 8, 0),
    { ...run('trial', 'project/rev', '/w/shop', 'running', 9, 0, 100), trial: true as const },
    { ...run('sample', 'user/rev', '/w/other', 'finished', 9, 10, 100), trial: true as const },
  ]
  const chat = (log: string, repo: string, extra = {}) =>
    ({ log, repo, project: repo, agent: 'rev', last: hour(5), tokens: { input: 10, cached: 0, output: 0 }, spans: [], turnOver: true, ...extra }) as unknown as AgentChat
  const sessions = [chat('x', '/w/other'), chat('y', '/w/shop')]
  const ratings = { a: { stars: 4 }, b: { stars: 2 }, c: { stars: 5 } } as never

  const s = statsOf(mine, agents, runs, ratings, sessions)
  assert.deepEqual(s.runs.map((r) => r.id), ['a', 'b', 'd'])
  assert.deepEqual(s.chats.map((c) => c.log), ['x'], 'the shop chat goes to the project agent')
  assert.deepEqual(s.ended, { finished: 1, failed: 1, stopped: 0 })
  assert.equal(s.median, 2.5 * 3_600_000)
  assert.deepEqual(s.stars, { average: 3, count: 2 })
  assert.equal(s.tokens, 10 + 1 + 1 + 10)
  assert.equal(s.lamp, 'run', 'its running app run lights it')
  assert.equal(statsOf(local, agents, runs, ratings, sessions).lamp, 'off', "a same-named agent's run doesn't")
  assert.deepEqual(s.history.map((a) => (a.kind === 'run' ? a.run.id : a.chat.log)), ['d', 'b', 'x', 'a'])
})
