// El campus generado desde el CAD municipal está en el mismo marco que el recorrido del paciente. Sin datos de pacientes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { GEO_ANCHORS } from '../../web/src/components/hospital3d/journey3d.ts'
import { readGlbChunks } from '../../web/src/components/hospital3d/metadata.ts'

const file = readFileSync(new URL('../../web/public/models/campus-cad/campus.glb', import.meta.url))
const chunks = readGlbChunks(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength))!
const json = chunks.json as unknown as {
  asset: { copyright: string }
  meshes: { extras: { buildings: { name?: string }[] } }[]
  bufferViews: { byteOffset: number; byteLength: number }[]
}
const floats = (view: number) => {
  const { byteOffset, byteLength } = json.bufferViews[view]
  return new Float32Array(chunks.bin.slice(byteOffset, byteOffset + byteLength).buffer)
}
const positions = floats(0)
const ids = floats(1)
const buildings = json.meshes[0].extras.buildings

const centroid = (number: string) => {
  let x = 0, z = 0, n = 0
  for (let i = 0; i < ids.length; i++) {
    if (!buildings[ids[i]].name?.startsWith(`${number}- `)) continue
    x += positions[i * 3]
    z += positions[i * 3 + 2]
    n += 1
  }
  return n ? { x: x / n, z: z / n } : null
}

test('atribuye las fuentes y se limita al radio del campus', () => {
  assert.match(json.asset.copyright, /Ajuntament de Barcelona \(CC BY 4\.0\).*OpenStreetMap/)
  assert.ok(buildings.length > 1000)
  for (let i = 0; i < positions.length; i += 3) assert.ok(Math.hypot(positions[i], positions[i + 2]) < 900)
})

test('los edificios numerados caen donde los espera el recorrido (error mediano < 15 m, máximo < 45 m)', () => {
  const errors = GEO_ANCHORS.flatMap(([number, , , x, z]) => {
    const c = centroid(number)
    return c ? [Math.hypot(c.x - x, c.z - z)] : []
  }).sort((a, b) => a - b)
  assert.ok(errors.length >= 10, `solo ${errors.length} anclas rotuladas`)
  assert.ok(errors[Math.floor(errors.length / 2)] < 15, `mediana ${errors[Math.floor(errors.length / 2)]}`)
  assert.ok(errors.at(-1)! < 45, `máximo ${errors.at(-1)}`)
})
