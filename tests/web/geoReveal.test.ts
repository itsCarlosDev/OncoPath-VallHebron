// Línea temporal de la animación del mapa. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_STAGGER_STEPS, countGeometries, datasetSignature, planReveal, progressIn, staggerStep } from '../../web/src/components/geoReveal.ts'
import type { FeatureCollection } from 'geojson'

test('dataset pequeño completo: dura entre 1 y 1,5 s, en orden zonas → puntos → rutas', () => {
  const plan = planReveal({ polygons: 2, points: 3, markers: 5, lines: 1 })
  assert.ok(plan.polygons && plan.points && plan.routes)
  assert.ok(plan.totalMs >= 1000 && plan.totalMs <= 1500, String(plan.totalMs))
  assert.ok(plan.points.start >= plan.polygons.start && plan.routes.start >= plan.points.start)
  assert.ok(plan.routes.end <= plan.totalMs)
})

test('las fases sin elementos se omiten', () => {
  const noPolys = planReveal({ polygons: 0, points: 4, markers: 0, lines: 0 })
  assert.equal(noPolys.polygons, null)
  assert.equal(noPolys.routes, null)
  assert.equal(noPolys.points?.start, 0)
  assert.equal(planReveal({ polygons: 0, points: 0, markers: 0, lines: 0 }).totalMs, 0)
  assert.equal(planReveal({ polygons: 0, points: 0, markers: 0, lines: 2 }).routes?.start, 0)
})

test('con miles de elementos el escalonado está acotado (misma duración total que con 24)', () => {
  const few = planReveal({ polygons: 0, points: MAX_STAGGER_STEPS, markers: 0, lines: 0 })
  const many = planReveal({ polygons: 0, points: 5000, markers: 0, lines: 0 })
  assert.equal(many.totalMs, few.totalMs)
  assert.ok(many.totalMs <= 1100)
})

test('staggerStep: uno por elemento si caben; agrupado y acotado si no', () => {
  assert.equal(staggerStep(3, 5), 3)
  assert.equal(staggerStep(0, 1000), 0)
  assert.equal(staggerStep(999, 1000), MAX_STAGGER_STEPS - 1)
  assert.ok(staggerStep(500, 1000) > 0 && staggerStep(500, 1000) < MAX_STAGGER_STEPS)
})

test('progressIn acota y maneja ventanas degeneradas', () => {
  assert.equal(progressIn(-10, 0, 100), 0)
  assert.equal(progressIn(50, 0, 100), 0.5)
  assert.equal(progressIn(500, 0, 100), 1)
  assert.equal(progressIn(5, 10, 10), 0)
  assert.equal(progressIn(10, 10, 10), 1)
})

const fc = (coords: [number, number][]): FeatureCollection => ({
  type: 'FeatureCollection',
  features: coords.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } })),
})

test('datasetSignature: igual contenido = misma firma; datos nuevos = firma distinta', () => {
  assert.equal(datasetSignature(fc([[1, 2], [3, 4]])), datasetSignature(fc([[1, 2], [3, 4]])))
  assert.notEqual(datasetSignature(fc([[1, 2], [3, 4]])), datasetSignature(fc([[1, 2], [3, 5]])))
  assert.notEqual(datasetSignature(fc([[1, 2]])), datasetSignature(fc([[1, 2], [3, 4]])))
})

test('countGeometries clasifica por tipo', () => {
  const data: FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } },
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] } },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } },
    ],
  }
  assert.deepEqual(countGeometries(data), { polygons: 1, points: 1, lines: 1 })
})
