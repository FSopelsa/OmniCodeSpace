import type { Run } from './runs.ts'
import { normal, type Session } from './sessions.ts'

export type Used = { model: string; effort: string; tokens: Session['tokens'] | null; from: 'log' | 'asked' | 'none' }

export function findUsed(run: Pick<Run, 'tool' | 'model' | 'effort' | 'started' | 'ended' | 'worktree' | 'repo' | 'check'>, sessions: Session[]): Used {
  const { model = '', effort = '' } = run
  const fallback: Used = { model, effort, tokens: null, from: model || effort ? 'asked' : 'none' }
  if (!run.ended) return fallback

  const started = Date.parse(run.started) - 5000
  const ended = Date.parse(run.ended)
  const folder = run.check ? run.repo : run.worktree
  const matches = sessions.filter((s) => {
    const sameFolder = process.platform === 'win32' ? normal(s.cwd) === normal(folder) : s.cwd === folder
    const first = Date.parse(s.spans[0]?.[0] ?? '')
    return s.tool === run.tool && !s.parent && sameFolder && first >= started && first <= ended
  })
  if (matches.length !== 1) return fallback

  const [session] = matches
  return { model: session.model, effort: session.effort, tokens: session.tokens, from: 'log' }
}
