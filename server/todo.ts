import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { REJECTED, TODO_FILE, failure, git } from './git.ts'

export type Item = { line: number; done: boolean; text: string }
export type CodeTodo = { file: string; line: number; tag: string; text: string }
export type Change = { op?: unknown; line?: unknown; expect?: unknown; text?: unknown; to?: unknown; section?: unknown; ordered?: unknown; newSection?: unknown }

// GitHub's task list syntax, so the file reads the same on GitHub, in an editor and to a model.
const ITEM = /^(\s*(?:[-*]|\d+\.) \[)([ xX])(\] )(.*)$/
// A tag right after a comment marker. Plain prose that mentions the word isn't a comment.
const COMMENT = '(//|#|/\\*|\\*|<!--|--|;)[[:space:]]*(TODO|FIXME)([^A-Za-z0-9_]|$)'
const MAX_TEXT = 300
const MAX_CODE = 200

const conflict = (message: string) => Object.assign(new Error(message), { status: 409 })
const sectionOf = (lines: string[], line: number) => lines.slice(0, line).reduce((section, text, i) => /^## /.test(text) ? i : section, -1)
const sectionItems = (lines: string[], section: number) => parseItems(lines.join('\n')).filter((item) => sectionOf(lines, item.line) === section)
const renumber = (lines: string[], section: number, ordered: boolean) => sectionItems(lines, section).forEach((item, index) => {
  lines[item.line] = lines[item.line].replace(/^(\s*)(?:[-*]|\d+\.) /, `$1${ordered ? `${index + 1}.` : '-'} `)
})

export function parseItems(text: string): Item[] {
  return text.split(/\r?\n/).flatMap((line, i) => {
    const m = ITEM.exec(line)
    return m ? [{ line: i, done: m[2] !== ' ', text: m[4] }] : []
  })
}

// One heading per feature or branch, including when several drafts suggest work for it.
export function addToSection(file: string, destination: unknown, tasks: Pick<Item, 'text' | 'done'>[], ordered = false) {
  const lines = (file || '# To-do\n').split(/\r?\n/)
  let section: number
  if (typeof destination === 'number') {
    section = destination
    if (section !== -1 && !/^## /.test(lines[section] ?? '')) throw conflict('That section changed. Reload the list.')
  } else {
    if (typeof destination !== 'string' || !destination.trim() || destination.length > 300 || /[\r\n\0]/.test(destination)) throw new Error('Use a single line for the section name.')
    const heading = '## ' + destination.trim()
    section = lines.findIndex((line) => line.trimEnd() === heading || (heading === '## Suggested' && line.trimEnd().toLowerCase() === '## suggested'))
    if (section < 0) {
      if (lines.at(-1)) lines.push('')
      section = lines.length
      lines.push(heading, '')
    }
  }
  const within = sectionItems(lines, section)
  const numbered = ordered || within.some((item) => /^\s*\d+\./.test(lines[item.line]))
  const after = within.at(-1)?.line ?? (section === -1 && /^# /.test(lines[0]) ? 0 : section)
  const added = tasks.map((task, index) => {
    if (!task.text.trim() || /[\r\n\0]/.test(task.text)) throw new Error('Each task needs one line of text.')
    return `${numbered ? `${within.length + index + 1}.` : '-'} [${task.done ? 'x' : ' '}] ${task.text}`
  })
  lines.splice(after + 1, 0, ...added)
  if (numbered) renumber(lines, section, true)
  return lines.join(file.includes('\r\n') ? '\r\n' : '\n')
}

// Edits one line and keeps the rest of the file, including notes, headings and line endings, as it was.
export function applyChange(file: string, change: Change) {
  const eol = file.includes('\r\n') ? '\r\n' : '\n'
  const lines = file ? file.split(/\r?\n/) : ['# To-do', '']
  const items = parseItems(lines.join('\n'))
  if (change.op === 'add') {
    const text = typeof change.text === 'string' ? change.text.replace(/\s+/g, ' ').trim() : ''
    if (!text) throw new Error('Write what needs doing first.')
    if (text.length > MAX_TEXT) throw new Error(`Keep a to-do under ${MAX_TEXT} characters. Put the details in the code or a doc.`)
    if (change.newSection !== undefined || change.section !== undefined) return addToSection(file, change.newSection ?? change.section, [{ text, done: false }], change.ordered === true)
    const after = items.at(-1)?.line
    const marker = change.ordered === true ? `${items.length + 1}.` : '-'
    if (after === undefined) {
      while (lines.length && !lines.at(-1)!.trim()) lines.pop()
      lines.push('', `${marker} [ ] ${text}`, '')
    } else lines.splice(after + 1, 0, `${marker} [ ] ${text}`)
    return lines.join(eol)
  }
  if (change.op === 'order') {
    const section = change.section
    if (typeof section !== 'number' || (section !== -1 && !/^## /.test(lines[section] ?? ''))) throw conflict('That section changed. Reload the list.')
    renumber(lines, section, change.ordered === true)
    return lines.join(eol)
  }
  // The browser names a line and the text it showed there, so an edit never lands on a line that changed meanwhile.
  const item = items.find((i) => i.line === change.line)
  if (!item || item.text !== change.expect) throw conflict(`${TODO_FILE} changed since this list loaded. It shows the new version now, so try again.`)
  if (change.op === 'toggle') lines[item.line] = lines[item.line].replace(ITEM, (_, a, mark, b, text) => `${a}${mark === ' ' ? 'x' : ' '}${b}${text}`)
  else if (change.op === 'remove' || change.op === 'relocate') {
    const section = sectionOf(lines, item.line)
    const ordered = sectionItems(lines, section).some((entry) => /^\s*\d+\./.test(lines[entry.line]))
    lines.splice(item.line, 1)
    if (ordered) renumber(lines, section, true)
    if (change.op === 'relocate') {
      if (change.section === section) return file
      const target = typeof change.section === 'number' && change.section > item.line ? change.section - 1 : change.section
      return addToSection(lines.join(eol), change.newSection ?? target, [item])
    }
  }
  else if (change.op === 'edit') {
    const text = typeof change.text === 'string' ? change.text.replace(/\s+/g, ' ').trim() : ''
    if (!text || text.length > MAX_TEXT) throw new Error(`Write a task under ${MAX_TEXT} characters.`)
    lines[item.line] = lines[item.line].replace(ITEM, (_, a, mark, b) => `${a}${mark}${b}${text}`)
  } else if (change.op === 'move') {
    const target = items.find((i) => i.line === change.to)
    if (!target || sectionOf(lines, target.line) !== sectionOf(lines, item.line)) throw conflict('Move within the same section.')
    ;[lines[item.line], lines[target.line]] = [lines[target.line], lines[item.line]]
    const section = sectionOf(lines, item.line)
    if (sectionItems(lines, section).some((entry) => /^\s*\d+\./.test(lines[entry.line]))) renumber(lines, section, true)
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

// What stands between this PC's list and everyone else's: uncommitted edits, then commits that aren't pushed.
export async function shareState(repo: string, file = TODO_FILE) {
  const changed = Boolean(await git(repo, 'status', '--porcelain', '--', file))
  const upstream = await git(repo, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}').catch(() => '')
  const ahead = upstream ? Number(await git(repo, 'rev-list', '--count', '@{upstream}..HEAD')) : 0
  const unpushed = upstream ? Boolean(await git(repo, 'log', '-1', '--format=%h', '@{upstream}..HEAD', '--', file)) : false
  const remote = Boolean(await git(repo, 'remote'))
  return { changed, upstream, ahead, unpushed, remote, branch: await git(repo, 'branch', '--show-current') }
}

export async function todo(repo: string) {
  const path = join(repo, TODO_FILE)
  const exists = existsSync(path)
  const [code, share] = await Promise.all([codeTodos(repo), shareState(repo)])
  return { file: TODO_FILE, exists, items: exists ? parseItems(readFileSync(path, 'utf8')) : [], code, share }
}

export async function editTodo(repo: string, change: Change) {
  const path = join(repo, TODO_FILE)
  writeFileSync(path, applyChange(existsSync(path) ? readFileSync(path, 'utf8') : '', change))
  return todo(repo)
}

// Commits only the list, even when other files are staged, then pushes the branch the way a plain git push would.
export async function shareFile(repo: string, file: string) {
  if ((await shareState(repo, file)).changed) {
    await git(repo, 'add', '--', file)
    await git(repo, 'commit', '-q', '-m', `Update ${file}`, '--', file)
  }
  const { upstream, branch, remote } = await shareState(repo, file)
  if (!upstream && !remote) return shareState(repo, file)
  if (!upstream) throw new Error(`Committed. This branch isn't on a remote yet, so push it once yourself: git push -u origin ${branch}`)
  try {
    await git(repo, 'push')
  } catch (e) {
    const message = failure(e)
    throw new Error(REJECTED.test(message) ? `Committed, but ${upstream} has newer commits. Pull them, then push again.` : message)
  }
  return shareState(repo, file)
}

export async function shareTodo(repo: string) {
  await shareFile(repo, TODO_FILE)
  return todo(repo)
}
