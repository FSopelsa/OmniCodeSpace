import { frontmatter, list, toml } from './setup.ts'

export type ClaudeFields = { name: string; description: string; model: string; effort: string; tools: string[] }
export type CodexFields = { name: string; description: string; model: string; effort: string; instructions: string }

export const UNSAFE = "This file uses a form Omni can't safely edit, so it was left alone."

const BOM = /^\uFEFF/
const unsafe = () => new Error(UNSAFE)
// Each line keeps its own ending, so the lines the form doesn't touch are written back byte for byte.
const linesOf = (text: string) => (text ? text.split(/(?<=\n)/) : [])
const bare = (line: string) => line.replace(/\r?\n$/, '')
const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n')
const blank = (line: string) => !bare(line).trim()

export function readClaude(text: string): (ClaudeFields & { body: string }) | null {
  const t = text.replace(BOM, '')
  if (!/^---\r?\n[\s\S]*?\r?\n---/.test(t)) return null
  const { fields, body } = frontmatter(t)
  return { name: fields.name ?? '', description: fields.description ?? '', model: fields.model ?? '', effort: fields.effort ?? '', tools: list(fields.tools), body: body.replaceAll('\r\n', '\n') }
}

// Plain YAML only where it can't be read as anything else: no indicator first, no ": " or " #", and not a number or a yes/no word.
const PLAIN = /^[\w(./][\w .,()/@+-]*$/
const TYPED = /^(true|false|yes|no|on|off|null|[-+]?[\d.]+([eE][-+]?\d+)?|\.inf|\.nan)$/i
const yaml = (v: string) => (PLAIN.test(v) && !v.endsWith(' ') && !TYPED.test(v) ? v : JSON.stringify(v))

// A key's lines: its own, plus the indented or list lines under it, and blank lines between those.
function claudeBlock(head: string[], key: string): [number, number] | null {
  const start = head.findIndex((l) => bare(l).startsWith(`${key}:`))
  if (start < 0) return null
  const under = (l: string) => /^([ \t]|-( |$))/.test(bare(l))
  let end = start + 1
  while (end < head.length) {
    let next = end
    while (next < head.length && blank(head[next]) && !under(head[next])) next++
    if (next >= head.length || !under(head[next])) break
    end = next + 1
  }
  return [start, end]
}

// Changes only the keys whose value differs, so an unchanged list or folded description keeps its own form.
export function writeClaude(text: string, fields: ClaudeFields, body: string): string {
  const want = body.replaceAll('\r\n', '\n').trim()
  const values = { name: fields.name, description: fields.description, model: fields.model, effort: fields.effort, tools: fields.tools.join(', ') }
  let out
  if (!text) {
    const keys = Object.entries(values).filter(([, v]) => v).map(([k, v]) => `${k}: ${yaml(v)}\n`)
    out = `---\n${keys.join('')}---\n${want ? `\n${want}\n` : ''}`
  } else {
    const now = readClaude(text)
    if (!now) throw unsafe()
    const eol = eolOf(text)
    const lines = linesOf(text.replace(BOM, ''))
    // The reader's frontmatter ends at the first later line that starts with ---.
    const close = lines.findIndex((l, i) => i > 1 && l.startsWith('---'))
    if (close < 0) throw unsafe()
    const head = lines.slice(1, close)
    const was = { ...now, tools: now.tools.join(', ') }
    for (const [key, value] of Object.entries(values) as [keyof typeof values, string][]) {
      if (was[key] === value) continue
      const line = value ? [`${key}: ${yaml(value)}${eol}`] : []
      const at = claudeBlock(head, key)
      if (at) head.splice(at[0], at[1] - at[0], ...line)
      else head.push(...line)
    }
    let closing = lines[close]
    let rest = lines.slice(close + 1).join('')
    if (now.body !== want) {
      if (!closing.endsWith('\n')) closing += eol
      rest = want ? `${/^\s*/.exec(rest)![0] || eol}${want.split('\n').join(eol)}${eol}` : ''
    }
    out = (BOM.test(text) ? '\uFEFF' : '') + lines[0] + head.join('') + closing + rest
  }
  const back = readClaude(out)
  if (!back || back.body !== want || (Object.keys(values) as (keyof typeof values)[]).some((k) => (k === 'tools' ? back.tools.join(', ') : back[k]) !== values[k])) throw unsafe()
  return out
}

// Where each top-level key's lines are, and where the first [table] starts. Null when a ''' or """ string never closes.
function codexHead(lines: string[]) {
  const keys = new Map<string, [number, number]>()
  let duplicate = false
  for (let i = 0; i < lines.length; i++) {
    const line = bare(lines[i])
    if (/^\s*\[/.test(line)) return { keys, end: i, duplicate }
    const pair = /^\s*([^\s=#][^=]*?)\s*=\s*(.*)$/.exec(line)
    if (!pair) continue
    const value = pair[2].trim()
    const quote = value.slice(0, 3)
    let end = i
    if (quote === '"""' || quote === "'''") {
      let rest = value.slice(3)
      while (!rest.includes(quote)) {
        if (++end >= lines.length) return null
        rest = bare(lines[end])
      }
    }
    if (keys.has(pair[1])) duplicate = true
    else keys.set(pair[1], [i, end + 1])
    i = end
  }
  return { keys, end: lines.length, duplicate }
}

const quotedKeys = (keys: Map<string, [number, number]>) => [...keys.keys()].some((key) => /^["']/.test(key))

// Check the editable header only. Example keys in instructions and nested tables are harmless.
export function editIssue(text: string, tool: 'Claude Code' | 'Codex') {
  const source = text.replace(BOM, '')
  if (tool === 'Codex') {
    const head = codexHead(linesOf(source))
    if (head && quotedKeys(head.keys)) return 'quoted top-level keys'
    if (head?.duplicate) return 'duplicate top-level keys'
  } else {
    const header = source.split(/\r?\n---/, 1)[0]
    const keys = header.match(/^(?:name|description|model|effort|tools):/gm) ?? []
    if (new Set(keys).size !== keys.length) return 'duplicate frontmatter keys'
  }
}

export function readCodex(text: string): CodexFields | null {
  const t = text.replace(BOM, '')
  if (!codexHead(linesOf(t))) return null
  let top: Record<string, string>
  try {
    top = toml(t).get('')!
  } catch {
    // A quoted value with a bad escape, such as "\q", can't be read, so the file is shown read-only.
    return null
  }
  return { name: top.name ?? '', description: top.description ?? '', model: top.model ?? '', effort: top.model_reasoning_effort ?? '', instructions: top.developer_instructions ?? '' }
}

const CODEX_KEYS = { name: 'name', description: 'description', model: 'model', effort: 'model_reasoning_effort', instructions: 'developer_instructions' } as const

// A ''' string is literal and can't hold '''. A """ string can, once quotes and backslashes are escaped.
function multiline(text: string, eol: string) {
  const literal = !text.includes("'''")
  const inside = (literal ? text : text.replace(/["\\]/g, '\\$&')).split('\n').join(eol)
  const quote = literal ? "'''" : '"""'
  return `${quote}${eol}${inside}${eol}${quote}`
}

export function writeCodex(text: string, fields: CodexFields): string {
  const values = { ...fields, instructions: fields.instructions.replaceAll('\r\n', '\n').trim() }
  const now = text ? readCodex(text) : null
  if (text && !now) throw unsafe()
  const eol = text ? eolOf(text) : '\n'
  const lines = linesOf(text.replace(BOM, ''))
  const { keys, end } = codexHead(lines)!
  // The reader skips quoted keys, which can alias the bare keys we write.
  if (quotedKeys(keys)) throw unsafe()
  const head = lines.slice(0, end)
  for (const [field, key] of Object.entries(CODEX_KEYS) as [keyof CodexFields, string][]) {
    const value = values[field]
    if (now?.[field] === value) continue
    const line = value ? [`${key} = ${field === 'instructions' ? multiline(value, eol) : JSON.stringify(value)}${eol}`] : []
    const at = codexHead(head)!.keys.get(key)
    if (at) {
      head.splice(at[0], at[1] - at[0], ...line)
      continue
    }
    // A new key goes after the last one, before the blank lines that lead to the first table.
    let k = head.length
    while (k > 0 && blank(head[k - 1])) k--
    if (k > 0 && !head[k - 1].endsWith('\n')) head[k - 1] += eol
    head.splice(k, 0, ...line)
  }
  const out = (BOM.test(text) ? '\uFEFF' : '') + head.join('') + lines.slice(end).join('')
  const back = readCodex(out)
  if (!back || (Object.keys(CODEX_KEYS) as (keyof CodexFields)[]).some((k) => back[k] !== values[k])) throw unsafe()
  return out
}
