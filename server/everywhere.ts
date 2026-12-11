import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { CLI, NOTES_AGENT, disable, enable } from './enable.ts'
import { EVENT_SCRIPT } from './event.ts'
import { NO_HOOKS, failure, git } from './git.ts'
import { claudeDir } from './sessions.ts'

const run = promisify(execFile)

export type State = 'on' | 'off' | 'skipped'

// github.com must be the host: after scheme and user@ (https, ssh://, with an optional port), or after user@ in the scp style git@github.com:Owner/x.
export const ownerOf = (url: string) => /^(?:[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?|(?:[^/@:]*@)?)github\.com(?::\d+)?[:/]([^/]+)\//i.exec(url)?.[1] ?? ''

// One config read answers both questions, which matters because this runs at every session start.
export async function readState(repo: string, owner = ''): Promise<{ state: State; own: boolean }> {
  // Exit code 1 is git saying nothing matched, so the repo is off and has no remotes. Anything else is a real failure.
  const out = await git(repo, 'config', '--local', '--get-regexp', '^(alias\\.omni|omni\\.skip|remote\\..*\\.url)$').catch((e) => {
    if (e.code === 1) return ''
    throw e
  })
  const config = new Map(out.split('\n').filter(Boolean).map((line) => { const [key, ...value] = line.split(' '); return [key, value.join(' ')] }))
  const remotes = [...config.keys()].filter((key) => key.startsWith('remote.'))
  // The origin decides, or the first remote in config order when there is no origin.
  const remoteOwner = ownerOf(config.get('remote.origin.url') ?? config.get(remotes[0]) ?? '')
  return {
    state: config.has('alias.omni') ? 'on' : config.get('omni.skip') === 'true' ? 'skipped' : 'off',
    own: remotes.length === 0 || (!!owner && remoteOwner.toLowerCase() === owner.toLowerCase()),
  }
}

export type Done = { repo: string; committed: boolean; reason: string }

const NOTES = ['AGENTS.md', 'CLAUDE.md']

// Why the notes can't be committed right now, or '' when they can. Read before enable or disable touches the files.
async function blocker(folder: string) {
  const repo = await git(folder, 'rev-parse', '--show-toplevel')
  if (await git(repo, 'status', '--porcelain', '--', ...NOTES)) return 'AGENTS.md or CLAUDE.md already had uncommitted changes of yours'
  if (!(await git(repo, 'symbolic-ref', '-q', 'HEAD').catch(() => ''))) return 'HEAD is detached'
  const marks = (await git(repo, 'rev-parse', ...['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD'].flatMap((name) => ['--git-path', name]))).split('\n')
  return marks.some((mark) => existsSync(resolve(repo, mark))) ? 'a merge, rebase or cherry-pick is in progress' : ''
}

// Commits only the notes enable or disable changed, deletions included, so nothing else you staged or edited goes in.
async function commitNotes(repo: string, changed: string[], blocked: string, subject: string, why: string, timeout = 15_000): Promise<Done> {
  // A gitignored note can't be added, and would fail the commit after staging the other one.
  const ignored = (await git(repo, 'check-ignore', '--', ...NOTES).catch(() => '')).split('\n')
  const files = NOTES.filter((name) => changed.includes(name) && !ignored.includes(name))
  if (!files.length) return { repo, committed: false, reason: '' }
  if (blocked) return { repo, committed: false, reason: blocked }
  try {
    await git(repo, 'add', '-A', '--', ...files)
    // Not git(): a signing prompt must not hold this up for its 2 minutes. No hooks, like the app's other commits; signing stays as the repo has it.
    await run('git', [...NO_HOOKS, '-C', repo, 'commit', '-m', subject, '-m', `${NOTES_AGENT}\nWhy: ${why}`, '--', ...files], { timeout })
    return { repo, committed: true, reason: '' }
  } catch (e: any) {
    // The kill can leave git's lock file behind on Windows, and this never deletes it.
    if (e.killed) return { repo, committed: false, reason: `git commit failed: it timed out after ${timeout / 1000} s. If git now says .git/index.lock exists, delete that file.` }
    // Only git's own words, since e.message holds the whole command line. Its line-ending warning comes first on Windows and says nothing about the failure.
    const detail = String(e.stderr ?? '').split('\n').find((line) => line.trim() && !line.startsWith('warning:')) ?? `exit code ${e.code}`
    return { repo, committed: false, reason: `git commit failed: ${detail.trim()}` }
  }
}

export async function skip(folder: string) {
  await git(folder, 'config', '--local', 'omni.skip', 'true')
}

// timeout is for tests only.
export async function turnOn(folder: string, timeout?: number): Promise<Done> {
  const blocked = await blocker(folder)
  const { repo, changed } = await enable(folder, { orders: true })
  // Exit code 5 is git saying there was no skip to remove.
  await git(repo, 'config', '--local', '--unset', 'omni.skip').catch((e) => {
    if (e.code !== 5) throw e
  })
  return commitNotes(repo, changed, blocked, 'Turn on OmniCodeSpace catch-up and orders', "Keeps this repo's agents caught up and able to take orders", timeout)
}

export async function turnOff(folder: string): Promise<Done & { kept: string[] }> {
  const blocked = await blocker(folder)
  const { repo, changed, kept } = await disable(folder)
  await skip(repo)
  return { ...(await commitNotes(repo, changed, blocked, 'Turn off OmniCodeSpace', 'The owner chose to leave this repo out')), kept }
}

// The login goes into a hook command line, so it must be one.
export const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/

// What a session start does in this folder: turn on an own repo that is off, or note why not. '' means say nothing.
export async function check(folder: string, agent: string, owner: string): Promise<string> {
  const [repo, gitDir, commonDir] = await git(folder, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir').then((out) => out.split('\n'), () => [])
  // A linked worktree shares its main repo's config, so turning it on would turn on the main repo too.
  if (!repo || gitDir !== commonDir) return ''
  const { state, own } = await readState(repo, LOGIN.test(owner) ? owner : '')
  if (state !== 'off') return ''
  if (!own) return `This repo isn't in OmniCodeSpace, and it was cloned from someone else, so it wasn't turned on. Turn on with orders in the app adds it, and Not this one stops this note.`
  // Codex keeps .git read-only in its sandbox, so enable would fail partway.
  if (agent === 'codex') return `This repo isn't in OmniCodeSpace yet. Turn on with orders in the app adds it (Codex's sandbox can't), and Not this one stops this note.`
  try {
    const { committed, reason } = await turnOn(repo)
    const undo = 'Undo: Turn off in the app, or omni disable.'
    if (committed) return `Turned on OmniCodeSpace here (catch-up and orders) and committed its notes. ${undo}`
    if (reason) return `Turned on OmniCodeSpace here (catch-up and orders). Its notes in AGENTS.md and CLAUDE.md are uncommitted, because ${reason.replace(/\.$/, '')}. ${undo}`
    return `Turned on OmniCodeSpace here (catch-up and orders). Its notes were already in place. ${undo}`
  } catch (e) {
    return `Couldn't turn on OmniCodeSpace here: ${failure(e).replace(/\.$/, '')}. Turn on with orders in the app does it from outside this session.`
  }
}

const hooksOf = (config: any): any[] => (config.hooks?.SessionStart ?? []).flatMap((group: any) => group.hooks ?? [])

// The owner the session-start hook was set up for, or '' when it isn't set up.
export function installedOwner(home = homedir()): string {
  try {
    const { config } = readSettings(home)
    return hooksOf(config).map((hook) => / auto --agent claude-code --owner (\S+)/.exec(hook.command)?.[1]).find(Boolean) ?? ''
  } catch {
    return ''
  }
}

type HookFile = { settings: string; label: string; config: any }

function readSettings(home: string): HookFile {
  const settings = join(claudeDir(home), 'settings.json')
  return readHooks(settings, settings === join(home, '.claude', 'settings.json') ? '~/.claude/settings.json' : settings)
}

function readHooks(settings: string, label: string): HookFile {
  if (!existsSync(settings)) return { settings, label, config: {} }
  try {
    return { settings, label, config: JSON.parse(readFileSync(settings, 'utf8')) }
  } catch {
    throw new Error(`${settings} isn't valid JSON, so it was left alone. Fix it and run this again.`)
  }
}

function writeSettings(settings: string, config: any) {
  mkdirSync(dirname(settings), { recursive: true })
  writeFileSync(settings, `${JSON.stringify(config, null, 2)}\n`)
}

// The hook events behind the lamps of chats you started yourself. Notification only for the kinds that wait for you.
export const EVENT_COMMAND = `node "${EVENT_SCRIPT}"`
// StopFailure is how a turn ends on an API error, in place of Stop.
const EVENTS = ['UserPromptSubmit', 'PermissionRequest', 'Notification', 'Stop', 'StopFailure']
const NOTIFY = 'permission_prompt|elicitation_dialog|elicitation_url_dialog'
const isEventHook = (hook: any) => typeof hook?.command === 'string' && hook.command.includes('server/event.ts')
const eventHooks = (config: any, event: string): any[] => (config.hooks?.[event] ?? []).flatMap((group: any) => group.hooks ?? []).filter(isEventHook)

// Codex reads the same hook format from ~/.codex/hooks.json, but has no Notification or StopFailure event.
// Codex 0.177 refuses a hook event it doesn't know, so Codex gets only events and fields its own hook files use.
const CODEX_EVENTS = ['UserPromptSubmit', 'PermissionRequest', 'Stop']
const hookFiles = (home: string) => [
  { read: () => readSettings(home), events: EVENTS, hook: { type: 'command', command: EVENT_COMMAND, async: true } },
  ...(existsSync(join(home, '.codex')) ? [{ read: () => readHooks(join(home, '.codex', 'hooks.json'), '~/.codex/hooks.json'), events: CODEX_EVENTS, hook: { type: 'command', command: EVENT_COMMAND, timeout: 10 } }] : []),
]

export function eventsOn(home = homedir()) {
  try {
    return hookFiles(home).every(({ read, events }) => events.some((event) => eventHooks(read().config, event).length > 0))
  } catch {
    return false
  }
}

// Every file is read before any is written, so a broken one leaves the other unchanged too.
export async function installEvents(home = homedir()): Promise<{ changed: string[] }> {
  const files = hookFiles(home).map((file) => ({ ...file, ...file.read() }))
  const changed: string[] = []
  for (const { settings, label, config, events, hook } of files) {
    let edited = false
    for (const event of events) {
      const old = eventHooks(config, event)
      // An entry from a checkout in another folder points at the old script.
      for (const entry of old.filter((entry) => entry.command !== EVENT_COMMAND)) {
        entry.command = EVENT_COMMAND
        edited = true
      }
      if (old.length) continue
      // Added last, since Codex remembers which hooks you trusted by their place in the file.
      ;((config.hooks ??= {})[event] ??= []).push({ ...(event === 'Notification' ? { matcher: NOTIFY } : {}), hooks: [{ ...hook }] })
      edited = true
    }
    if (!edited) continue
    writeSettings(settings, config)
    changed.push(label)
  }
  return { changed }
}

export async function removeEvents(home = homedir()): Promise<{ changed: string[] }> {
  const files = hookFiles(home).map((file) => ({ ...file, ...file.read() }))
  const changed: string[] = []
  for (const { settings, label, config, events } of files) {
    let edited = false
    for (const event of events) {
      const groups: any[] | undefined = config.hooks?.[event]
      if (!Array.isArray(groups) || !groups.some((group) => group.hooks?.some(isEventHook))) continue
      const kept = groups.map((group) => ({ ...group, hooks: (group.hooks ?? []).filter((hook: any) => !isEventHook(hook)) })).filter((group) => group.hooks.length)
      if (kept.length) config.hooks[event] = kept
      else delete config.hooks[event]
      edited = true
    }
    if (!edited) continue
    writeSettings(settings, config)
    changed.push(label)
  }
  return { changed }
}

// Once per PC: a user-wide Claude Code hook and a Codex note that run omni auto at every session start. Both are the owner's own files, so everything else in them stays.
export async function install(owner: string, home = homedir()): Promise<{ changed: string[] }> {
  if (!LOGIN.test(owner)) throw new Error("That isn't a GitHub login.")
  const changed: string[] = []

  const { settings, label, config } = readSettings(home)
  const command = `node "${CLI}" auto --agent claude-code --owner ${owner}`
  const old = hooksOf(config).find((hook) => hook.command?.includes(' auto --agent claude-code'))
  if (old?.command !== command) {
    if (old) old.command = command
    else ((config.hooks ??= {}).SessionStart ??= []).push({ hooks: [{ type: 'command', command, timeout: 30 }] })
    writeSettings(settings, config)
    changed.push(label)
  }

  const agents = join(home, '.codex', 'AGENTS.md')
  const current = existsSync(agents) ? readFileSync(agents, 'utf8') : ''
  const line = `At the start of a session, run \`node "${CLI}" auto --agent codex --owner ${owner}\` once. If it prints a line, tell the owner. If it fails, carry on.`
  const note = /^.* auto --agent codex.*$/m
  if (note.exec(current)?.[0] !== line) {
    // Only what is added takes the file's newline style, so a mixed file keeps its own lines as they were.
    const eol = current.includes('\r\n') ? '\r\n' : '\n'
    const section = `## OmniCodeSpace\n\n${line}\n`.replace(/\n/g, eol)
    mkdirSync(dirname(agents), { recursive: true })
    writeFileSync(agents, note.test(current) ? current.replace(note, () => line) : `${current ? current.trimEnd() + eol + eol : ''}${section}`)
    changed.push('~/.codex/AGENTS.md')
  }
  return { changed }
}

// Needs a signed-in gh, so it has no test.
export async function guessLogin(): Promise<string> {
  const login = await run('gh', ['api', 'user', '--jq', '.login'], { timeout: 5_000 }).then(({ stdout }) => stdout.trim(), () => '')
  return LOGIN.test(login) ? login : ''
}
