import assert from 'node:assert/strict'
import { test } from 'node:test'
import { savedCharts, specOf, suggest, titleOf } from '../src/builder.ts'

test('each dataset gets a first chart chosen from its field types', () => {
  assert.deepEqual(suggest('tokens'), { dataset: 'tokens', x: 'day', y: 'uncached', color: 'tool', mark: 'bar' })
  assert.deepEqual(suggest('activity'), { dataset: 'activity', x: 'hour', y: 'weekday', color: 'minutes', mark: 'rect' })
  assert.deepEqual(suggest('commits'), { dataset: 'commits', x: 'week', y: 'commits', color: 'who', mark: 'bar' })
  assert.deepEqual(suggest('tasks'), { dataset: 'tasks', x: 'at', y: 'cost', color: 'state', mark: 'bar' })
  assert.deepEqual(suggest('mcp'), { dataset: 'mcp', x: 'day', y: 'calls', color: 'server', mark: 'bar' })
  assert.equal(titleOf(suggest('tokens')), 'Uncached tokens by day and tool')
  assert.equal(titleOf(suggest('activity')), 'Agent-minutes by hour and day')
  assert.equal(titleOf({ ...suggest('commits'), color: '' }), 'Commits by week')
})

test('bars sum the rows that share an x, and points draw each row', () => {
  const bars = specOf({ ...suggest('tokens'), color: '' })
  assert.equal(bars.encoding.y.aggregate, 'sum')
  assert.deepEqual(bars.encoding.x.timeUnit, { unit: 'yearmonthdate', binned: true })
  assert.ok(!('color' in bars.encoding))
  const points = specOf({ ...suggest('tasks'), mark: 'point' })
  assert.ok(!('aggregate' in points.encoding.y) && !('timeUnit' in points.encoding.x))
  assert.deepEqual(specOf(suggest('activity')).encoding.y.sort, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
})

test('saved charts keep only known datasets, fields and marks', () => {
  const good = { ...suggest('commits'), title: 'Mine' }
  const saved = JSON.stringify([good, { ...good, dataset: 'toString' }, { ...good, x: 'rank' }, { ...good, color: 'constructor' }, { ...good, mark: 'arc' }, { ...good, title: 3 }, null, 'x'])
  assert.deepEqual(savedCharts(saved), [good])
  assert.deepEqual(savedCharts('not json'), [])
  assert.deepEqual(savedCharts('{"a":1}'), [])
  assert.deepEqual(savedCharts(null), [])
})
