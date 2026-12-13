// Red peatonal del campus (OpenStreetMap): las rutas siguen tramos de la red y ningún tramo atraviesa un edificio.
// node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import paths from '../../web/src/lib/campus/campusPaths.json' with { type: 'json' }
import footprintsData from '../fixtures/campus/campusFootprints.json' with { type: 'json' }
import { CampusGraph, legFeatures, meters, sliceLine } from '../../web/src/lib/campus/campusRouting.ts'
import type { CampusGraphData } from '../../web/src/lib/campus/campusRouting.ts'
import { CAMPUS_BUILDINGS } from '../../web/src/lib/campusBuildings.ts'

type P = number[]
const data = paths as CampusGraphData
const graph = new CampusGraph(data)

// Comprobación independiente de la del script de generación: punto a más de 0,3 m dentro de una huella = atraviesa.
const LAT0 = 41.4278
const xy = (p: P): [number, number] => [p[0] * 111_320 * Math.cos((LAT0 * Math.PI) / 180), p[1] * 110_540]
const inside = (p: [number, number], ring: [number, number][]) => {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}
const segDist = (p: [number, number], a: [number, number], b: [number, number]) => {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const den = dx * dx + dy * dy
  const t = den === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / den))
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
}
const footprints = footprintsData.footprints.map((f) => {
  const outer = f.outer.map(xy)
  const holes = f.holes.map((h) => h.map(xy))
  const xs = outer.map((p) => p[0])
  const ys = outer.map((p) => p[1])
  return { osm: f.osm, outer, holes, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }
})
function crossesBuilding(a: P, b: P): string | null {
  const A = xy(a)
  const B = xy(b)
  const len = Math.hypot(B[0] - A[0], B[1] - A[1])
  const steps = Math.max(2, Math.floor(len / 0.5))
  for (const f of footprints) {
    if (Math.max(A[0], B[0]) < f.box[0] || Math.min(A[0], B[0]) > f.box[2] || Math.max(A[1], B[1]) < f.box[1] || Math.min(A[1], B[1]) > f.box[3]) continue
    const rings = [f.outer, ...f.holes]
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const p: [number, number] = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]
      if (!inside(p, f.outer) || f.holes.some((h) => inside(p, h))) continue
      const near = Math.min(...rings.flatMap((r) => r.map((q, k) => segDist(p, q, r[(k + 1) % r.length]))))
      if (near > 0.3) return f.osm
    }
  }
  return null
}

test('la red procede de OpenStreetMap y declara su atribución', () => {
  assert.match(data.attribution, /OpenStreetMap/)
  assert.match(data.attribution, /ODbL/)
  assert.ok(data.nodes.length > 1000 && data.edges.length > 1000)
  assert.ok(footprints.length > 100)
})

test('ningún tramo de la red ni acceso puerta -> red atraviesa la huella de un edificio', () => {
  const bad: string[] = []
  for (const [i, j] of [...data.edges, ...data.connectors]) {
    const hit = crossesBuilding(data.nodes[i], data.nodes[j])
    if (hit) bad.push(`${i}-${j} cruza ${hit}`)
  }
  assert.deepEqual(bad, [])
})

test('los accesos puerta -> red son cortos, explícitos y salen de la entrada OSM del edificio', () => {
  for (const [number, a] of Object.entries(data.access)) {
    assert.ok(CAMPUS_BUILDINGS.some((b) => b.number === number), number)
    assert.match(a.osm, /^node\/\d+$/)
    assert.ok(a.connector_m <= 60, `${number}: ${a.connector_m} m`)
  }
  // Sin entrada enlazable: 2B, 7 y 9 no tienen acceso y nunca se unen con una recta.
  for (const number of ['2B', '7', '9']) assert.equal(data.access[number], undefined)
  const leg = graph.route('17', '2B')
  assert.equal(leg.status, 'no-access')
  assert.deepEqual(legFeatures(leg, 1, { leg: 1, uncertain: false, active: false }), [])
})

test('las rutas entre edificios se componen solo de tramos existentes de la red', () => {
  const pairs: [string, string][] = [['17', '1B'], ['1B', '1C'], ['1C', '5B'], ['5B', '1A'], ['1A', 'U1'], ['U1', '6'], ['6', '2A'], ['10', '16']]
  for (const [from, to] of pairs) {
    const leg = graph.route(from, to)
    assert.equal(leg.status, 'ok', `${from} -> ${to}`)
    if (leg.status !== 'ok') continue
    const straight = meters(data.nodes[data.access[from].node], data.nodes[data.access[to].node])
    assert.ok(leg.meters >= straight - 0.01, 'nunca más corta que la recta')
    let walked = 0
    leg.parts.forEach((part, k) => {
      for (let i = 1; i < part.coords.length; i++) {
        assert.equal(graph.hasEdge(part.coords[i - 1], part.coords[i]), part.kind, `${from}->${to}: segmento fuera de la red`)
        walked += meters(part.coords[i - 1], part.coords[i])
      }
      // El acceso sin cartografiar solo puede ir en los extremos.
      if (part.kind === 'access') assert.ok(k === 0 || k === leg.parts.length - 1)
    })
    assert.ok(Math.abs(walked - leg.meters) < 0.01)
  }
  assert.equal(graph.route('1A', '1A').status, 'same')
})

test('sliceLine recorta por longitud sin salirse de la línea', () => {
  const line = [[2.14, 41.427], [2.141, 41.427], [2.141, 41.428]]
  assert.deepEqual(sliceLine(line, 0), [])
  assert.deepEqual(sliceLine(line, 1), line)
  const half = sliceLine(line, 0.5)
  const total = meters(line[0], line[1]) + meters(line[1], line[2])
  const got = half.slice(1).reduce((s, c, i) => s + meters(half[i], c), 0)
  assert.ok(Math.abs(got - total / 2) < 0.01)
})
