import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Device } from '../server/devices.ts'
import { deviceStanding, otherStanding } from '../src/devices.ts'

const device = (behind: number | null, unpushed: number): Device => ({
  name: 'Laptop', self: false, target: 'origin/main', behind, missing: [], others: [],
  report: { id: 'x', branch: 'main', head: 'a'.repeat(40), base: 'a'.repeat(40), unpushed, event: 'app', at: '2026-12-28T10:00:00Z' },
})

test('a device says how it stands against GitHub', () => {
  assert.equal(deviceStanding(device(0, 0)), 'Up to date with GitHub')
  assert.equal(deviceStanding(device(5, 0)), '5 behind GitHub')
  assert.equal(deviceStanding(device(0, 2)), '2 commits not pushed')
  assert.equal(deviceStanding(device(0, 1)), '1 commit not pushed')
  assert.equal(deviceStanding(device(5, 2)), '5 behind GitHub, 2 commits not pushed')
  assert.equal(deviceStanding(device(null, 0)), 'Unknown until the next fetch')
})

test('a device says how it stands against another device', () => {
  assert.equal(otherStanding({ name: 'Desktop', behind: 0, unpushed: 2 }), 'Has everything Desktop has')
  assert.equal(otherStanding({ name: 'Desktop', behind: 7, unpushed: 0 }), '7 behind Desktop')
  assert.equal(otherStanding({ name: 'Desktop', behind: 7, unpushed: 2 }), '7 behind Desktop (Desktop has 2 not pushed)')
  assert.equal(otherStanding({ name: 'Desktop', behind: null, unpushed: 0 }), 'Unknown against Desktop until the next fetch')
})
