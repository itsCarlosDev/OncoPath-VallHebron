// Vía clínica de referencia: validación de la respuesta, diseño por capas y lectura prudente del «sin registro». node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_ZOOM, MIN_ZOOM, NOT_OMISSION_NOTE, STATUS_LABEL, clampZoom, fitScale, isPatientComparison, layoutGraph, statusMap, summarize } from '../../web/src/lib/clinicalPathway.ts'
import type { Comparison, ReferenceGraph } from '../../web/src/lib/clinicalPathway.ts'

const node = (id: string, label: string | null = id) => ({ id, label, role: 'activity', activity_type: 'test', phase: 'pre_scenario', scenarios: [] as number[] })
const graph: ReferenceGraph = {
  scenarios: [1],
  nodes: [node('a'), node('b'), node('c'), node('d'), node('loose')],
  edges: [
    { id: 'e1', source: 'a', target: 'b', label: null },
    { id: 'e2', source: 'b', target: 'c', label: null },
    { id: 'e3', source: 'a', target: 'd', label: null },
    { id: 'e4', source: 'c', target: 'a', label: null }, // ciclo: no debe colgar el diseño
  ],
}
const comparison: Comparison = {
  contract: 'journey-comparison.v1',
  patient_key: 'AB',
  scenario: { value: null, source: 'not_established' },
  comparison_status: 'compared',
  counts: {},
  activities: [
    { node_id: 'a', label: 'a', activity_type: 'test', concept: 'x', phase: 'pre_scenario', status: 'observed_activity', reason: null, event_ids: ['e'] },
    { node_id: 'b', label: 'b', activity_type: 'test', concept: 'y', phase: 'pre_scenario', status: 'unrecorded_activity', reason: null, event_ids: [] },
    { node_id: 'c', label: 'c', activity_type: 'test', concept: null, phase: 'pre_scenario', status: 'insufficient_information', reason: 'no_matching_rule', event_ids: [] },
  ],
  possible_deviations: [{ status: 'possible_deviation', kind: 'precedence_inverted', expected_before: 'a', expected_after: 'b', event_ids: [] }],
  additional_activities: [{ category: 'other', label: 'x', n_events: 2, event_ids: [] }],
  limitations: ['l'],
}

test('el diseño por capas respeta las aristas, separa los nodos sueltos y tolera ciclos', () => {
  const layout = layoutGraph(graph, statusMap(comparison))
  const at = new Map(layout.nodes.map((n) => [n.id, n]))
  assert.equal(at.get('a')?.layer, 0)
  assert.equal(at.get('b')?.layer, 1)
  assert.equal(at.get('d')?.layer, 1)
  assert.equal(at.get('c')?.layer, 2)
  assert.equal(layout.detached, 1)
  assert.equal(at.get('loose')?.layer, -1)
  assert.ok((at.get('loose')?.y ?? 0) > (at.get('c')?.y ?? 0))
  assert.equal(at.get('b')?.status, 'unrecorded_activity')
  assert.equal(at.get('d')?.status, null)
})

test('el resumen cuenta realizadas, sin registro, insuficientes y desviaciones por separado', () => {
  assert.deepEqual(summarize(comparison), { observed: 1, unrecorded: 1, insufficient: 1, deviations: 1, additional: 2 })
})

test('«sin registro» nunca se presenta como omisión confirmada', () => {
  assert.ok(!/omiti|omisi[oó]n confirmada/i.test(STATUS_LABEL.unrecorded_activity))
  assert.match(NOT_OMISSION_NOTE, /no confirma una omisi[oó]n/i)
})

test('la validación rechaza respuestas con otro contrato o formas inesperadas', () => {
  const ok = { synthetic: true, source: 'sample', nhc: 'AB', comparison, graph, timeline: [] }
  assert.equal(isPatientComparison(ok), true)
  assert.equal(isPatientComparison({ ...ok, comparison: { ...comparison, contract: 'otro' } }), false)
  assert.equal(isPatientComparison({ ...ok, graph: { nodes: 'x', edges: [] } }), false)
  assert.equal(isPatientComparison(null), false)
})

test('encuadre: ajusta sin ampliar y respeta los límites de zoom', () => {
  assert.equal(fitScale({ width: 2000, height: 500 }, { width: 1000, height: 500 }), 0.5)
  assert.equal(fitScale({ width: 100, height: 100 }, { width: 1000, height: 500 }), 1)
  assert.equal(fitScale({ width: 1e6, height: 100 }, { width: 100, height: 100 }), MIN_ZOOM)
  assert.equal(fitScale({ width: 100, height: 100 }, { width: 0, height: 0 }), 1)
  assert.equal(clampZoom(10), MAX_ZOOM)
})
