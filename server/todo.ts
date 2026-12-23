import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { isSuggested, MAX_TEXT, taskText } from '../src/project-tasks.ts'
import { REJECTED, TODO_FILE, failure, git, hash, rev, safe, worktrees } from './git.ts'

type ParsedItem = { line: number; done: boolean; text: string }
export type CodeTodo = { file: string; line: number; tag: string; text: string }
type Change = { op?: unknown; line?: unknown; text?: unknown; to?: unknown; section?: unknown; ordered?: unknown; newSection?: unknown }

export type TodoItem = ParsedItem & { section: string; ordered: boolean; position?: number }
export type TodoSection = { title: string; ordered: boolean; ref?: string }
export type TodoList = {
  ref: string; label: string; heading: string; writable: boolean; revision: string
  items: TodoItem[]; sections: TodoSection[]; targets?: string[]
}
export type TodoView = { file: string; lists: TodoList[]; code: CodeTodo[]; share: Awaited<ReturnType<typeof shareState>> | null }

// GitHub's task list syntax, so the file reads the same on GitHub, in an editor and to a model.
const ITEM = /^(\s*(?:[-*]|\d+\.) \[)([ xX])(\] )(.*)$/
// A tag right after a comment marker. Plain prose that mentions the word isn't a comment.
const COMMENT = '(//|#|/\\*|\\*|<!--|--|;)[[:space:]]*(TODO|FIXME)([^A-Za-z0-9_]|$)'
const MAX_TODO = 1_000_000
const MAX_CODE = 200

const conflict = (message: string) => Object.assign(new Error(message), { status: 409 })

const sectionOf = (lines: string[], line: number) => lines.slice(0, line).reduce((section, text, i) => /^## /.test(text) ? i : section, -1)
function sectionItems(lines: string[], section: number) {
  const items = []
  for (let line = section + 1; line < lines.length && !/^## /.test(lines[line]); line++) {
    if (ITEM.test(lines[line])) items.push(line)
  }
  return items
}
const renumber = (lines: string[], section: number, ordered: boolean) => sectionItems(lines, section).forEach((line, index) => {
  lines[line] = lines[line].replace(/^(\s*)(?:[-*]|\d+\.) /, `$1${ordered ? `${index + 1}.` : '-'} `)
})

function parseItems(text: string): ParsedItem[] {
  return text.split(/\r?\n/).flatMap((line, i) => {
    const m = ITEM.exec(line)
    return m ? [{ line: i, done: m[2] !== ' ', text: m[4] }] : []
  })
}

function sectionLine(lines: string[], title: unknown) {
  if (title === '') return -1
  const index = typeof title === 'string' ? lines.findIndex((line) => line.trimEnd() === '## ' + title) : -1
  if (index < 0) throw conflict('That section changed. Reload the list.')
  return index
}

function addToSection(file: string, change: Change, tasks: Pick<ParsedItem, 'text' | 'done'>[]) {
  const lines = (file || '# To-do\n').split(/\r?\n/)
  let section = sectionLine(lines, change.section === undefined ? '' : change.section)
  if (change.newSection !== undefined) {
    const title = change.newSection
    if (typeof title !== 'string' || !title.trim() || title.length > MAX_TEXT || /[\r\n\0]/.test(title)) throw new Error('Use a single line for the section name.')
    const heading = '## ' + title.trim()
    const suggested = isSuggested(title)
    section = lines.findIndex((line) => line.trimEnd() === heading || (suggested && line.startsWith('## ') && isSuggested(line.slice(3))))
    if (section < 0) {
      if (lines.at(-1)) lines.push('')
      section = lines.length
      lines.push(heading, '')
    }
  }
  const within = sectionItems(lines, section)
  const numbered = change.ordered === true || within.some((line) => /^\s*\d+\./.test(lines[line]))
  const after = within.at(-1) ?? (section === -1 && /^# /.test(lines[0]) ? 0 : section)
  const added = tasks.map((task, index) => {
    if (!task.text.trim() || /[\r\n\0]/.test(task.text)) throw new Error('Each task needs one line of text.')
    return `${numbered ? `${within.length + index + 1}.` : '-'} [${task.done ? 'x' : ' '}] ${task.text}`
  })
  if (section === -1 && !within.length && !lines.some((line) => /^## /.test(line))) {
    while (lines.length && !lines.at(-1)!.trim()) lines.pop()
    lines.push('', ...added, '')
  } else lines.splice(after + 1, 0, ...added)
  if (numbered) renumber(lines, section, true)
  return lines.join(file.includes('\r\n') ? '\r\n' : '\n')
}

// Edits one line and keeps the rest of the file, including notes, headings and line endings, as it was.
export function applyChange(file: string, change: Change) {
  const eol = file.includes('\r\n') ? '\r\n' : '\n'
  if (change.op === 'add') {
    const values = Array.isArray(change.text) ? change.text : [change.text]
    if (!values.length) throw new Error('Write what needs doing first.')
    const tasks = values.map((value) => {
      const text = typeof value === 'string' ? taskText(value) : ''
      if (!text) throw new Error('Write what needs doing first.')
      if (text.length > MAX_TEXT) throw new Error(`Keep a to-do under ${MAX_TEXT} characters. Put the details in the code or a doc.`)
      return { text, done: false }
    })
    return addToSection(file, change, tasks)
  }
  const lines = file.split(/\r?\n/)
  if (change.op === 'order') {
    const section = sectionLine(lines, change.section)
    renumber(lines, section, change.ordered === true)
    return lines.join(eol)
  }
  const items = parseItems(file)
  const item = items.find((i) => i.line === change.line)
  if (!item) throw conflict('TODO.md changed. Reload the list.')
  if (change.op === 'toggle') lines[item.line] = lines[item.line].replace(ITEM, (_, a, mark, b, text) => `${a}${mark === ' ' ? 'x' : ' '}${b}${text}`)
  else if (change.op === 'remove' || change.op === 'relocate') {
    const section = sectionOf(lines, item.line)
    const ordered = sectionItems(lines, section).some((line) => /^\s*\d+\./.test(lines[line]))
    if (change.op === 'relocate' && change.newSection === undefined && sectionLine(lines, change.section) === section) return file
    lines.splice(item.line, 1)
    if (ordered) renumber(lines, section, true)
    if (change.op === 'relocate') return addToSection(lines.join(eol), change, [item])
  } else if (change.op === 'edit') {
    const text = typeof change.text === 'string' ? taskText(change.text) : ''
    if (!text || text.includes('\0') || text.length > MAX_TEXT) throw new Error(`Write a task under ${MAX_TEXT} characters.`)
    lines[item.line] = lines[item.line].replace(ITEM, (_, a, mark, b) => `${a}${mark}${b}${text}`)
  } else if (change.op === 'move') {
    const target = items.find((i) => i.line === change.to)
    if (!target || sectionOf(lines, target.line) !== sectionOf(lines, item.line)) throw conflict('Move within the same section.')
    ;[lines[item.line], lines[target.line]] = [lines[target.line], lines[item.line]]
    const section = sectionOf(lines, item.line)
    if (sectionItems(lines, section).some((line) => /^\s*\d+\./.test(lines[line]))) renumber(lines, section, true)
  } else throw new Error('Use add, toggle or remove.')
  return lines.join(eol)
}

// shortcut: tracked files only and the first 200 hits, so a repo full of vendored code may hide some, add a folder filter if that happens.
export async function codeTodos(repo: string): Promise<CodeTodo[]> {
  // git grep exits with 1 when nothing matches. JSON has no comments, only reports and data that quote them.
  const out = await git(repo, 'grep', '-z', '-n', '-I', '-E', '--no-color', '-e', COMMENT, '--', '.', `:!${TODO_FILE}`, ':!*.json').catch(() => '')
  return out.split('\n').flatMap((hit) => {
    const [file, line, content = ''] = hit.split('\0')
    // The marker again, so a name like TODO_LIST earlier on the line isn't taken for the tag.
    const m = /(?:\/\/|#|\/\*|\*|<!--|--|;)\s*(TODO|FIXME)(\([^)]*\))?:?\s*(.*)$/.exec(content.trimEnd())
    // An empty one is usually a Markdown heading, not a task.
    const text = m?.[3].replace(/\s*(\*\/|-->)\s*$/, '').trim()
    return text ? [{ file, line: Number(line), tag: m![1], text }] : []
  }).slice(0, MAX_CODE)
}

// Compare the saved file with the last fetch. Polling this view must not contact the remote.
export async function shareState(repo: string, file = TODO_FILE) {
  const changed = Boolean(await git(repo, 'status', '--porcelain', '--', file))
  const upstream = await git(repo, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}').catch(() => '')
  const [ahead, behind] = upstream ? (await git(repo, 'rev-list', '--left-right', '--count', 'HEAD...@{upstream}')).split('\t').map(Number) : [0, 0]
  const unpushed = ahead > 0 && Boolean(await git(repo, 'log', '-1', '--format=%h', '@{upstream}..HEAD', '--', file))
  // Compare from the common ancestor to ignore local edits, then rule out identical changes on both sides.
  const incoming = behind > 0 && Boolean(await git(repo, 'diff', '--name-only', 'HEAD...@{upstream}', '--', file).catch(() => ''))
    && (!unpushed || Boolean(await git(repo, 'diff', '--name-only', 'HEAD', '@{upstream}', '--', file)))
  const remote = Boolean(await git(repo, 'remote'))
  return { changed, upstream, ahead, unpushed, incoming, remote, branch: await git(repo, 'branch', '--show-current') }
}

// Commits only the list, even when other files are staged, then pushes the branch the way a plain git push would.
export async function shareFile(repo: string, file: string) {
  if ((await shareState(repo, file)).changed) {
    await git(repo, 'add', '--', file)
    await git(repo, 'commit', '-q', '-m', `Update ${file}`, '--', file)
  }
  const { upstream, branch, remote } = await shareState(repo, file)
  if (!upstream && !remote) return
  if (!upstream) throw new Error(`Committed. This branch isn't on a remote yet, so push it once yourself: git push -u origin ${branch}`)
  try {
    await git(repo, 'push')
  } catch (e) {
    const message = failure(e)
    throw new Error(REJECTED.test(message) ? `Committed, but ${upstream} has newer commits. Pull them, then push again.` : message)
  }
}

function todoList(text: string, ref: string, label: string, writable: boolean): TodoList {
  if (text.length > MAX_TODO) throw new Error('TODO.md is too large.')
  const sections = new Map<string, TodoSection>()
  const items: TodoItem[] = []
  let title = ''
  for (const [line, raw] of text.split(/\r?\n/).entries()) {
    const heading = /^## (.+)$/.exec(raw.trimEnd())
    const task = ITEM.exec(raw)
    if (heading) title = heading[1]
    else if (!task) continue
    if (!sections.has(title)) {
      const section: TodoSection = { title, ordered: false }
      const branch = !ref && /^(Branch|Remote): (.+)$/.exec(title)
      if (branch) section.ref = 'refs/' + (branch[1] === 'Branch' ? 'heads/' : 'remotes/') + branch[2]
      sections.set(title, section)
    }
    if (task) {
      const ordered = /^\s*\d+\./.test(raw)
      if (ordered) sections.get(title)!.ordered = true
      items.push({ line, done: task[2] !== ' ', text: task[4], section: title, ordered })
    }
  }
  const positions = new Map<string, number>()
  for (const item of items) {
    if (!sections.get(item.section)!.ordered) continue
    item.ordered = true
    item.position = (positions.get(item.section) ?? 0) + 1
    positions.set(item.section, item.position)
  }
  const heading = ref ? branchHeading(label, ref) : ''
  return { ref, label, heading, writable, revision: hash(text), items, sections: [...sections.values()] }
}

const committedTodo = (repo: string, ref: string) => git(repo, 'show', `${ref}:${TODO_FILE}`)

function readTodoFile(repo: string) {
  const path = safe(repo, TODO_FILE)
  const text = existsSync(path) ? readFileSync(path, 'utf8') : ''
  if (text.length > MAX_TODO) throw new Error('TODO.md is too large.')
  return text
}

const itemKey = (item: TodoItem) => JSON.stringify([item.section, item.text, item.done])
const itemCounts = (list: TodoList) => {
  const counts = new Map<string, number>()
  for (const item of list.items) {
    const key = itemKey(item)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

// A feature checkout must never silently become the destination when main isn't checked out.
async function todoHome(repo: string) {
  const linked = await worktrees(repo)
  const branch = linked.some((w) => w.branch === 'main') || await rev(repo, 'refs/heads/main') ? 'main'
    : linked.some((w) => w.branch === 'master') || await rev(repo, 'refs/heads/master') ? 'master' : linked[0].branch
  const path = linked.find((entry) => entry.branch === branch)?.path
  return { linked, branch, path: branch && path && existsSync(path) ? path : '' }
}

async function writableTodo({ branch, path }: Awaited<ReturnType<typeof todoHome>>) {
  if (!path || await git(path, 'branch', '--show-current') !== branch) throw conflict(`Check out ${branch || 'the home branch'} to edit the shared list.`)
  safe(path, TODO_FILE)
  return path
}

const branchHeading = (label: string, ref = '') => (ref.startsWith('refs/remotes/') ? 'Remote: ' : 'Branch: ') + label

// Other branches are read-only sources for tasks that haven't reached the shared list.
async function todoLists(repo: string, home: Awaited<ReturnType<typeof todoHome>>, hide: string[] = []): Promise<TodoList[]> {
  const { linked, branch, path } = home
  const baseRef = branch ? `refs/heads/${branch}` : 'HEAD'
  const text = path ? readTodoFile(path) : await committedTodo(repo, baseRef).catch(() => '')
  const shared = todoList(text, '', branch || 'HEAD', Boolean(path))
  const lists: TodoList[] = [shared]
  shared.targets = linked.map((entry) => entry.branch).filter((name) => name && name !== branch && !hide.includes(name))
    .map((name) => branchHeading(name)).filter((heading) => !shared.sections.some((section) => section.title === heading))
  const head = await rev(repo, baseRef)
  const records = head ? (await git(repo, 'for-each-ref', `--no-merged=${baseRef}`, '--sort=-committerdate', '--format=%(refname)%09%(objectname)%09%(symref)%09%(upstream)', 'refs/heads', 'refs/remotes')).split('\n').filter(Boolean) : []
  const refs = records.map((line) => line.split('\t'))
  for (const entry of linked) {
    const ref = `refs/heads/${entry.branch}`
    if (entry.branch && ref !== baseRef && !refs.some(([name]) => name === ref)) refs.push([ref, '', '', ''])
  }
  const tips = new Map(refs.map(([ref, tip]) => [ref, tip]))
  const duplicates = new Set(refs.flatMap(([ref, tip, , upstream]) => ref.startsWith('refs/heads/') && upstream && tips.get(upstream) === tip ? [upstream] : []))
  const sharedCounts = itemCounts(shared)
  // shortcut: inspect the newest 64 refs and display eight lanes, raise the scan cap if older branches matter.
  for (const [ref, , symref] of refs.slice(0, 64)) {
    if (lists.length > 8) break
    if (!ref.startsWith('refs/heads/') && !ref.startsWith('refs/remotes/')) continue
    if (symref || duplicates.has(ref)) continue
    const name = ref.replace(/^refs\/(heads|remotes)\//, '')
    const local = ref.startsWith('refs/heads/')
    if (local && hide.includes(name)) continue
    const worktree = local && linked.find((entry) => entry.branch === name)
    let branchText
    try {
      branchText = worktree ? readTodoFile(worktree.path) : await committedTodo(repo, ref)
    } catch { continue }
    if (branchText.length > MAX_TODO) continue
    const candidate = todoList(branchText, ref, name, false)
    const unshared = (counts: Map<string, number>) => {
      const remaining = new Map(counts)
      return candidate.items.filter((item) => {
        const key = itemKey(item)
        const count = remaining.get(key) ?? 0
        if (count) remaining.set(key, count - 1)
        return !count
      })
    }
    // This checkout's items alone hide no more than the check below, so most lists end here without two more git calls.
    if (!unshared(sharedCounts).length) continue
    // A branch's copy of an item this checkout has since ticked or reworded is stale, not news. A merged branch's base is its tip.
    const base = await git(repo, 'merge-base', baseRef, ref).catch(() => '')
    const known = new Map(sharedCounts)
    if (base) {
      const original = todoList(await committedTodo(repo, base).catch(() => ''), ref, name, false)
      for (const [key, count] of itemCounts(original)) known.set(key, Math.max(count, known.get(key) ?? 0))
    }
    const collected = new Set(shared.items.filter((item) => item.section === candidate.heading).map((item) => taskText(item.text)))
    candidate.items = unshared(known).filter((item) => !collected.has(taskText(item.text)))
    if (!candidate.items.length) continue
    lists.push(candidate)
  }
  return lists
}

export async function readTodo(repo: string, { hide, snapshot }: { hide?: string[]; snapshot?: boolean } = {}): Promise<TodoView> {
  if (snapshot) {
    const [text, branch, code] = await Promise.all([committedTodo(repo, 'HEAD').catch(() => ''), git(repo, 'branch', '--show-current'), codeTodos(repo)])
    return { file: TODO_FILE, lists: [todoList(text, '', branch || 'HEAD', false)], code, share: null }
  }
  const home = await todoHome(repo)
  const [lists, code, share] = await Promise.all([todoLists(repo, home, hide), codeTodos(repo), home.path ? shareState(home.path) : null])
  return { file: TODO_FILE, lists, code, share }
}

export async function changeTodo(repo: string, change: Change & { revision: unknown; source?: unknown; sourceRevision?: unknown }) {
  const home = await todoHome(repo)
  const source = change.op === 'collect' ? (await todoLists(repo, home)).find((list) => list.ref && list.ref === change.source) : undefined
  const target = await writableTodo(home)
  const original = readTodoFile(target)
  if (change.revision !== hash(original)) throw conflict('TODO.md changed. Reload the list.')
  if (change.op === 'collect' && (!source || source.revision !== change.sourceRevision)) throw conflict('Branch tasks changed. Review them again.')
  const next = source ? addToSection(original, { newSection: source.heading }, source.items) : applyChange(original, change)
  if (next.length > MAX_TODO) throw new Error('TODO.md is too large.')
  writeFileSync(safe(target, TODO_FILE), next)
}

export async function shareTodo(repo: string) {
  await shareFile(await writableTodo(await todoHome(repo)), TODO_FILE)
}

export async function readDraftTasks(folder: string, base: string, shared: TodoItem[]) {
  const list = todoList(readTodoFile(folder), '', '', false)
  const original = await git(folder, 'ls-tree', base, '--', TODO_FILE) ? await committedTodo(folder, base) : ''
  const known = new Set([...parseItems(original), ...shared].map((item) => taskText(item.text)))
  const items = []
  for (const item of list.items) {
    const text = taskText(item.text)
    if (item.done || !isSuggested(item.section) || !text || known.has(text)) continue
    known.add(text)
    items.push({ line: item.line, text })
  }
  return { items, revision: list.revision }
}
