export function confirmRunRemoval(worktree: string, remove: () => void, confirm = (message: string) => window.confirm(message)) {
  if (confirm(`Permanently remove this run's folder?\n\n${worktree}\n\nThis also deletes ignored files such as .env. The branch will remain.`)) remove()
}
