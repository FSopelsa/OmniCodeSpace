import http from 'k6/http'
import { Trend, Rate } from 'k6/metrics'

const latency = new Trend('latency', true)
const errors = new Rate('errors')
const target = 'http://127.0.0.1:' + __ENV.PORT + '/'
export const options = {
  maxRedirects: 0,
  scenarios: { measure: { executor: 'constant-arrival-rate', rate: 10, timeUnit: '1s', duration: '2s', preAllocatedVUs: 10 } },
}

export function setup() {
  for (let i = 0; i < 5; i++) if (http.get(target, { timeout: '2s' }).status !== 200) throw new Error('Warm-up failed')
}

export default function () {
  const response = http.get(target, { timeout: '2s' })
  latency.add(response.timings.duration)
  errors.add(response.status !== 200)
}

export function handleSummary({ metrics }) {
  return { stdout: JSON.stringify({
    p95: metrics.latency.values['p(95)'], errors: metrics.errors.values.rate,
    rps: metrics.iterations.values.rate, count: metrics.iterations.values.count,
    dropped: metrics.dropped_iterations?.values.count ?? 0,
  }) }
}
