import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, relative } from 'node:path'
import { git, hash, safe, worktrees } from './git.ts'
import type { Run } from './runs.ts'
import { frontmatter } from './setup.ts'
import { changeTodo, readDraftTasks, readTodo, shareFile, shareState } from './todo.ts'

const PROFILE = '.omni/project.md'
const MAX_PROFILE = 32_000
const EXTRA = ['More information', 'Key files']
const conflict = (message: string) => Object.assign(new Error(message), { status: 409 })

export type Tree = { name: string; count: number; children?: Tree[] }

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

export async function project(repo: string, snapshot = false) {
  const profile = snapshot ? '' : safe(repo, PROFILE)
  const exists = snapshot ? false : existsSync(profile)
  const text = snapshot ? await git(repo, 'show', `HEAD:${PROFILE}`).catch(() => '') : exists ? readFileSync(profile, 'utf8') : ''
  if (text.length > MAX_PROFILE) throw new Error('Project profile is too large.')
  const files = (snapshot ? await git(repo, 'ls-tree', '-r', '--name-only', '-z', 'HEAD').catch(() => '') : await git(repo, 'ls-files', '-z')).split('\0').filter(Boolean)
  const { fields, sections } = profileParts(text)
  const section = (name: string) => sections.find((part) => part.name === name)?.content ?? ''
  return {
    title: fields.title || basename(repo), subtitle: fields.subtitle ?? '', status: fields.status ?? '',
    summary: section('Summary'), usp: section('USP'), more: section('More information'), files: section('Key files'), exists: snapshot ? Boolean(text) : exists,
    revision: hash(text), tree: tree(files), share: snapshot ? null : await shareState(repo, PROFILE),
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

// Fill in with an agent: the run writes the profile in its own worktree, and this copies it into the checkout when the run ends.
// shortcut: the hook lives in server memory, so a server restart mid-run skips the copy; copy by hand from the run's folder then.
export async function draftProfile(repo: string) {
  const path = safe(repo, PROFILE)
  const revision = hash(existsSync(path) ? readFileSync(path, 'utf8') : '')
  return async (run: { status: string; worktree: string; base: string }) => {
    if (run.status !== 'finished') return
    const drafted = safe(run.worktree, PROFILE)
    if (!existsSync(drafted)) throw new Error(`The agent didn't write ${PROFILE}, so the profile is unchanged.`)
    const text = readFileSync(drafted, 'utf8')
    if (text.length > MAX_PROFILE) throw new Error('The drafted project profile is too large.')
    // An agent that left the file alone would otherwise put the committed copy over your unsaved edits.
    // git() trims its output, and a Windows checkout can turn LF into CRLF.
    if (text.replace(/\r\n/g, '\n').trimEnd() === (await git(run.worktree, 'show', `${run.base}:${PROFILE}`).catch(() => null))?.replace(/\r\n/g, '\n')) return
    const { fields, sections } = profileParts(text)
    const section = (name: string) => sections.find((part) => part.name === name)?.content ?? ''
    const stamp = draftRevision(run.worktree)
    try {
      await saveProject(repo, { title: fields.title ?? '', subtitle: fields.subtitle ?? '', status: fields.status ?? '', summary: section('Summary'), usp: section('USP'), more: section('More information'), files: section('Key files'), revision })
    } catch (e) {
      throw new Error(`The drafted ${PROFILE} stays in the run's folder: ${(e as Error).message}`)
    }
    return stamp
  }
}

// Suggest tasks: the suggestions stay in the run's TODO.md until the owner picks some.
export const draftTasks = (repo: string) => async (run: Run) => {
  if (run.status !== 'finished') return
  if (!(await draftSuggestions(repo, [run])).length) throw new Error('The agent suggested no new tasks.')
  return draftRevision(run.worktree)
}

export function draftRevision(folder: string) {
  const files = [PROFILE, 'TODO.md'].map((file) => safe(folder, file))
  return hash(JSON.stringify(files.map((file) => existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : null)))
}

export async function draftSuggestions(repo: string, runs: Run[]) {
  const drafts = runs.filter((run) => run.repo === repo && run.draftProfile && run.status === 'finished' && run.branch.startsWith('omni/') && !run.after && !run.order)
  if (!drafts.length) return []
  const [linked, { lists: [shared] }] = await Promise.all([worktrees(repo), readTodo(repo)])
  const mainRevision = shared.writable ? shared.revision : null
  const results = []
  for (const run of drafts) {
    const source = linked.find((entry) => entry.branch === run.branch && !relative(entry.path, run.worktree))
    if (!source || !existsSync(source.path) || !/^[a-f0-9]{40,64}$/.test(run.base)) continue
    const { items, revision } = await readDraftTasks(source.path, run.base, shared.items)
    if (items.length) results.push({ id: run.id, branch: run.branch, items, revision, mainRevision, home: shared.label })
  }
  return results
}

export async function importSuggestions(repo: string, run: Run, body: { revision?: unknown; mainRevision?: unknown; lines?: unknown }) {
  const [draft] = await draftSuggestions(repo, [run])
  if (!draft || draft.revision !== body.revision) throw conflict('Draft suggestions changed. Review them again.')
  const lines = body.lines
  if (!Array.isArray(lines) || !lines.length) throw new Error('Select at least one suggestion.')
  const selected = new Set(lines)
  const items = draft.items.filter((item) => selected.has(item.line))
  if (items.length !== lines.length) throw conflict('Some suggestions are no longer available. Review them again.')
  await changeTodo(repo, { op: 'add', newSection: 'Suggested', text: items.map((item) => item.text), revision: body.mainRevision })
  return { added: items.length }
}

export async function shareProject(repo: string) {
  safe(repo, PROFILE)
  await shareFile(repo, PROFILE)
  return project(repo)
}
