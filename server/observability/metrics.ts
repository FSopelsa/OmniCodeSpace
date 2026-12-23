import { evidence, query } from './grafana.ts'
import type { Mapping } from './index.ts'

export const defaults = {
  job: 'job', env: 'environment', status: 'status',
  duration: 'http_server_requests_seconds', cpu: 'process_cpu_seconds_total', memory: 'process_resident_memory_bytes',
}
export type Metrics = Partial<Record<'p50' | 'p95' | 'p99' | 'rps' | 'errors' | 'cpu' | 'memory', number>>
export type RuntimeComparison = {
  from: number; to: number; before: Metrics; after: Metrics; link?: string
}

export function expression(m: Mapping, seconds: number) {
  const { job, env, status, duration, cpu, memory } = { ...defaults, ...m.names }
  const labels = `${job}="${m.service}",${env}="${m.environment}"`
  const window = `[${seconds}s]`
  const latency = (p: number) => `histogram_quantile(${p}, sum by (le) (rate(${duration}_bucket{${labels}}${window}))) * 1000`
  const rps = `sum(rate(${duration}_count{${labels}}${window}))`
  const failed = `sum(rate(${duration}_count{${labels},${status}=~"5.."}${window}))`
  const metrics = {
    p50: latency(0.5), p95: latency(0.95), p99: latency(0.99), rps,
    errors: `100 * (${failed} or 0 * sum(rate(${duration}_count{${labels},${status}!=""}${window}))) / ${rps}`,
    cpu: `100 * sum(rate(${cpu}{${labels}}${window}))`,
    memory: `sum(avg_over_time(${memory}{${labels}}${window})) / 1000000`,
  }
  return Object.entries(metrics).map(([key, expr]) => `label_replace(${expr}, "key", "${key}", "", "")`).join(' or ')
}

export async function compare(m: Mapping, from: number, to: number, get = query): Promise<RuntimeComparison> {
  const expr = expression(m, Math.floor((to - from) / 1000))
  const measure = async (time: number) => {
    const rows = await get(expr, time)
    const result: Metrics = {}
    for (const { metric, value } of rows) {
      const key = metric?.key as keyof Metrics
      if (['p50', 'p95', 'p99', 'rps', 'errors', 'cpu', 'memory'].includes(key) && value?.[1] && Number.isFinite(+value[1])) result[key] = +value[1]
    }
    return result
  }
  const [before, after] = await Promise.all([measure(from), measure(to)])
  return { before, after, from, to, link: m.dashboard && evidence(m.dashboard, from, to) }
}
