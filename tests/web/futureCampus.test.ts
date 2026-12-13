// VH-3D-FUTURE-CAMPUS: volumetría conceptual del nuevo edificio ambulatorio (TO-BE). Lógica pura, sin datos de pacientes.
import assert from 'node:assert/strict'
import test from 'node:test'
import paths from '../../web/src/lib/campus/campusPaths.json' with { type: 'json' }
import type { CampusGraphData } from '../../web/src/lib/campus/campusRouting.ts'
import { CAMPUS_BUILDINGS } from '../../web/src/lib/campusBuildings.ts'
import { lonLatToModel } from '../../web/src/components/hospital3d/journey3d.ts'
import type { XZ } from '../../web/src/components/hospital3d/journey3d.ts'
import {
  SITE_REFERENCES, TEIXONERA_INFO, TEIXONERA_MASSING, TEIXONERA_SITE, insideTeixonera, teixoneraConceptualArea, teixoneraFootprint,
  teixoneraHeight, teixoneraViewAzimuth,
} from '../../web/src/components/hospital3d/futureCampus.ts'

/** Eje OSM de la Ronda de Dalt (B-20) verificado: superficie frente al HG y tramos en túnel hacia la Teixonera. */
const RONDA: XZ[] = [
  [2.143434, 41.427279], [2.142657, 41.425631], [2.142309, 41.424894], [2.142074, 41.424457], [2.141907, 41.424189], [2.141432, 41.423253],
].map(([lng, lat]) => lonLatToModel(lng, lat))
/** «Cobertura de la Ronda de Dalt» (OSM way 1525633768). */
const COBERTURA: XZ[] = [
  [41.424715, 2.142109], [41.424720, 2.142196], [41.424678, 2.142317], [41.424637, 2.142382], [41.424531, 2.142380], [41.424391, 2.142264],
  [41.424404, 2.142199], [41.424319, 2.142196], [41.424189, 2.142077], [41.424199, 2.142022], [41.424119, 2.142015], [41.423958, 2.141872],
  [41.423983, 2.141764], [41.424145, 2.141890], [41.424241, 2.141873], [41.424371, 2.141987], [41.424463, 2.141999], [41.424543, 2.142075],
  [41.424608, 2.142105], [41.424683, 2.142099],
].map(([lat, lng]) => lonLatToModel(lng, lat))

const segDist = (p: XZ, a: XZ, b: XZ) => {
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / ((b.x - a.x) ** 2 + (b.z - a.z) ** 2)))
  return Math.hypot(p.x - (a.x + t * (b.x - a.x)), p.z - (a.z + t * (b.z - a.z)))
}
const segments = RONDA.slice(1).map((b, i) => [RONDA[i], b] as const)
const nearest = (p: XZ) => segments.reduce((best, s) => (segDist(p, ...s) < segDist(p, ...best) ? s : best))
const side = (p: XZ) => {
  const [a, b] = nearest(p)
  return Math.sign((b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x))
}
const insidePolygon = (p: XZ, ring: XZ[]) => {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    if ((ring[i].z > p.z) !== (ring[j].z > p.z) && p.x < ((ring[j].x - ring[i].x) * (p.z - ring[i].z)) / (ring[j].z - ring[i].z) + ring[i].x) inside = !inside
  }
  return inside
}
/** Puntos de muestreo de la huella (esquinas y rejilla interior). */
function footprintSamples(): XZ[] {
  const f = teixoneraFootprint()
  const out: XZ[] = [...f]
  for (let u = 0; u <= 1; u += 0.1) for (let v = 0; v <= 1; v += 0.25) {
    const a = { x: f[0].x + (f[1].x - f[0].x) * u, z: f[0].z + (f[1].z - f[0].z) * u }
    const b = { x: f[3].x + (f[2].x - f[3].x) * u, z: f[3].z + (f[2].z - f[3].z) * u }
    out.push({ x: a.x + (b.x - a.x) * v, z: a.z + (b.z - a.z) * v })
  }
  return out
}

test('cifras oficiales: 46.210 m² y 10 plantas; la volumetría conceptual se ajusta a ±3 %', () => {
  assert.equal(TEIXONERA_INFO.areaM2, 46_210)
  assert.equal(TEIXONERA_INFO.floors, 10)
  assert.equal(TEIXONERA_MASSING.podiumFloors + TEIXONERA_MASSING.upperFloors, TEIXONERA_INFO.floors)
  assert.ok(Math.abs(teixoneraConceptualArea() / TEIXONERA_INFO.areaM2 - 1) < 0.03)
  assert.ok(teixoneraHeight() > 30 && teixoneraHeight() < 50)
})

test('emplazamiento: junto al Mercat (< 160 m) y al otro lado de la Ronda respecto al Hospital General', () => {
  const { center } = TEIXONERA_SITE
  assert.ok(Math.hypot(center.x - SITE_REFERENCES.mercat.x, center.z - SITE_REFERENCES.mercat.z) < 160)
  const hg = CAMPUS_BUILDINGS.filter((b) => /^1[ABC]$/.test(b.number)).map((b) => lonLatToModel(b.lng, b.lat))
  const hgSide = side(hg[0])
  assert.ok(hg.every((p) => side(p) === hgSide), 'el HG queda a un lado de la Ronda')
  for (const p of footprintSamples()) assert.equal(side(p), -hgSide, 'toda la huella al otro lado')
})

test('sin pisar la Ronda (≥ 10 m de todos sus tramos), ni su cobertura, y dentro del tramo de Ronda verificado', () => {
  const samples = footprintSamples()
  for (const p of samples) {
    assert.ok(Math.min(...segments.map((s) => segDist(p, ...s))) >= 10, 'demasiado cerca del eje de la Ronda')
    assert.ok(!insidePolygon(p, COBERTURA), 'sobre la cobertura de la Ronda')
  }
  // Más al norte del último punto verificado de la Ronda no se sabe por dónde va: la huella no debe llegar ahí.
  assert.ok(Math.max(...samples.map((p) => p.x)) <= RONDA[0].x)
})

test('el lado largo es paralelo a la Ronda (±5°) y la vista «Teixonera» mira desde el lado del HG', () => {
  const [a, b] = nearest(TEIXONERA_SITE.center)
  const ronda = Math.atan2(b.z - a.z, b.x - a.x)
  const axis = Math.atan2(TEIXONERA_SITE.axis.z, TEIXONERA_SITE.axis.x)
  const diff = Math.abs(Math.atan2(Math.sin(2 * (axis - ronda)), Math.cos(2 * (axis - ronda)))) / 2
  assert.ok(diff < (5 * Math.PI) / 180, `desvío ${(diff * 180) / Math.PI}°`)
  const az = teixoneraViewAzimuth()
  const toHg = { x: SITE_REFERENCES.hospitalGeneral.x - TEIXONERA_SITE.center.x, z: SITE_REFERENCES.hospitalGeneral.z - TEIXONERA_SITE.center.z }
  assert.ok(Math.abs(Math.atan2(Math.sin(az - Math.atan2(toHg.x, toHg.z)), Math.cos(az - Math.atan2(toHg.x, toHg.z)))) < 1e-9)
})

test('huella: rectángulo de las dimensiones declaradas e insideTeixonera coherente', () => {
  const f = teixoneraFootprint()
  const len = Math.hypot(f[1].x - f[0].x, f[1].z - f[0].z)
  const wid = Math.hypot(f[2].x - f[1].x, f[2].z - f[1].z)
  assert.ok(Math.abs(len - TEIXONERA_SITE.length) < 1e-6 && Math.abs(wid - TEIXONERA_SITE.width) < 1e-6)
  assert.ok(insideTeixonera(TEIXONERA_SITE.center.x, TEIXONERA_SITE.center.z))
  for (const c of f) assert.ok(insideTeixonera(c.x, c.z, 0.01) && !insideTeixonera(c.x + (c.x - TEIXONERA_SITE.center.x), c.z + (c.z - TEIXONERA_SITE.center.z)))
})

test('no inventa accesos: la red peatonal y los accesos de edificios no incluyen el edificio TO-BE', () => {
  const graph = paths as CampusGraphData
  assert.ok(!Object.keys(graph.access).some((k) => /teix|to-?be|ambulat/i.test(k)))
  assert.ok(!CAMPUS_BUILDINGS.some((b) => /teix|ambulat/i.test(`${b.number} ${b.label}`)))
})
