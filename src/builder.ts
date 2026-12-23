import { DAYS } from './datasets.ts'

// "Make your own chart" in the Data tab: the fields each dataset offers, a first chart chosen from their types, and the Vega-Lite spec for a pick.
// A saved chart is a pick, not a spec, so every spec Vega draws is still built here.

type FieldType = 'temporal' | 'quantitative' | 'nominal' | 'ordinal'
// unit bins a time to a day or week. binned says the rows are already one per day or week, so Vega only draws the band.
type Field = { label: string; type: FieldType; sort?: string[]; unit?: { unit: string; binned?: boolean } }
export type Dataset = { label: string; fields: Record<string, Field> }

const day = { unit: 'yearmonthdate', binned: true }
export const DATASETS: Record<string, Dataset> = {
  tokens: { label: 'Tokens per day', fields: {
    day: { label: 'Day', type: 'temporal', unit: day },
    uncached: { label: 'Uncached tokens', type: 'quantitative' },
    cached: { label: 'Tokens from cache', type: 'quantitative' },
    tool: { label: 'Tool', type: 'nominal' },
  } },
  activity: { label: 'Agent-minutes per hour of the week', fields: {
    hour: { label: 'Hour', type: 'ordinal' },
    weekday: { label: 'Day', type: 'ordinal', sort: DAYS },
    minutes: { label: 'Agent-minutes', type: 'quantitative' },
  } },
  commits: { label: 'Commits per week', fields: {
    week: { label: 'Week', type: 'temporal', unit: { unit: 'yearweek', binned: true } },
    commits: { label: 'Commits', type: 'quantitative' },
    who: { label: 'Agent', type: 'nominal' },
  } },
  mcp: { label: 'MCP tool health', fields: {
    day: { label: 'Day', type: 'temporal', unit: day },
    server: { label: 'MCP server', type: 'nominal' },
    tool: { label: 'Tool', type: 'nominal' },
    client: { label: 'Client', type: 'nominal' },
    calls: { label: 'Calls', type: 'quantitative' },
    failures: { label: 'Failures', type: 'quantitative' },
    ms: { label: 'Recorded time (ms)', type: 'quantitative' },
    timed: { label: 'Timed calls', type: 'quantitative' },
  } },
  tasks: { label: 'ponytail tasks', fields: {
    at: { label: 'Day started', type: 'temporal', unit: { unit: 'yearmonthdate' } },
    cost: { label: 'Cost, USD', type: 'quantitative' },
    minutes: { label: 'Agent-minutes', type: 'quantitative' },
    turns: { label: 'Turns', type: 'quantitative' },
    tokens: { label: 'Tokens', type: 'quantitative' },
    reuse: { label: 'Reuse %', type: 'quantitative' },
    state: { label: 'Test result', type: 'nominal' },
  } },
}

export const MARKS = ['bar', 'line', 'area', 'point', 'rect']
// color '' is no colour channel.
export type Pick = { dataset: string; x: string; y: string; color: string; mark: string }
export type Saved = Pick & { title: string }

// Time along x with a number up and the first category as colour; two orderings and a number make a heatmap.
export function suggest(dataset: string, datasets = DATASETS): Pick {
  const fields = Object.entries(datasets[dataset].fields)
  const of = (type: FieldType) => fields.filter(([, f]) => f.type === type).map(([key]) => key)
  const [time, ordinal, number, category] = [of('temporal')[0], of('ordinal'), of('quantitative'), of('nominal')]
  if (time) return { dataset, x: time, y: number[0], color: category[0] ?? '', mark: 'bar' }
  if (ordinal.length > 1) return { dataset, x: ordinal[0], y: ordinal[1], color: number[0] ?? '', mark: 'rect' }
  return { dataset, x: category[0] ?? ordinal[0], y: number[0], color: '', mark: 'bar' }
}

// A heatmap's subject is its colour, as in "Agent-minutes by hour and day".
export const titleOf = (p: Pick, datasets = DATASETS) => {
  const name = (key: string) => datasets[p.dataset].fields[key].label
  const [what, ...by] = p.mark === 'rect' && p.color ? [p.color, p.x, p.y] : [p.y, p.x, p.color].filter(Boolean)
  return `${name(what)} by ${by.map((key) => name(key).toLowerCase()).join(' and ')}`
}

export function specOf(p: Pick, datasets = DATASETS) {
  const { fields } = datasets[p.dataset]
  // Bars, lines and areas add up the rows that share an x, so they stack or sum rather than draw over each other.
  const sum = p.mark !== 'point'
  const channel = (key: string, across = false) => {
    const f = fields[key]
    return {
      field: key, type: f.type, title: f.label,
      ...(f.sort && { sort: f.sort }),
      // Dates read as on the charts above, rather than as week numbers.
      ...(across && f.type === 'temporal' && { axis: { format: '%d %b', grid: false } }),
      ...(f.unit && p.mark !== 'point' && { timeUnit: f.unit }),
      ...(sum && f.type === 'quantitative' && { aggregate: 'sum' }),
    }
  }
  return {
    // A fixed height, since a step height inside the fit-x autosize makes Vega-Lite warn on every draw.
    width: 'container', height: 220,
    mark: { type: p.mark, tooltip: true },
    encoding: { x: channel(p.x, true), y: channel(p.y), ...(p.color && { color: channel(p.color) }) },
  }
}

export function available(p: Pick, datasets: Record<string, Dataset>) {
  if (!Object.hasOwn(datasets, p.dataset)) return false
  const fields = datasets[p.dataset].fields
  return [p.x, p.y, ...(p.color ? [p.color] : [])].every((key) => Object.hasOwn(fields, key))
}

// Missing files may return. Keep their picks, but never render them until every field is available.
export function savedCharts(text: string | null, datasets = DATASETS): Saved[] {
  let list: unknown
  try { list = JSON.parse(text ?? '[]') } catch { return [] }
  if (!Array.isArray(list)) return []
  return list.filter((c): c is Saved => {
    if (![c?.dataset, c?.title, c?.x, c?.y, c?.color].every((v) => typeof v === 'string') || !MARKS.includes(c.mark)) return false
    return available(c, datasets) || c.dataset.startsWith('file:')
  })
}
