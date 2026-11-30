// Claude Code runs this on every prompt, permission prompt and turn end, so it imports no app code and starts fast.
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

// agent is set inside a subagent, whose own log shows when its prompt gets answered.
export type Event = { time: string; session: string; event: string; type?: string; agent?: string }

export const EVENT_SCRIPT = join(import.meta.dirname, 'event.ts').replaceAll('\\', '/')

// Where a chat in this folder logs its events: the repo's shared .git folder, so all its worktrees use one file, or ~/.omni outside a repo.
export function eventsFile(cwd: string, home = homedir()) {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    const dotGit = join(dir, '.git')
    if (existsSync(dotGit)) return join(commonDir(dotGit), 'omni', 'events.jsonl')
    if (dirname(dir) === dir) return join(home, '.omni', 'events.jsonl')
  }
}

// A linked worktree's .git file points at <common>/worktrees/<name>, whose commondir file points back. A submodule's has no commondir.
function commonDir(dotGit: string) {
  if (statSync(dotGit).isDirectory()) return dotGit
  const target = /^gitdir: (.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1].trim()
  if (!target) throw new Error(`${dotGit} names no gitdir`)
  const gitdir = resolve(dirname(dotGit), target)
  // A worktree of a moved repo still names the old path. Writing there would recreate a broken repo folder.
  if (!existsSync(gitdir)) throw new Error(`${dotGit} points at a missing ${gitdir}`)
  const common = join(gitdir, 'commondir')
  return existsSync(common) ? resolve(gitdir, readFileSync(common, 'utf8').trim()) : gitdir
}

if (import.meta.main) {
  try {
    let text = ''
    for await (const chunk of process.stdin) text += chunk
    const input = JSON.parse(text.replace(/^﻿/, ''))
    if (input.session_id && input.hook_event_name) {
      // Only times and names: the input also carries prompts and messages, which stay out of the file.
      // The process start, not now: Node takes about 150 ms to start, and two hooks fired together must keep their order.
      const event: Event = { time: new Date(performance.timeOrigin).toISOString(), session: input.session_id, event: input.hook_event_name, ...(input.notification_type ? { type: input.notification_type } : {}), ...(input.agent_id ? { agent: input.agent_id } : {}) }
      const file = eventsFile(input.cwd ?? process.cwd())
      mkdirSync(dirname(file), { recursive: true })
      appendFileSync(file, `${JSON.stringify(event)}\n`)
    }
  } catch {
    // A lost event only costs a lamp guess. The chat must never see an error from here.
  }
}
