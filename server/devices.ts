import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { CLI } from './enable.ts'
import { NO_HOOKS, failure, git, rev, worktrees } from './git.ts'

export type Report = { id: string; branch: string; head: string; base: string; unpushed: number; event: string; at: string }
// null means this clone doesn't have the commits needed to count.
export type Device = {
  name: string
  self: boolean
  report: Report
  // What it is compared with, such as "origin/main". Empty when there is nothing on GitHub to compare with.
  target: string
  behind: number | null
  // Titles of up to 10 commits it lacks from target.
  missing: string[]
  others: { name: string; behind: number | null; unpushed: number }[]
}

const FETCH_MS = 5 * 60_000
const NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,29}$/
const SHA = /^[0-9a-f]{40,64}$/
// This device's own log, and the logs fetched from GitHub.
const own = (name: string) => `refs/omni/status/${name}`
const fetched = (name: string) => `refs/omni/devices/${name}`

const config = (repo: string, key: string) => git(repo, 'config', '--local', '--get', key).catch(() => '')
export const deviceName = (repo: string) => config(repo, 'omni.device')

const lastFetch = new Map<string, number>()
const fetchErrors = new Map<string, string>()
// When a push that hasn't succeeded yet was started.
const unsent = new Map<string, number>()
const pushErrors = new Map<string, string>()

async function fetchAll(repo: string) {
  lastFetch.set(repo, Date.now())
  const fetch = (...args: string[]) => git(repo, ...NO_HOOKS, 'fetch', '--no-write-fetch-head', '--no-recurse-submodules', ...args)
  // Pruned, so a device that was turned off disappears here too. GitHub's branches come second, so they hold every commit a report calls pushed.
  await fetch('--no-tags', '--prune', 'origin', '+refs/omni/status/*:refs/omni/devices/*')
  await fetch('--no-prune', 'origin')
}

// Anyone who can push can write a report, and its values become git arguments, so only well-formed ones count.
function parse(text: string): Report | undefined {
  try {
    const { id, branch, head, base, unpushed, event, at } = JSON.parse(text)
    if ([id, branch, event].every((v) => typeof v === 'string') && SHA.test(head) && (base === '' || SHA.test(base)) && Number.isInteger(unpushed) && unpushed >= 0 && Date.parse(at)) return { id, branch, head, base, unpushed, event, at }
  } catch {}
}

async function readReports(repo: string, refs: string) {
  const out = await git(repo, 'for-each-ref', '--format=%(refname:lstrip=3)%1f%(contents)%1e', refs)
  return out.split('\x1e').flatMap((row) => {
    const [name, text = ''] = row.trim().split('\x1f')
    const report = NAME.test(name) && parse(text)
    return report ? [{ name, report }] : []
  })
}

// The branch on GitHub to compare with.
async function targetOf(repo: string, branch: string) {
  for (const name of [branch, 'main', 'master']) if (name && (await rev(repo, `refs/remotes/origin/${name}`))) return `origin/${name}`
  return ''
}
const count = async (repo: string, ...range: string[]) => Number(await git(repo, 'rev-list', '--count', ...range))

// Names this device in one repo. The name is typed by the owner, because it is public in a public repo.
export async function nameDevice(repo: string, name: string, replace = false) {
  if (!NAME.test(name)) throw new Error('Device names use up to 30 letters, digits and dashes.')
  if (!(await config(repo, 'remote.origin.url'))) throw new Error('This project has no GitHub remote named origin yet.')
  await fetchAll(repo).catch((e) => { throw new Error(failure(e)) })
  const [current, id] = await Promise.all([deviceName(repo), config(repo, 'omni.deviceId')])
  // Without case, because Windows keeps refs in files.
  const taken = (await readReports(repo, 'refs/omni/devices')).find((d) => d.name.toLowerCase() === name.toLowerCase() && d.report.id !== id)
  if (taken && !replace) throw new Error('That name is already used by another device. Choose another.')
  if (current === name && !taken) return
  // Read first, because forgetting an old name of this device can remove the ref.
  const tip = taken && (await rev(repo, fetched(taken.name)))
  if (current) await forgetDevice(repo)
  // Replacing continues the old device's log, so its next report is a plain push.
  if (taken && tip) await git(repo, 'update-ref', own(taken.name), tip)
  await git(repo, 'config', '--local', 'omni.deviceId', randomUUID())
  await git(repo, 'config', '--local', 'omni.device', taken?.name ?? name)
}

// An empty commit with a fixed author, so a report carries neither files nor the owner's name and email.
async function record(repo: string, report: Report, parent: string) {
  const who = { NAME: 'OmniCodeSpace', EMAIL: 'omni@localhost', DATE: report.at }
  const env = { ...process.env, ...Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((role) => Object.entries(who).map(([key, value]) => [`GIT_${role}_${key}`, value]))) }
  const made = async (...args: string[]) => {
    const run = promisify(execFile)('git', ['-C', repo, ...args], { env })
    run.child.stdin?.end()
    return (await run).stdout.trim()
  }
  return made('commit-tree', await made('mktree'), ...(parent ? ['-p', parent] : []), '-m', JSON.stringify(report))
}

// Records where this device stands and sends it to GitHub. A failed send is kept for the next report.
export async function report(folder: string, event: string) {
  const [name, id] = await Promise.all([deviceName(folder), config(folder, 'omni.deviceId')])
  if (!name || !id) return
  // Agents commit in linked worktrees all day, so a device stands where its main checkout does.
  const repo = (await worktrees(folder))[0].path
  let changed = false
  // A hook and the open app can report at once. The log is read before the repo, so the one that loses the ref looks again and never records something older.
  for (let tries = 0; tries < 5; tries++) {
    const parent = await rev(repo, own(name))
    const head = await rev(repo, 'HEAD')
    if (!head) return
    const branch = await git(repo, 'branch', '--show-current')
    const target = await targetOf(repo, branch)
    const base = target && (await git(repo, 'merge-base', head, target).catch(() => ''))
    const unpushed = await count(repo, head, '--not', '--remotes=origin')
    const last = (await readReports(repo, own(name)))[0]?.report
    if (last && last.id === id && last.branch === branch && last.head === head && last.base === base && last.unpushed === unpushed) break
    const next = await record(repo, { id, branch, head, base, unpushed, event, at: new Date().toISOString() }, parent)
    if (await git(repo, 'update-ref', own(name), next, parent).then(() => true, () => false)) {
      changed = true
      break
    }
  }
  const tip = await rev(repo, own(name))
  if (!tip) return
  // Another report may have sent it already.
  if (tip === (await rev(repo, fetched(name)))) return void pushErrors.delete(folder)
  // The open page reports every 30 seconds, so an unreachable GitHub isn't tried each time.
  if (event === 'app' && !changed && Date.now() - (unsent.get(folder) ?? 0) < FETCH_MS) return
  unsent.set(folder, Date.now())
  try {
    await git(repo, ...NO_HOOKS, 'push', '--quiet', '--no-recurse-submodules', 'origin', `${tip}:${own(name)}`)
    await git(repo, 'update-ref', fetched(name), tip)
    unsent.delete(folder)
    pushErrors.delete(folder)
  } catch (e) {
    pushErrors.set(folder, failure(e))
  }
}

export async function devices(repo: string, now = false): Promise<{ name: string; error: string; devices: Device[] }> {
  const name = await deviceName(repo)
  if (!name) return { name, error: '', devices: [] }
  if (now || Date.now() - (lastFetch.get(repo) ?? 0) > FETCH_MS) await fetchAll(repo).then(() => fetchErrors.delete(repo), (e) => fetchErrors.set(repo, failure(e)))
  const [mine, sent, id] = await Promise.all([readReports(repo, own(name)), readReports(repo, 'refs/omni/devices'), config(repo, 'omni.deviceId')])
  const lost = sent.some((d) => d.name === name && d.report.id !== id)
  const all = await Promise.all([...mine, ...sent.filter((d) => d.name !== name)].map(async (d) => {
    // A push makes no report, so a commit this clone has says more than the counts reported with it.
    // Without it, the reported base stands in only when unpushed commits explain why it is missing here.
    const known = await rev(repo, d.report.head)
    const unpushed = known ? await count(repo, known, '--not', '--remotes=origin') : d.report.unpushed
    return { ...d, report: { ...d.report, unpushed }, known, from: known || (unpushed > 0 && d.report.base ? await rev(repo, d.report.base) : '') }
  }))
  const list = await Promise.all(all.map(async (d): Promise<Device> => {
    const target = await targetOf(repo, d.report.branch)
    const range = d.from && target && `${d.from}..refs/remotes/${target}`
    return {
      name: d.name,
      self: d.name === name,
      report: d.report,
      target,
      behind: range ? await count(repo, range) : null,
      missing: range ? (await git(repo, 'log', '-n', '10', '--format=%s', range)).split('\n').filter(Boolean) : [],
      others: await Promise.all(all.filter((o) => o !== d).map(async (o) => ({
        name: o.name,
        behind: d.from && o.from ? (await count(repo, `${d.from}..${o.from}`)) + (o.known ? 0 : o.report.unpushed) : null,
        unpushed: o.report.unpushed,
      }))),
    }
  }))
  return { name, error: lost ? `Another device now uses the name ${name}. Turn this one off and choose another name.` : (fetchErrors.get(repo) ?? pushErrors.get(repo) ?? ''), devices: list }
}

// Removes this device's name and log. False means GitHub couldn't be reached, so the log is still there.
export async function forgetDevice(repo: string) {
  const [name, id] = await Promise.all([deviceName(repo), config(repo, 'omni.deviceId')])
  if (!name) return true
  // First, so a report started from here on does nothing.
  for (const key of ['omni.device', 'omni.deviceId']) await git(repo, 'config', '--local', '--unset', key).catch(() => {})
  let gone = true
  try {
    await fetchAll(repo)
    const sent = (await readReports(repo, fetched(name)))[0]
    // The lease stops this from deleting a log another device took over in the meantime.
    if (sent?.report.id === id) await git(repo, ...NO_HOOKS, 'push', '--quiet', `--force-with-lease=${own(name)}:${await rev(repo, fetched(name))}`, 'origin', `:${own(name)}`)
  } catch {
    gone = false
  }
  for (const ref of [own(name), fetched(name)]) await git(repo, 'update-ref', '-d', ref)
  for (const map of [lastFetch, fetchErrors, unsent, pushErrors]) map.delete(repo)
  return gone
}

const BLOCK = /# >>> omni device >>>\n[\s\S]*?# <<< omni device <<<\n/
const block = (lines: string) => `# >>> omni device >>>\n${lines}\n# <<< omni device <<<\n`
// In the background with nothing attached, so git never waits. Git's own settings for the hook would point the report at a linked worktree.
const send = (event: string) => `(unset $(git rev-parse --local-env-vars); node "${CLI}" report --event ${event}) </dev/null >/dev/null 2>&1 &`
const REBASING = '[ -e "$(git rev-parse --git-path rebase-merge)" ] || [ -e "$(git rev-parse --git-path rebase-apply)" ]'
// git pull names itself to the commands it runs, which tells it from a local merge or rebase.
const pullOr = (event: string) => `case "$GIT_REFLOG_ACTION" in pull*) omni_event=pull ;; *) omni_event=${event} ;; esac\n${send('$omni_event')}`

const hooks = (): Record<string, string> => ({
  'post-merge': block(pullOr('merge')),
  'post-commit': block(`if ! { ${REBASING}; }; then\n  ${send('commit')}\nfi`),
  // It also runs after an amend, which post-commit already reported.
  'post-rewrite': block(`if [ "$1" = rebase ]; then\n${pullOr('rebase')}\nfi`),
  // A commit rebased or picked here was made elsewhere. Closing the editor cancels a commit when the message is empty, only signed off, or an unedited template, so those get no line.
  // shortcut: a template given with -t can't be seen from a hook, handle it if git ever passes it on.
  'commit-msg': block(`(
  { ${REBASING} || [ -e "$(git rev-parse --git-path CHERRY_PICK_HEAD)" ]; } && exit 0
  name=$(git config --get omni.device) || exit 0
  written() { sed -e '/^. -* >8 -*$/,$d' -e '/^Signed-off-by: /d' "$1" | git stripspace --strip-comments; }
  text=$(written "$1")
  [ -n "$text" ] || exit 0
  template=$(git config --type=path --get commit.template) && [ -f "$template" ] && [ "$text" = "$(written "$template")" ] && exit 0
  git interpret-trailers --in-place --no-divider --if-exists doNothing --trailer "Device: $name" "$1"
) || true`),
})
// Always the repo's own folder, which all its worktrees share.
const hooksFolder = async (repo: string) => join(await git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'hooks')
// latin1 keeps every byte of someone else's hook as it was.
const readHook = (file: string) => (existsSync(file) ? readFileSync(file, 'latin1') : '')

export async function turnOnDevice(repo: string, name: string, replace = false) {
  if (await git(repo, 'config', '--get', 'core.hooksPath').catch(() => '')) throw new Error('This project uses its own hooks folder, so Omni left it alone.')
  const folder = await hooksFolder(repo)
  const wanted = Object.entries(hooks())
  for (const [hook] of wanted) if (/^#!(?!.*\b(ba|da|k|z)?sh\b)/.test(readHook(join(folder, hook)))) throw new Error(`This project's ${hook} hook isn't a shell script, so Omni left it alone.`)
  await nameDevice(repo, name, replace)
  mkdirSync(folder, { recursive: true })
  for (const [hook, lines] of wanted) {
    const file = join(folder, hook)
    const isNew = !existsSync(file)
    // First in the file, so another tool's early exit can't skip it.
    const [shebang] = /^#!.*\n/.exec(isNew ? '#!/bin/sh\n' : readHook(file)) ?? ['']
    const rest = readHook(file).slice(isNew ? 0 : shebang.length).replace(BLOCK, '')
    writeFileSync(file, shebang + Buffer.from(lines).toString('latin1') + rest, 'latin1')
    if (isNew) chmodSync(file, 0o755)
  }
  await report(repo, 'app')
}

// False means GitHub couldn't be reached, so the last report is still there.
export async function turnOffDevice(repo: string) {
  const folder = await hooksFolder(repo)
  for (const hook of Object.keys(hooks())) {
    const file = join(folder, hook)
    const text = readHook(file)
    const left = text.replace(BLOCK, '')
    if (left === text) continue
    if (/^(#!.*\n)?$/.test(left)) rmSync(file)
    else writeFileSync(file, left, 'latin1')
  }
  return forgetDevice(repo)
}
