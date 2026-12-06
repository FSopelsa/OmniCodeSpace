export function confirmRunRemoval(worktree: string, remove: () => void, confirm = (message: string) => window.confirm(message)) {
  if (confirm(`Permanently remove this run's folder?\n\n${worktree}\n\nThis also deletes ignored files such as .env. The branch will remain.`)) remove()
}

// Keys go to the server one at a time, so a slow request can't let a later key overtake it. A failed send drops that key only.
export function keyQueue(send: (data: string) => Promise<unknown>): (data: string) => void {
  let tail: Promise<unknown> = Promise.resolve()
  return (data) => {
    tail = tail.then(() => send(data)).catch(() => {})
  }
}

// Tab belongs to the agent, so Esc then Tab within a second is the way out of the terminal. The Esc still reaches the agent.
export function focusChord(window = 1000): (key: string, at: number) => 'out' | 'pass' {
  let escAt = -Infinity
  return (key, at) => {
    const out = key === 'Tab' && at - escAt <= window
    escAt = key === 'Escape' ? at : -Infinity
    return out ? 'out' : 'pass'
  }
}
