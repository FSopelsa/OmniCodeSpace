import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codingRanking } from '../src/coding-agents.ts'

test('coding leaderboard ranks by index and keeps all Astra efforts at their original ranks when filtered', () => {
  const all = codingRanking('')
  assert.equal(all.length, 38)
  assert.ok(all.every((row, i) => row.total >= row.cached + row.output && (!i || all[i - 1].score >= row.score)))
  const astra = codingRanking('gpt-6.3-astra')
  assert.deepEqual(astra.map(row => row.total), [6577385, 3492591, 2098358, 897324, 354656])
  assert.ok(astra.every(row => row.agent === 'Codex' && all[row.rank - 1] === row))
})
