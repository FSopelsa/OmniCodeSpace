import assert from 'node:assert/strict'
import { test } from 'node:test'
import { layout, standing, trackNames } from '../src/lanes.ts'

const lanes = (commits: { sha: string; parents: string[] }[]) =>
  Object.fromEntries(layout(commits).placed.map((p) => [p.sha, p.lane]))

test('straight history stays on one lane, oldest on the left', () => {
  const { placed, lanes: total } = layout([
    { sha: 'c', parents: ['b'] },
    { sha: 'b', parents: ['a'] },
    { sha: 'a', parents: [] },
  ])
  assert.equal(total, 1)
  assert.deepEqual(placed.map((p) => [p.sha, p.x]), [['c', 2], ['b', 1], ['a', 0]])
})

test('a merged branch gets its own lane and the first-parent line stays straight', () => {
  const result = lanes([
    { sha: 'm', parents: ['a', 'b'] },
    { sha: 'b', parents: ['r'] },
    { sha: 'a', parents: ['r'] },
    { sha: 'r', parents: [] },
  ])
  assert.deepEqual(result, { m: 0, b: 1, a: 0, r: 0 })
})

test('merge edges are marked and parents outside the window are ignored', () => {
  const { edges } = layout([
    { sha: 'm', parents: ['a', 'b'] },
    { sha: 'b', parents: ['gone'] },
    { sha: 'a', parents: ['gone'] },
  ])
  assert.deepEqual(edges, [
    { from: 'a', to: 'm', merge: false },
    { from: 'b', to: 'm', merge: true },
  ])
})

test('two open branches do not share a lane', () => {
  const result = lanes([
    { sha: 'x', parents: ['r'] },
    { sha: 'y', parents: ['r'] },
    { sha: 'r', parents: [] },
  ])
  assert.notEqual(result.x, result.y)
})

test('a branch reads as ahead, behind or even with main', () => {
  const compared = { base: 'main', branches: { a: { ahead: 3, behind: 2 }, b: { ahead: 1, behind: 0 }, c: { ahead: 0, behind: 4 }, d: { ahead: 0, behind: 0 } } }
  assert.deepEqual(['a', 'b', 'c', 'd', 'main', 'origin/x'].map((b) => standing(compared, b)), ['3 commits ahead of main, 2 behind', '1 commit ahead of main', '4 commits behind main', 'even with main', 'the branch others are counted against', ''])
  assert.equal(standing(undefined, 'a'), '')
})

test('a track is named after the branch whose first parents it follows, not after its lane', () => {
  const commits = [
    { sha: 't', parents: ['s'], refs: ['main'] },
    { sha: 'o', parents: ['s'], refs: ['one'] },
    { sha: 's', parents: ['q', 'u'], refs: ['tag: v1'] },
    { sha: 'u', parents: ['q'], refs: [] },
    { sha: 'q', parents: [], refs: [] },
  ]
  const { placed } = layout(commits)
  const names = trackNames(commits, placed)
  // u reuses the lane that one left, but it is a merged branch whose name is gone.
  assert.equal(lanes(commits).u, lanes(commits).o)
  assert.deepEqual(Object.fromEntries(names), { t: 'main', o: 'one', s: 'main', q: 'main' })
})

test('a branch made from the tip of main leaves main its own name', () => {
  const commits = [
    { sha: 'f', parents: ['m'], refs: ['feature'] },
    { sha: 'm', parents: ['r'], refs: ['main', 'origin/main'] },
    { sha: 'r', parents: [], refs: [] },
  ]
  assert.deepEqual(Object.fromEntries(trackNames(commits, layout(commits).placed)), { f: 'feature', m: 'main', r: 'main' })
})
