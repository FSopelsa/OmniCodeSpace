import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { git, worktrees } from './git.ts'
import { frontmatter } from './setup.ts'
import { applyChange, parseItems, shareFile, shareState, type Change } from './todo.ts'

const PROFILE = '.omni/project.md'
const MAX_PROFILE = 32_000
const MAX_TODO = 1_000_000
const EXTRA = ['More information', 'Key files']
const conflict = (message: string) => Object.assign(new Error(message), { status: 409 })
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const safe = (repo: string, file: string) => {
  if (isAbsolute(file) || file.split(/[\\/]/).includes('..')) throw new Error('Invalid project path.')
  const root = realpathSync(repo)
  const path = resolve(root, file)
  if (relative(root, path).startsWith('..')) throw new Error('Invalid project path.')
  let cursor = root
  for (const part of relative(root, path).split(/[\\/]/)) {
    cursor = join(cursor, part)
    let stat
    try { stat = lstatSync(cursor) } catch (error: any) { if (error.code === 'ENOENT') continue; throw error }
    if (stat.isSymbolicLink()) throw new Error('Project file is a link.')
    if (cursor === path && !stat.isFile()) throw new Error('Project path is not a file.')
  }
  return path
}

export type ProjectItem = { line: number; done: boolean; text: string; section: number; ordered: boolean; position?: number }
export type ProjectSection = { line: number; title: string; ordered: boolean }
export type ProjectList = { ref: string; label: string; writable: boolean; revision: string; items: ProjectItem[]; sections: ProjectSection[] }
export type Tree = { name: string; count: number; children?: Tree[] }

export function projectList(text: string, ref: string, label: string, writable: boolean): ProjectList {
  const lines = text.split(/\r?\n/)
  const sections: ProjectSection[] = [{ line: -1, title: '', ordered: false }]
  const sectionAt = new Map<number, number>()
  for (let i = 0; i < lines.length; i++) {
    const heading = /^## (.+)$/.exec(lines[i])
    if (heading) sections.push({ line: i, title: heading[1], ordered: false })
    sectionAt.set(i, sections.at(-1)!.line)
  }
  const items = parseItems(text).map((item) => ({ ...item, section: sectionAt.get(item.line) ?? -1, ordered: /^\s*\d+\./.test(lines[item.line]) }))
  for (const section of sections) section.ordered = items.some((item) => item.section === section.line && item.ordered)
  for (const section of sections) if (section.ordered) items.filter((item) => item.section === section.line).forEach((item, index) => {
    item.ordered = true
    Object.assign(item, { position: index + 1 })
  })
  return { ref, label, writable, revision: hash(text), items, sections: sections.filter((section) => section.line >= 0 || items.some((item) => item.section === -1)) }
}

function tree(files: string[]): Tree[] {
  const root: Tree[] = []
  for (const file of files) {
    let nodes = root
    const parts = file.split('/')
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i]
      let node = nodes.find((entry) => entry.name === name)
      if (!node) {
        node = { name, count: 0, ...(i < parts.length - 1 ? { children: [] } : {}) }
        nodes.push(node)
      }
      node.count++
      nodes = node.children ?? []
    }
  }
  return root
}

function profileParts(text: string) {
  const { fields, body } = frontmatter(text.replace(/^\uFEFF/, ''))
  const sections = body.split(/(?=^## )/m).map((raw) => {
    const heading = /^## ([^\r\n]+)(?:\r?\n|$)/.exec(raw)
    return { name: heading?.[1].trim(), content: raw.slice(heading?.[0].length ?? 0).trim(), raw }
  })
  return { fields, sections }
}

function readTodo(repo: string) {
  const path = safe(repo, 'TODO.md')
  const text = existsSync(path) ? readFileSync(path, 'utf8') : ''
  if (text.length > MAX_TODO) throw new Error('TODO.md is too large.')
  return text
}

const itemKey = (list: ProjectList, item: ProjectItem) => JSON.stringify([list.sections.find((section) => section.line === item.section)?.title ?? '', item.text, item.done])
const itemCounts = (list: ProjectList) => {
  const counts = new Map<string, number>()
  for (const item of list.items) counts.set(itemKey(list, item), (counts.get(itemKey(list, item)) ?? 0) + 1)
  return counts
}

// The checkout's TODO.md first, then each other branch's: only the items it added or changed since it forked from here, less those this checkout has too.
export async function todoLists(repo: string, general = projectList(readTodo(repo), '', 'General', true)): Promise<ProjectList[]> {
  const lists: ProjectList[] = [general]
  const linked = await worktrees(repo)
  const head = await git(repo, 'rev-parse', '--verify', 'HEAD').catch(() => '')
  const records = head ? (await git(repo, 'for-each-ref', '--no-merged=HEAD', '--sort=-committerdate', '--format=%(refname)%09%(objectname)%09%(symref)%09%(upstream)', 'refs/heads', 'refs/remotes')).split('\n').filter(Boolean) : []
  const refs = records.map((line) => line.split('\t'))
  for (const entry of linked) {
    const ref = `refs/heads/${entry.branch}`
    if (entry.branch && !refs.some(([name]) => name === ref)) refs.push([ref, '', '', ''])
  }
  const tips = new Map(refs.map(([ref, tip]) => [ref, tip]))
  const duplicates = new Set(refs.flatMap(([ref, tip, , upstream]) => ref.startsWith('refs/heads/') && upstream && tips.get(upstream) === tip ? [upstream] : []))
  const generalCounts = itemCounts(general)
  // shortcut: inspect the newest 64 refs and display eight lanes, raise the scan cap if older branches matter.
  for (const [ref, , symref] of refs.slice(0, 64)) {
    if (lists.length > 8) break
    if (!ref.startsWith('refs/heads/') && !ref.startsWith('refs/remotes/')) continue
    if (symref || duplicates.has(ref)) continue
    const name = ref.replace(/^refs\/(heads|remotes)\//, '')
    const worktree = ref.startsWith('refs/heads/') ? linked.find((entry) => entry.branch === name) : undefined
    let branchText = ''
    if (worktree) {
      try {
        const linkedPath = safe(worktree.path, 'TODO.md')
        branchText = existsSync(linkedPath) ? readFileSync(linkedPath, 'utf8') : ''
      } catch { continue }
    } else branchText = await git(repo, 'show', `${ref}:TODO.md`).catch(() => '')
    if (branchText.length > MAX_TODO) continue
    const candidate = projectList(branchText, ref, name, Boolean(worktree))
    const unshared = (counts: Map<string, number>) => {
      const remaining = new Map(counts)
      return candidate.items.filter((item) => {
        const key = itemKey(candidate, item)
        const count = remaining.get(key) ?? 0
        if (count) remaining.set(key, count - 1)
        return !count
      })
    }
    // This checkout's items alone hide no more than the check below, so most lists end here without two more git calls.
    if (!unshared(generalCounts).length) continue
    // A branch's copy of an item this checkout has since ticked or reworded is stale, not news. A merged branch's base is its tip.
    const base = await git(repo, 'merge-base', 'HEAD', ref).catch(() => '')
    const known = new Map(generalCounts)
    for (const [key, count] of itemCounts(projectList(base ? await git(repo, 'show', `${base}:TODO.md`).catch(() => '') : '', ref, name, false))) known.set(key, Math.max(count, known.get(key) ?? 0))
    candidate.items = unshared(known)
    if (!candidate.items.length) continue
    lists.push(candidate)
  }
  return lists
}

export async function project(repo: string, snapshot = false) {
  const profile = snapshot ? '' : safe(repo, PROFILE)
  const exists = snapshot ? false : existsSync(profile)
  const text = snapshot ? await git(repo, 'show', `HEAD:${PROFILE}`).catch(() => '') : exists ? readFileSync(profile, 'utf8') : ''
  if (text.length > MAX_PROFILE) throw new Error('Project profile is too large.')
  const todoPath = snapshot ? '' : safe(repo, 'TODO.md')
  const todoText = snapshot ? await git(repo, 'show', 'HEAD:TODO.md').catch(() => '') : existsSync(todoPath) ? readFileSync(todoPath, 'utf8') : ''
  if (todoText.length > MAX_TODO) throw new Error('TODO.md is too large.')
  const files = (snapshot ? await git(repo, 'ls-tree', '-r', '--name-only', '-z', 'HEAD').catch(() => '') : await git(repo, 'ls-files', '-z')).split('\0').filter(Boolean)
  const general = projectList(todoText, '', 'General', !snapshot)
  const lists = snapshot ? [general] : await todoLists(repo, general)
  const { fields, sections } = profileParts(text)
  const section = (name: string) => sections.find((part) => part.name === name)?.content ?? ''
  return {
    title: fields.title || basename(repo), subtitle: fields.subtitle ?? '', status: fields.status ?? '',
    summary: section('Summary'), usp: section('USP'), more: section('More information'), files: section('Key files'), exists: snapshot ? Boolean(text) : exists,
    revision: hash(text), tree: tree(files), lists, share: snapshot ? null : await shareState(repo, PROFILE),
  }
}

export async function saveProject(repo: string, fields: Record<string, unknown>) {
  const path = safe(repo, PROFILE)
  const original = existsSync(path) ? readFileSync(path, 'utf8') : ''
  if (original.length > MAX_PROFILE) throw new Error('Project profile is too large.')
  if (fields.revision !== hash(original)) throw conflict('Project profile changed. Reload it.')
  const values = ['title', 'subtitle', 'status', 'summary', 'usp'].map((key) => {
    const value = fields[key]
    if (typeof value !== 'string' || value.length > 4000) throw new Error(`Invalid ${key}.`)
    return value.trim()
  })
  if (!values[0]) throw new Error('Project title is required.')
  const [title, subtitle, status, summary, usp] = values
  const { fields: originalFields, sections } = profileParts(original)
  // Optional, so a save that leaves them out keeps what the file has.
  const [more, files] = (['more', 'files'] as const).map((key, i) => {
    const value = fields[key]
    if (value === undefined) return sections.find(({ name }) => name === EXTRA[i])?.content ?? ''
    if (typeof value !== 'string' || value.length > 4000) throw new Error(`Invalid ${key}.`)
    return value.trim()
  })
  if ([summary, usp, more, files].some((value) => /^## /m.test(value))) throw new Error('Summary, USP, More information and Key files cannot contain level-two headings.')
  const otherFields = Object.entries(originalFields).filter(([key]) => !['title', 'subtitle', 'status'].includes(key) && /^[A-Za-z_-]+$/.test(key))
  const front = `---\ntitle: ${JSON.stringify(title)}\nsubtitle: ${JSON.stringify(subtitle)}\nstatus: ${JSON.stringify(status)}\n${otherFields.map(([key, value]) => `${key}: ${JSON.stringify(value)}\n`).join('')}---\n\n`
  const remaining = sections.filter(({ name }) => name !== 'Summary' && name !== 'USP' && !EXTRA.includes(name ?? '')).map(({ raw }) => raw).join('').trim()
  const extra = [more, files].map((value, i) => value ? `\n\n## ${EXTRA[i]}\n${value}` : '').join('')
  const next = `${front}## Summary\n${summary}\n\n## USP\n${usp}${extra}${remaining ? `\n\n${remaining}` : ''}\n`
  if (next.length > MAX_PROFILE) throw new Error('Project profile is too large.')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, next)
  return project(repo)
}

// Draft with an agent: the run writes the profile in its own worktree, and this copies it into the checkout when the run ends.
// shortcut: the hook lives in server memory, so a server restart mid-run skips the copy; copy by hand from the run's folder then.
export async function draftProfile(repo: string) {
  const path = safe(repo, PROFILE)
  const revision = hash(existsSync(path) ? readFileSync(path, 'utf8') : '')
  return async (run: { status: string; worktree: string; base: string }) => {
    if (run.status !== 'finished') return
    const drafted = safe(run.worktree, PROFILE)
    if (!existsSync(drafted)) return
    const text = readFileSync(drafted, 'utf8')
    if (text.length > MAX_PROFILE) throw new Error('The drafted project profile is too large.')
    // An agent that left the file alone would otherwise put the committed copy over your unsaved edits.
    // git() trims its output, and a Windows checkout can turn LF into CRLF.
    if (text.replace(/\r\n/g, '\n').trimEnd() === (await git(run.worktree, 'show', `${run.base}:${PROFILE}`).catch(() => null))?.replace(/\r\n/g, '\n')) return
    const { fields, sections } = profileParts(text)
    const section = (name: string) => sections.find((part) => part.name === name)?.content ?? ''
    try {
      await saveProject(repo, { title: fields.title ?? '', subtitle: fields.subtitle ?? '', status: fields.status ?? '', summary: section('Summary'), usp: section('USP'), more: section('More information'), files: section('Key files'), revision })
    } catch (e) {
      throw new Error(`The drafted ${PROFILE} stays in the run's folder: ${(e as Error).message}`)
    }
  }
}

export async function shareProject(repo: string) {
  safe(repo, PROFILE)
  await shareFile(repo, PROFILE)
  return project(repo)
}

export async function editProjectTodo(repo: string, body: Change & { branch?: unknown; revision?: unknown }) {
  const branch = body.branch
  let target = repo
  if (branch) {
    if (typeof branch !== 'string' || !branch.startsWith('refs/heads/')) throw new Error('Unknown branch.')
    const name = branch.slice('refs/heads/'.length)
    target = (await worktrees(repo)).find((entry) => entry.branch === name)?.path ?? ''
    if (!target) throw conflict('Branch has no writable worktree.')
    if (await git(target, 'branch', '--show-current') !== name) throw conflict('Branch moved. Reload the list.')
  }
  const path = safe(target, 'TODO.md')
  const original = existsSync(path) ? readFileSync(path, 'utf8') : ''
  if (original.length > MAX_TODO) throw new Error('TODO.md is too large.')
  if (body.revision !== hash(original)) throw conflict('TODO.md changed. Reload the list.')
  writeFileSync(path, applyChange(original, body))
  return project(repo)
}
