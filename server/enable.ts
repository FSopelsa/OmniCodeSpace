import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { deviceName, turnOffDevice } from './devices.ts'
import { git } from './git.ts'

export const CLI = join(import.meta.dirname, 'cli.ts').replaceAll('\\', '/')
const CLAUDE_FILE = '.claude/settings.local.json'
const CREATED = 'omni.createdclaudemd'
// The trailer on the notes commit Turn on and Turn off make.
export const NOTES_AGENT = 'Agent: OmniCodeSpace'
const CLAUDE_COMMAND = 'git omni hook --agent claude-code'
const CODEX_COMMAND = 'git omni arrive --agent codex'
const TRAILERS = `When you commit, end the message with these two trailer lines, together in its last paragraph, so the next agent knows who changed what and why:

    Agent: <your tool, and your role if you have one>
    Why: <the reason for the change, in one line>
`
const AGENTS_NOTE = `## For agents working here

Codex: at the start of a session, run \`${CODEX_COMMAND}\` once. It prints what changed in this repo since you last looked, or nothing if nothing did. If the command fails, carry on.

${TRAILERS}`
const CLAUDE_NOTE = `## Commit trailers\n\n${TRAILERS}`
const TODO_MARK = 'one task per line as `- [ ]'
const TODO_NOTE = `## To-do list

This project's shared to-do list is \`TODO.md\`, ${TODO_MARK} task\`. When you finish a task on it, tick it as \`- [x]\`. Add work you find but won't do now. Commit the list with the change it belongs to.
`
const ORDERS_NOTE = `## Sending work to the owner's PC

To hand a task to an agent on the owner's PC, push a branch named \`omni/orders/<short-id>\` to origin. If your git access only lets you push \`claude/*\` branches, push one of those instead. The branch's newest commit adds \`order.md\`, saying what to do and how, and ends its message with:

    Omni-To: Claude Code
    Omni-Status: open

Use \`Omni-To: Codex\` for Codex. To ask a read-only question about another of the owner's projects, also add \`Omni-Ask: <that project's folder name>\`. Commit any code the order needs on the same branch. The owner approves the order on their PC. The result comes back on the same branch as \`report.md\`, in a commit with \`Omni-Status: done\`.
`

function addClaudeHook(file: string) {
  let config: any = {}
  if (existsSync(file)) {
    try {
      config = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      throw new Error(`${file} isn't valid JSON, so it was left alone. Fix it and run this again.`)
    }
  }
  const groups = ((config.hooks ??= {}).SessionStart ??= [])
  if (groups.some((group: any) => group.hooks?.some((hook: any) => hook.command === CLAUDE_COMMAND))) return false
  groups.push({ hooks: [{ type: 'command', command: CLAUDE_COMMAND, timeout: 30 }] })
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
  return true
}

// Checked by one line, since a checkout can turn the note's line endings into CRLF.
function addNote(file: string, note: string, marker: string) {
  const current = existsSync(file) ? readFileSync(file, 'utf8') : ''
  if (current.includes(marker)) return false
  writeFileSync(file, current ? `${current.trimEnd()}\n\n${note}` : note)
  return true
}

// Turns on catch-up for one repo. The path to this tool is machine-specific, so only the repo's untracked git config holds it.
export async function enable(folder: string, opts: { orders?: boolean } = {}) {
  const repo = await git(folder, 'rev-parse', '--show-toplevel')
  const changed: string[] = []
  if (addClaudeHook(join(repo, CLAUDE_FILE))) changed.push(CLAUDE_FILE)

  await git(repo, 'config', '--local', 'alias.omni', `!node "${CLI}"`)

  // A settings.local file is personal, so git shouldn't offer to commit it.
  const exclude = resolve(repo, await git(repo, 'rev-parse', '--git-path', 'info/exclude'))
  if (!(existsSync(exclude) && readFileSync(exclude, 'utf8').split(/\r?\n/).includes(CLAUDE_FILE))) {
    mkdirSync(dirname(exclude), { recursive: true })
    appendFileSync(exclude, `${CLAUDE_FILE}\n`)
  }

  if (addNote(join(repo, 'AGENTS.md'), AGENTS_NOTE, CODEX_COMMAND)) changed.push('AGENTS.md')
  // Claude Code's own AGENTS.md fallback didn't load reliably in testing, while an import from CLAUDE.md did.
  const claudeMd = join(repo, 'CLAUDE.md')
  // One that imports AGENTS.md already has the rules, as it does from an earlier run.
  if (existsSync(claudeMd)) {
    if (!readFileSync(claudeMd, 'utf8').includes('@AGENTS.md') && addNote(claudeMd, CLAUDE_NOTE, 'Agent: <your tool')) changed.push('CLAUDE.md')
  } else {
    addNote(claudeMd, '@AGENTS.md\n', '@AGENTS.md')
    changed.push('CLAUDE.md')
    // So disable deletes only a CLAUDE.md this made, never one you wrote that holds just the import.
    await git(repo, 'config', '--local', CREATED, 'true')
  }
  // Its own marker, so repos enabled before the to-do list existed get it on the next run.
  if (addNote(join(repo, 'AGENTS.md'), TODO_NOTE, TODO_MARK) && !changed.includes('AGENTS.md')) changed.push('AGENTS.md')
  if (!readFileSync(claudeMd, 'utf8').includes('@AGENTS.md') && addNote(claudeMd, TODO_NOTE, TODO_MARK) && !changed.includes('CLAUDE.md')) changed.push('CLAUDE.md')

  if (opts.orders) {
    // Untracked, like the alias: only this PC fetches orders.
    await git(repo, 'config', '--local', 'omni.orders', 'true')
    if (addNote(join(repo, 'AGENTS.md'), ORDERS_NOTE, 'omni/orders/') && !changed.includes('AGENTS.md')) changed.push('AGENTS.md')
    // Cloud Claude sessions send most orders, and they read CLAUDE.md, which may not import AGENTS.md.
    const imports = readFileSync(claudeMd, 'utf8').includes('@AGENTS.md')
    if (!imports && addNote(claudeMd, ORDERS_NOTE, 'omni/orders/') && !changed.includes('CLAUDE.md')) changed.push('CLAUDE.md')
    changed.push('git config omni.orders')
  }
  return { repo, changed }
}

const NOTES = [AGENTS_NOTE, CLAUDE_NOTE, TODO_NOTE, ORDERS_NOTE]
// Line endings and trailing spaces change with a checkout, so they don't count as an edit.
const tidy = (text: string) => text.replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim()

// Removes the sections enable wrote, where they still read as written. An edited one stays and is named in kept.
function removeNotes(repo: string, name: string, kept: string[], created: boolean) {
  const file = join(repo, name)
  if (!existsSync(file)) return false
  const original = readFileSync(file, 'utf8')
  const parts = original.replace(/\r\n/g, '\n').split(/^(?=## )/m)
  const left = parts.filter((part) => {
    const heading = part.split('\n')[0].trimEnd()
    const note = NOTES.find((n) => n.startsWith(`${heading}\n`))
    if (!note) return true
    if (tidy(part) === tidy(note)) return false
    kept.push(`${name}: ${heading}`)
    return true
  })
  const text = left.join('').trimEnd()
  // enable creates a CLAUDE.md holding just the import, and an AGENTS.md holding just its notes.
  if (!text || (name === 'CLAUDE.md' && created && text === '@AGENTS.md')) rmSync(file)
  else if (left.length < parts.length) writeFileSync(file, `${text}\n`.replace(/\n/g, original.includes('\r\n') ? '\r\n' : '\n'))
  else return false
  return true
}

// Undoes enable in one repo: the hook, the notes, the git config, the device and every ref under refs/omni. Text you edited stays.
export async function disable(folder: string) {
  const repo = await git(folder, 'rev-parse', '--show-toplevel')
  const changed: string[] = []
  const kept: string[] = []

  const settings = join(repo, CLAUDE_FILE)
  if (existsSync(settings)) {
    let config: any
    try {
      config = JSON.parse(readFileSync(settings, 'utf8'))
    } catch {
      throw new Error(`${settings} isn't valid JSON, so it was left alone. Fix it and run this again.`)
    }
    const groups: any[] = config.hooks?.SessionStart ?? []
    const without = groups.map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h: any) => h.command !== CLAUDE_COMMAND) })).filter((g) => g.hooks.length)
    if (without.length < groups.length || without.some((g, i) => g.hooks.length < groups[i].hooks.length)) {
      if (without.length) config.hooks.SessionStart = without
      else delete config.hooks.SessionStart
      if (!Object.keys(config.hooks).length) delete config.hooks
      if (Object.keys(config).length) writeFileSync(settings, `${JSON.stringify(config, null, 2)}\n`)
      else rmSync(settings)
      changed.push(CLAUDE_FILE)
    }
  }

  // Repos turned on before the git config existed: the commit that added CLAUDE.md is Turn on's own. A whole line, since order reports add "(run ...)".
  const created = (await git(repo, 'config', '--local', '--get', CREATED).catch(() => '')) === 'true'
    || (await git(repo, 'log', '-1', '--diff-filter=A', '--format=%B', '--', 'CLAUDE.md').catch(() => '')).split(/\r?\n/).includes(NOTES_AGENT)
  for (const name of ['AGENTS.md', 'CLAUDE.md']) if (removeNotes(repo, name, kept, created)) changed.push(name)

  for (const key of ['alias.omni', 'omni.orders', CREATED]) {
    if (await git(repo, 'config', '--local', '--unset', key).then(() => true, () => false)) changed.push(`git config ${key}`)
  }

  // Before the refs go, because they say which report on GitHub is this device's.
  const device = await deviceName(repo)
  const gone = await turnOffDevice(repo)
  if (device) changed.push(gone ? `device ${device}` : `device ${device} (GitHub couldn't be reached, so its last report is still there)`)

  const refs = (await git(repo, 'for-each-ref', '--format=%(refname)', 'refs/omni/')).split('\n').filter(Boolean)
  if (refs.length) {
    execFileSync('git', ['-C', repo, 'update-ref', '--stdin'], { input: refs.map((r) => `delete ${r}\n`).join('') })
    changed.push(`${refs.length} refs under refs/omni`)
  }
  return { repo, changed, kept }
}
