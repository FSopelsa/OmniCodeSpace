import test from 'node:test'
import assert from 'node:assert/strict'
import { orbit, project } from '../src/orbits.ts'

test('every project fits the default camera without overlapping another planet', () => {
  for (let count = 1; count <= 30; count++) {
    const points = Array.from({ length: count }, (_, i) => {
      const { radius, angle } = orbit(i, count)
      return project(radius, angle, 0, 0.72, 1)
    })
    for (const [i, p] of points.entries()) {
      assert.ok(p.x > 40 && p.x < 920 && p.y > 40 && p.y < 620)
      for (const q of points.slice(i + 1)) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 27 * (p.scale + q.scale))
    }
  }
})

test('camera rotation swaps near and far depth and zoom scales the projection', () => {
  const front = project(200, Math.PI / 2, 0, 0.72, 1)
  const back = project(200, Math.PI / 2, Math.PI, 0.72, 1)
  assert.ok(front.scale > back.scale && front.y > back.y)
  assert.equal(project(200, Math.PI / 2, 0, 0.72, 2).scale, 2 * front.scale)
})
