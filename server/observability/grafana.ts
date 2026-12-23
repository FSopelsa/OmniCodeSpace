type Credentials = { endpoint?: string; instance?: string; token?: string }

// Consume once, before any child process can inherit the credentials, including across Vite reloads.
const host = globalThis as { omniMetrics?: Credentials }
const credentials = host.omniMetrics ??= {
  endpoint: process.env.OMNI_GRAFANA_ENDPOINT,
  instance: process.env.OMNI_GRAFANA_INSTANCE,
  token: process.env.OMNI_GRAFANA_TOKEN,
}
for (const name of Object.keys(process.env)) if (/^OMNI_GRAFANA_/i.test(name)) delete process.env[name]

export function configured({ endpoint, instance, token }: Credentials = credentials) {
  return Boolean(endpoint && /^https:\/\/[a-z0-9.-]+\.grafana\.net\/api\/prom\/?$/i.test(endpoint)
    && instance && /^\d+$/.test(instance) && token?.trim())
}

export async function query(expression: string, time: number, auth = credentials, request = fetch) {
  if (!configured(auth)) throw new Error('Configure the Grafana Cloud query endpoint, numeric instance ID and read token on the server.')
  let response, body
  try {
    response = await request(auth.endpoint!.replace(/\/$/, '') + '/api/v1/query', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Basic ' + Buffer.from(`${auth.instance}:${auth.token}`).toString('base64') },
      body: new URLSearchParams({ query: expression, time: String(time / 1000) }),
    })
    if (response.ok) body = await response.json()
  } catch (error) {
    throw new Error(error instanceof Error && error.name === 'TimeoutError' ? 'Grafana timed out.' : 'Grafana is unavailable.')
  }
  if (!response.ok) throw new Error(`Grafana returned HTTP ${response.status}.`)
  if (body?.status !== 'success' || body.data?.resultType !== 'vector' || !Array.isArray(body.data.result)) throw new Error('Invalid Grafana query response.')
  return body.data.result as { metric: Record<string, string>; value: [number, string] }[]
}

export function evidence(dashboard: string, from: number, to: number) {
  const url = new URL(dashboard)
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.grafana.net') || url.username || url.password || !url.pathname.startsWith('/d/')) throw new Error('Use a Grafana Cloud dashboard link.')
  url.searchParams.set('from', String(from))
  url.searchParams.set('to', String(to))
  return url.href
}
