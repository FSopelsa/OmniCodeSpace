import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { git, rev } from './git.ts'

// A flow follows one named value through the code with two or three small examples, written by the explainer agent.
// The file holds example values and file:line references only. Code is read from the checkout each time.
export type FlowStep = { file: string; line: number; value: unknown; label?: string; type?: string; changed?: boolean }
export type FlowExample = { name: string; input: unknown; steps: FlowStep[] }
export type Flow = { title: string; follows: string; commit: string; examples: FlowExample[] }
export type FlowSummary = { slug: string; title?: string; follows?: string; examples?: number; error?: string }
// same: the file is as the flow saw it. changed: it was edited, committed or not. gone: removed or not safe to read now.
export type FileState = 'same' | 'changed' | 'gone'
export type ShownStep = FlowStep & { code?: { start: number; lines: string[] }; note?: string }
export type FlowDetail = Omit<Flow, 'examples'> & { slug: string; files: Record<string, FileState>; examples: (Omit<FlowExample, 'steps'> & { steps: ShownStep[] })[] }

export const FLOW_DIR = '.omni/flows'
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/
const SHA = /^([0-9a-f]{40}|[0-9a-f]{64})$/
const MAX_FLOWS = 100
const MAX_DOC = 256 * 1024
const MAX_STEPS = 200
const MAX_FILES = 50
const MAX_SOURCE = 1024 * 1024
const AROUND = 2
const MAX_LINE = 240

// The last line break ends the last line, it doesn't start an empty one.
const lines = (t: string) => t.replace(/\r?\n$/, '').split(/\r?\n/)
const bad = (message: string, status = 400) => Object.assign(new Error(message), { status })
const text = (v: unknown, max: number) => typeof v === 'string' && v.trim() !== '' && v.length <= max
// Canonical repo-relative Git paths only: no drive, backslash, control character, empty, dot or dot-dot segment.
export const gitPath = (p: unknown): p is string =>
  typeof p === 'string' && p.length <= 500 && !/[\\:\0-\x1f]/.test(p) && p.split('/').every((s) => s !== '' && s !== '.' && s !== '..')

// Resolve a path below repo without following links along the way.
async function pathInside(repo: string, rel: string) {
  const root = await realpath(repo)
  let at = root
  for (const part of rel.split('/')) {
    at = join(at, part)
    if ((await lstat(at)).isSymbolicLink()) throw bad(`${rel} goes through a link.`)
  }
  if ((await realpath(at)) !== at) throw bad(`${rel} is outside the project.`)
  return at
}

async function readInside(repo: string, rel: string, max: number) {
  const at = await pathInside(repo, rel)
  const stat = await lstat(at)
  if (!stat.isFile()) throw bad(`${rel} is not a file.`)
  if (stat.size > max) throw bad(`${rel} is over ${max / 1024} KB.`)
  return readFile(at, 'utf8')
}

export function parseFlow(raw: string): Flow {
  let doc: any
  try {
    doc = JSON.parse(raw)
  } catch {
    throw bad('Not valid JSON.')
  }
  if (!doc || typeof doc !== 'object') throw bad('Not a flow object.')
  if (!text(doc.title, 200)) throw bad('Needs a title.')
  if (!text(doc.follows, 200)) throw bad('Needs follows, the value it follows.')
  if (typeof doc.commit !== 'string' || !SHA.test(doc.commit)) throw bad('Needs commit, the full SHA the lines refer to.')
  if (!Array.isArray(doc.examples) || doc.examples.length < 2 || doc.examples.length > 3) throw bad('Needs two or three examples.')
  const examples = doc.examples.map((ex: any, i: number): FlowExample => {
    const where = `Example ${i + 1}`
    if (!ex || typeof ex !== 'object' || !text(ex.name, 100)) throw bad(`${where} needs a name.`)
    if (!('input' in ex)) throw bad(`${where} needs an input.`)
    if (!Array.isArray(ex.steps) || ex.steps.length < 1 || ex.steps.length > MAX_STEPS) throw bad(`${where} needs 1 to ${MAX_STEPS} steps.`)
    const steps = ex.steps.map((s: any, j: number): FlowStep => {
      const at = `${where}, step ${j + 1}`
      if (!s || typeof s !== 'object' || !gitPath(s.file)) throw bad(`${at} needs a repo-relative file path.`)
      if (!Number.isInteger(s.line) || s.line < 1) throw bad(`${at} needs a line from 1 up.`)
      if (!('value' in s)) throw bad(`${at} needs a value.`)
      if (s.label !== undefined && !text(s.label, 100)) throw bad(`${at} has a bad label.`)
      if (s.type !== undefined && !text(s.type, 50)) throw bad(`${at} has a bad type.`)
      if (s.changed !== undefined && typeof s.changed !== 'boolean') throw bad(`${at} has changed that isn't true or false.`)
      return { file: s.file, line: s.line, value: s.value, ...(s.label && { label: s.label }), ...(s.type && { type: s.type }), ...(s.changed !== undefined && { changed: s.changed }) }
    })
    return { name: ex.name, input: ex.input, steps }
  })
  return { title: doc.title, follows: doc.follows, commit: doc.commit, examples }
}

async function readDoc(repo: string, slug: string) {
  if (!SLUG.test(slug)) throw bad('A flow name is lowercase letters, digits and hyphens.')
  const raw = await readInside(repo, `${FLOW_DIR}/${slug}.json`, MAX_DOC).catch((e) => {
    throw e.code === 'ENOENT' ? bad('No flow with that name.', 404) : e
  })
  return parseFlow(raw)
}

export async function listFlows(repo: string): Promise<FlowSummary[]> {
  const dir = await pathInside(repo, FLOW_DIR).catch((e) => {
    if (e.code === 'ENOENT') return undefined
    throw e
  })
  if (!dir) return []
  const names = (await readdir(dir)).filter((n) => n.endsWith('.json') && SLUG.test(n.slice(0, -5))).sort().slice(0, MAX_FLOWS)
  return Promise.all(names.map(async (n) => {
    const slug = n.slice(0, -5)
    try {
      const flow = await readDoc(repo, slug)
      return { slug, title: flow.title, follows: flow.follows, examples: flow.examples.length }
    } catch (e: any) {
      return { slug, error: e.message }
    }
  }))
}

// The file's lines at the flow's commit, if it was a tracked regular file there.
async function atCommit(repo: string, commit: string, file: string) {
  const entry = await git(repo, '--literal-pathspecs', 'ls-tree', '-z', commit, '--', file)
  const m = /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(entry.replace(/\0$/, ''))
  if (!m || m[4] !== file || m[2] !== 'blob' || !['100644', '100755'].includes(m[1])) throw bad(`${file} isn't a tracked file at ${commit.slice(0, 7)}.`)
  if (Number(await git(repo, 'cat-file', '-s', m[3])) > MAX_SOURCE) throw bad(`${file} is over ${MAX_SOURCE / 1024} KB.`)
  return lines(await git(repo, 'cat-file', 'blob', m[3])).length
}

// Compares the commit with the working tree, which covers both staged and unstaged edits.
async function state(repo: string, commit: string, file: string): Promise<FileState> {
  try {
    await git(repo, '--literal-pathspecs', 'diff', '--quiet', '--no-ext-diff', '--no-textconv', commit, '--', file)
    return 'same'
  } catch (e: any) {
    if (e.code === 1) return 'changed'
    throw bad(`Git couldn't compare ${file}: ${String(e.stderr || e.message).trim()}`)
  }
}

// The file as it is now, only while it is still a tracked regular file inside the project.
async function live(repo: string, file: string) {
  const entry = await git(repo, '--literal-pathspecs', 'ls-files', '-s', '-z', '--', file)
  const m = /^(\d+) [0-9a-f]+ \d\t(.*)$/s.exec(entry.split('\0')[0] ?? '')
  if (!m || m[2] !== file || !['100644', '100755'].includes(m[1])) return undefined
  return readInside(repo, file, MAX_SOURCE).then(lines, () => undefined)
}

export async function readFlow(repo: string, slug: string): Promise<FlowDetail> {
  const flow = await readDoc(repo, slug)
  if (!(await rev(repo, flow.commit))) throw bad(`The flow's commit ${flow.commit.slice(0, 7)} isn't in this checkout. Fetch it, or ask the explainer for a new flow.`, 409)
  const files = [...new Set(flow.examples.flatMap((ex) => ex.steps.map((s) => s.file)))]
  if (files.length > MAX_FILES) throw bad(`A flow can refer to ${MAX_FILES} files at most.`)
  const counts = new Map<string, number>()
  const states: Record<string, FileState> = {}
  const now = new Map<string, string[] | undefined>()
  for (const file of files) {
    counts.set(file, await atCommit(repo, flow.commit, file))
    const lineList = await live(repo, file)
    now.set(file, lineList)
    states[file] = lineList ? await state(repo, flow.commit, file) : 'gone'
  }
  for (const ex of flow.examples) {
    for (const s of ex.steps) if (s.line > counts.get(s.file)!) throw bad(`${ex.name}: ${s.file}:${s.line} is past the end of the file at ${flow.commit.slice(0, 7)}.`)
  }
  const show = (s: FlowStep): ShownStep => {
    const text = now.get(s.file)
    if (!text) return { ...s, note: `${s.file} is gone or can't be read safely in this checkout.` }
    if (s.line > text.length) return { ...s, note: `Line ${s.line} is past the end of ${s.file} now.` }
    const start = Math.max(1, s.line - AROUND)
    return { ...s, code: { start, lines: text.slice(start - 1, s.line + AROUND).map((l) => (l.length > MAX_LINE ? `${l.slice(0, MAX_LINE)}…` : l)) } }
  }
  return { slug, title: flow.title, follows: flow.follows, commit: flow.commit, files: states, examples: flow.examples.map((ex) => ({ ...ex, steps: ex.steps.map(show) })) }
}
