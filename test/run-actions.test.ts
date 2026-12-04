import assert from 'node:assert/strict'
import { test } from 'node:test'
import { confirmRunRemoval } from '../src/run-actions.ts'

test('removing a run folder warns about ignored files and requires confirmation', (t) => {
  const worktree = 'C:/Work/Shop.worktrees/omni-fix'
  const remove = t.mock.fn()

  confirmRunRemoval(worktree, remove, (message) => {
    assert.ok(message.includes(worktree))
    assert.match(message, /deletes ignored files such as \.env/)
    return false
  })
  assert.equal(remove.mock.callCount(), 0)

  confirmRunRemoval(worktree, remove, () => true)
  assert.equal(remove.mock.callCount(), 1)
})
