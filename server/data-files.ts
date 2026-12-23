import { lstat, open, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Dataset } from '../src/builder.ts'
import { parseCsv } from './band.ts'
import { hash, safe } from './git.ts'

const MB = 1024 * 1024
type Row = Record<string, string | number | null>
type FileData = Dataset & { rows: Row[] }

function records(name: string, text: string): Record<string, unknown>[] {
  if (/\.csv$/i.test(name)) {
    const [names, ...rows] = parseCsv(text, true)
    if (!names || names.length > 32 || new Set(names).size !== names.length) throw new Error('Use a header with up to 32 distinct column names.')
    return rows.map((row) => {
      if (row.length !== names.length) throw new Error('A row does not match the CSV header.')
      return Object.fromEntries(names.map((key, i) => [key, row[i]]))
    })
  }
  try {
    return /\.jsonl$/i.test(name) ? text.split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line)) : JSON.parse(text)
  } catch {
    throw new Error('Invalid JSON. Use an array of objects or one object per JSONL line.')
  }
}

function dataset(label: string, text: string): FileData {
  const data = records(label, text.replace(/^\uFEFF/, ''))
  if (!Array.isArray(data) || !data.length || data.length > 2000) throw new Error('Use 1 to 2,000 rows.')
  const columns = new Set<string>()
  for (const row of data) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Each row must be an object.')
    for (const [name, value] of Object.entries(row)) {
      columns.add(name)
      if (!name.trim() || name.length > 100 || columns.size > 32) throw new Error('Use up to 32 named columns, each up to 100 characters.')
      if (value !== null && typeof value === 'object') throw new Error('Use flat rows without nested objects or arrays.')
    }
  }
  if (!columns.size) throw new Error('No columns found.')
  const fields: Dataset['fields'] = {}
  const rows: Row[] = data.map(() => ({}))
  for (const name of columns) {
    // Keep headings as labels. Vega treats dots and brackets in field names as paths.
    const key = 'f' + hash(name).slice(0, 16)
    const values = data.map((row) => Object.hasOwn(row, name) ? row[name] : null)
    const known = values.filter((v) => v != null && v !== '')
    const numeric = known.length && known.every((v) => (typeof v === 'number' || typeof v === 'string' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(v)) && Number.isFinite(Number(v)))
    const date = known.length && known.every((v) => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v))
    fields[key] = { label: name, type: numeric ? 'quantitative' : date ? 'temporal' : 'nominal' }
    values.forEach((v, i) => {
      rows[i][key] = v == null || v === '' ? null : numeric ? Number(v) : date ? Date.parse(v + 'T00:00:00') : String(v)
    })
  }
  if (Object.values(fields).every((f) => f.type === 'quantitative')) {
    fields.row = { label: 'Row', type: 'ordinal' }
    rows.forEach((row, i) => { row.row = i + 1 })
  } else if (!Object.values(fields).some((f) => f.type === 'quantitative')) {
    fields.count = { label: 'Rows', type: 'quantitative' }
    rows.forEach((row) => { row.count = 1 })
  }
  return { label, fields, rows }
}

export async function readDataFiles(home = homedir()) {
  const files: Record<string, FileData> = {}
  const warnings: string[] = []
  const dir = join(home, '.omni', 'data')
  let names: string[]
  try {
    for (const path of [join(home, '.omni'), dir]) {
      if (!(await lstat(path)).isDirectory()) throw new Error()
    }
    names = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && /\.(csv|jsonl?)$/i.test(e.name)).map((e) => e.name).sort()
  } catch (e: any) {
    if (e.code !== 'ENOENT') warnings.push('Could not read ~/.omni/data. Use a regular folder.')
    return { files, warnings }
  }
  if (names.length > 12) warnings.push('Only the first 12 data files in name order are loaded.')
  let remaining = 4 * MB
  for (const name of names.slice(0, 12)) {
    try {
      const file = await open(safe(home, join('.omni', 'data', name)), 'r')
      let text: string
      try {
        const { size } = await file.stat()
        if (size > MB || size > remaining) {
          warnings.push(name + ' exceeds the 1 MiB file limit or 4 MiB total limit.')
          continue
        }
        remaining -= size
        const buffer = Buffer.alloc(size + 1)
        if ((await file.read(buffer)).bytesRead !== size) throw new Error()
        text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size))
      } finally { await file.close() }
      try { files['file:' + name] = dataset(name, text) }
      catch (e) { warnings.push(name + ' — ' + (e as Error).message) }
    } catch { warnings.push(name + ' could not be read as a UTF-8 file.') }
  }
  return { files, warnings }
}
