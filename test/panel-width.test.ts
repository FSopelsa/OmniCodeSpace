import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampPanel } from '../src/panel-width.ts'

test('clampPanel keeps the width inside the limits', () => {
  assert.equal(clampPanel(100, 1400), 360)
  assert.equal(clampPanel(5000, 1400), 1080)
  assert.equal(clampPanel(500.4, 1400), 500)
  assert.equal(clampPanel(NaN, 1400), 360)
})
