import assert from 'node:assert/strict'
import { test } from 'node:test'
import { confirmRunRemoval, focusChord, keyQueue } from '../src/run-actions.ts'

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
  let last!: () => void
  const done = new Promise<void>((r) => (last = r))
  const queue = keyQueue(async (data) => {
    if (data === 'a') await new Promise((r) => setTimeout(r, 30))
    sent.push(data)
    if (data === 'c') last()
  })
  queue('a')
  queue('b')
  queue('c')
  await done
  assert.deepEqual(sent, ['a', 'b', 'c'])
})

test('a failed send does not stop later keys', async () => {
  const sent: string[] = []
  let last!: () => void
  const done = new Promise<void>((r) => (last = r))
  const queue = keyQueue(async (data) => {
    if (data === 'a') throw new Error('down')
    sent.push(data)
    last()
  })
  queue('a')
  queue('b')
  await done
  assert.deepEqual(sent, ['b'])
})

test('Esc then Tab leaves the terminal, a plain Tab goes to the agent', () => {
  const chord = focusChord()
  assert.equal(chord('Tab', 0), 'pass')
  assert.equal(chord('Escape', 100), 'pass')
  assert.equal(chord('Tab', 600), 'out')
  assert.equal(chord('Tab', 700), 'pass')
  chord('Escape', 2000)
  assert.equal(chord('a', 2100), 'pass')
  assert.equal(chord('Tab', 2200), 'pass')
  chord('Escape', 3000)
  assert.equal(chord('Tab', 4500), 'pass')
})
