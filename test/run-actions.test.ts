import assert from 'node:assert/strict'
import { test } from 'node:test'
import { confirmRunRemoval, keyQueue } from '../src/run-actions.ts'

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

test('keys are sent in order even when an earlier send is slow', async () => {
  const sent: string[] = []
  const queue = keyQueue(async (data) => {
    if (data === 'a') await new Promise((r) => setTimeout(r, 30))
    sent.push(data)
  })
  queue('a')
  queue('b')
  queue('c')
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(sent, ['a', 'b', 'c'])
})

test('a failed send does not stop later keys', async () => {
  const sent: string[] = []
  const queue = keyQueue(async (data) => {
    if (data === 'a') throw new Error('down')
    sent.push(data)
  })
  queue('a')
  queue('b')
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(sent, ['b'])
})
