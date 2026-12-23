import { getRun, loadRuns, recordVerification } from '../runs.ts'
import { definition } from './benchmarks.ts'
import { resultRevision } from './changes.ts'
import { configured } from './grafana.ts'
import { read, type Mapping } from './index.ts'
import { editIncident, inspect, investigate, newIncident, verify, type Investigation } from './investigations.ts'

type Rule = {
  environment: string; model: string; threshold: number; cooldown: number; budget: number
  limit: number; remaining: number; last?: number; status: string
}
type Poller = { rule: Rule; timer: NodeJS.Timeout }
const local = globalThis as { omniPollers?: Map<string, Poller>; omniInvestigating?: Set<string> }
const pollers = local.omniPollers ??= new Map()
const active = local.omniInvestigating ??= new Set<string>()
export const ruleFor = (dir: string) => pollers.get(dir)?.rule

export function approvedRule(input: any, environment: string): Rule {
  const { approved, model, threshold, cooldown, budget, limit, remaining } = input
  if (approved !== true || typeof model !== 'string' || !/^[\w][\w.:/-]{0,100}$/.test(model) ||
    ![threshold, cooldown, budget].every(n => Number.isFinite(n) && n > 0) || cooldown < 1 ||
    ![limit, remaining].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('Approve a model, positive P95 threshold, cooldown, budget and launch limits.')
  return { environment, model, threshold, cooldown, budget, limit, remaining, status: 'Waiting for a regression' }
}

export function eligible(rule: Rule, items: Investigation[], id: string, count: number, now: number) {
  return rule.remaining > 0 && count < rule.limit && !items.some(i => i.deployment === id) &&
    !items.some(i => i.automatic && i.at + rule.cooldown * 60000 > now)
}

export async function automate(repo: string, dir: string, api: string, selected: Mapping, input: any) {
  const previous = pollers.get(dir)
  if (input.enabled === false) {
    if (previous) clearInterval(previous.timer)
    pollers.delete(dir)
    return { message: 'Automation off. No further steps will start.' }
  }
  const rule = approvedRule(input, selected.environment)
  if (!configured()) throw new Error('Connect Grafana before enabling automation.')
  const controls = (await definition(repo, input.base)).controls
  const enabled = () => ruleFor(dir) === rule
  async function poll() {
    if (!enabled() || active.has(dir) || !rule.remaining) return
    const history = read(dir)
    const now = Date.now()
    const deployment = history.deployments?.filter(d => d.environment === rule.environment && d.at < now).sort((a, b) => b.at - a.at)[0]
    rule.last = now
    if (!deployment || deployment.at > now - 60000 || deployment.at < now - 3600000 || (deployment.until && deployment.until <= now)) {
      rule.status = 'Waiting for a deployment between 1 and 60 minutes old'
      return
    }
    if (!eligible(rule, history.investigations ?? [], deployment.id, active.size, now)) return
    active.add(dir)
    let item: Investigation | undefined
    try {
      const current = history.config.mappings.find(m => m.environment === selected.environment)
      if (JSON.stringify(current) !== JSON.stringify(selected)) throw new Error('Mapping changed. Enable automation again.')
      const evidence = await inspect(repo, dir, selected, deployment.id)
      const { before, after } = evidence.get_runtime_metrics
      if (!before.p95 || after.p95 == null || (after.p95 - before.p95) * 100 / before.p95 < rule.threshold) {
        rule.status = 'No qualifying P95 regression'
        return
      }
      if ((await definition(repo, deployment.revision)).controls !== controls) throw new Error('The approved harness or environment changed.')
      if (!enabled() || !eligible(rule, read(dir).investigations ?? [], deployment.id, active.size - 1, Date.now())) return
      item = newIncident(dir, selected, deployment.id, deployment.revision, true)
      rule.remaining--
      rule.status = 'Investigating'
      const options = { tool: 'Claude Code' as const, model: rule.model, budget: rule.budget / 2 }
      const review = await investigate(repo, dir, api, item, evidence, options)
      item.review = review.id
      if (!enabled()) throw new Error('Automation disabled.')
      if (!review.cost || review.cost.usd > options.budget) throw new Error('Review cost unknown or over budget.')
      const fix = await investigate(repo, dir, api, item, evidence, options, true)
      item.candidate = fix.id
      if (!enabled()) throw new Error('Automation disabled.')
      await verify(repo, dir, item)
      rule.status = 'See Investigations for results'
    } catch (e) {
      rule.status = (e as Error).message
      if (item) editIncident(dir, item.id, { state: 'Stopped', failure: rule.status })
    } finally { active.delete(dir) }
  }
  const tick = () => void poll().catch(() => { rule.status = 'Unable to read investigation history.' })
  if (previous) clearInterval(previous.timer)
  pollers.set(dir, { rule, timer: setInterval(tick, 60000).unref() })
  tick()
  return { message: 'Automation enabled for this server session.' }
}

export async function reviewCandidate(repo: string, dir: string, item: Investigation, approval?: string) {
  if (!item.verified || !item.candidate) throw new Error('Only a verified candidate can be reviewed.')
  await loadRuns([repo])
  const run = getRun(item.candidate)
  if (run.repo !== repo || run.investigation !== item.id || run.result !== item.verified ||
    await resultRevision(run.worktree).catch(() => '') !== item.verified) {
    const state = 'Candidate changed. Verification and approval expired.'
    if (approval != null) {
      editIncident(dir, item.id, { verified: undefined, approved: undefined, state })
      if (run.repo === repo && run.investigation === item.id) recordVerification(run.id, state)
    }
    throw new Error(state)
  }
  if (approval != null) {
    if (approval !== item.verified) throw new Error('Review the current revision first.')
    editIncident(dir, item.id, { approved: approval, state: 'Reviewed · manual merge only' })
  }
}
