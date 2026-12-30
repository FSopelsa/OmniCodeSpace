// Rotate the orbital plane about its vertical axis, then tilt it towards the camera.
export function project(radius: number, angle: number, yaw: number, tilt: number, zoom: number) {
  const x = radius * Math.cos(angle + yaw)
  const z = radius * Math.sin(angle + yaw)
  const scale = zoom * 1800 / (1800 - z * Math.cos(tilt))
  return { x: 480 + x * scale, y: 306 + z * Math.sin(tilt) * scale, scale }
}

export function orbit(index: number, count: number) {
  const rings = count <= 5 ? [count] : count <= 12 ? [4, count - 4] : [5, 8, count - 13]
  let slot = index
  for (const [i, size] of rings.entries()) {
    if (slot < size) return { radius: 370 - (rings.length - 1 - i) * 114, angle: (slot + i * 0.35) * 2 * Math.PI / size }
    slot -= size
  }
  throw new RangeError('Orbit index out of bounds')
}
