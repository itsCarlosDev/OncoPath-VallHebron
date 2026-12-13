// VH-HOSPITAL-GENERAL-ACCURACY: geometría del HG derivada del CAD 3D del Ajuntament de Barcelona (CC BY 4.0).
// Comprueba el GLB versionado (marco del modelo vh2.glb) y la selección reversible CAD/OSM. Sin datos de pacientes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { hgSourceFromUrl, isHospitalGeneral } from '../../web/src/components/hospital3d/hgCadSource.ts'

const glb = readFileSync(new URL('../../web/public/models/vall-hebron/hg-cad-bcn.glb', import.meta.url))

function readGlb(buf: Buffer) {
  assert.equal(buf.readUInt32LE(0), 0x46546c67, 'cabecera glTF')
  const jsonLength = buf.readUInt32LE(12)
  const json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString('utf8'))
  const bin = buf.subarray(20 + jsonLength + 8)
  const accessor = (i: number) => {
    const a = json.accessors[i]
    const view = json.bufferViews[a.bufferView]
    const offset = (view.byteOffset ?? 0) + (a.byteOffset ?? 0)
    const comps = a.type === 'VEC3' ? 3 : 1
    const out: number[] = []
    for (let k = 0; k < a.count * comps; k++) {
      out.push(a.componentType === 5126 ? bin.readFloatLE(offset + k * 4) : a.componentType === 5125 ? bin.readUInt32LE(offset + k * 4) : bin.readUInt16LE(offset + k * 2))
    }
    return { a, out }
  }
  const prim = json.meshes[0].primitives[0]
  return { json, positions: accessor(prim.attributes.POSITION), indices: accessor(prim.indices).out }
}

test('GLB del CAD: una malla triangulada, sin índices fuera de rango ni triángulos degenerados', () => {
  const { json, positions, indices } = readGlb(glb)
  assert.equal(json.meshes.length, 1)
  assert.equal(indices.length / 3, 4656)
  const n = positions.out.length / 3
  const p = (i: number) => [positions.out[i * 3], positions.out[i * 3 + 1], positions.out[i * 3 + 2]]
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]].map((i) => (assert.ok(i < n), p(i)))
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
    assert.ok(area > 1e-6, `triángulo ${t / 3} degenerado`)
  }
})

test('GLB del CAD: en el marco del modelo, sobre la huella del HG y con sus alturas reales', () => {
  const { positions } = readGlb(glb)
  const [min, max] = [positions.a.min as number[], positions.a.max as number[]]
  // Base alineada con la del HG en vh2.glb (178,3) y altura total del CAD (≈ 57 m frente a 44 m en vh2).
  assert.ok(Math.abs(min[1] - 178.3) < 0.2, `base ${min[1]}`)
  assert.ok(max[1] - min[1] > 50 && max[1] - min[1] < 62, `altura ${max[1] - min[1]}`)
  // Rótulo/centroide del HG en el modelo: (-10, 145). La malla lo envuelve y no se extiende más de ~250 m.
  assert.ok(min[0] < -10 && max[0] > -10 && min[2] < 145 && max[2] > 145)
  assert.ok(max[0] - min[0] < 250 && max[2] - min[2] < 250)
})

test('selección reversible: CAD por defecto, ?hg=osm vuelve a vh2.glb; solo se oculta el Hospital General', () => {
  assert.equal(hgSourceFromUrl(''), 'cad')
  assert.equal(hgSourceFromUrl('?hg=osm'), 'osm')
  assert.equal(hgSourceFromUrl('?future=1&hg=cad'), 'cad')
  assert.ok(isHospitalGeneral({ name: "1- Hospital General Vall d'Hebron" }))
  assert.ok(!isHospitalGeneral({ name: "2- HOSPITAL INFANTIL / 3- HOSPITAL DE LA DONA" }))
  assert.ok(!isHospitalGeneral({ name: '17- Mòdul C (Consultes Externes) Vall d\'Hebron' }))
  assert.ok(!isHospitalGeneral({}))
})
