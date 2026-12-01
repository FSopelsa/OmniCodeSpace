import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { EFFORTS } from './agents.ts'
import type { Run } from './runs.ts'
import { allSessions, type Session } from './sessions.ts'
import { findUsed, type Used } from './used.ts'

export type Rating = {
  stars: number
  at: string
  project: string
  agent: string
  tool: string
  model: string
  effort: string
  tokens: Used['tokens']
  status: string
  started: string
  ended: string
}

const ratingsFile = () => process.env.OMNI_RATINGS ?? join(homedir(), '.omni', 'ratings.json')
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const validStars = (stars: unknown) => typeof stars === 'number' && Number.isInteger(stars) && stars >= 1 && stars <= 5

function validRating(value: unknown): value is Rating {
  if (!object(value) || !validStars(value.stars)) return false
  const { tokens } = value
  return ['at', 'project', 'agent', 'tool', 'model', 'effort', 'status', 'started', 'ended'].every((key) => typeof value[key] === 'string')
    && (tokens === null || (object(tokens) && ['input', 'cached', 'output'].every((key) => typeof tokens[key] === 'number')))
}

export async function readRatings(file = ratingsFile()): Promise<Record<string, Rating>> {
  try {
    const ratings = JSON.parse(await readFile(file, 'utf8'))
    if (object(ratings) && Object.values(ratings).every(validRating)) return ratings as Record<string, Rating>
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
  }
  throw new Error(`The ratings file couldn't be read, so left alone: ${file}`)
}

export function agentKey(run: Run): string {
  const agent = run.agent ?? ''
  if (agent.startsWith('project/')) return `project/${run.repo}/${agent.slice('project/'.length)}`
  if (agent.startsWith('plugin/')) return agent.replace(':', '/')
  return agent
}

// Keep overlapping requests from reading the same ratings before either has saved.
let lastWrite = Promise.resolve()

export async function rateRun(run: Run, stars: number, file = ratingsFile(), sessions: () => Promise<Session[]> = allSessions): Promise<Rating> {
  if (!validStars(stars)) throw new Error('Pick a whole number from 1 to 5 stars.')
  if (!['finished', 'failed', 'stopped'].includes(run.status)) throw new Error('Only an ended run can be rated.')

  const used = run.used ?? findUsed(run, run.ended ? await sessions().catch(() => []) : [])
  const write = lastWrite.then(async () => {
    const ratings = await readRatings(file)
    const rating: Rating = {
      stars, at: new Date().toISOString(), project: run.project, agent: agentKey(run), tool: run.tool,
      model: used.model, effort: EFFORTS.includes(used.effort) ? used.effort : '', tokens: used.tokens,
      status: run.status, started: run.started, ended: run.ended,
    }
    const tmp = `${file}.${randomUUID()}.tmp`
    await mkdir(dirname(file), { recursive: true })
    try {
      await writeFile(tmp, JSON.stringify({ ...ratings, [run.id]: rating }, null, 2))
      await rename(tmp, file)
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => {})
      throw e
    }
    return rating
  })
  lastWrite = write.then(() => {}, () => {})
  return write
}
