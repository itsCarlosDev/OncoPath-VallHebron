// Editor de vías TO-BE: operaciones de arrastre, intervalos con unidad, contrato y diseño. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { layoutGraph } from '../../web/src/lib/clinicalPathway.ts'
import { dropToOperation, intervalDays, intervalText, makeId, parseIntervalValue, stepToOperation, toLayoutGraph } from '../../web/src/lib/pathwayModel.ts'
import { ACTIVITY_KINDS, ERROR_TEXT, PROPOSAL_SCHEMA, UNITS, describeError, isDraftView, isProposal } from '../../web/src/lib/pathwaysApi.ts'
import type { DraftView, Proposal } from '../../web/src/lib/pathwaysApi.ts'

const act = (id: string, label = id) => ({ id, label, kind: 'activity' as const, activity_type: null, note: null })
const edge = (source: string, target: string) => ({ source, target, condition: null, planned_interval: null })
const proposal: Proposal = {
  schema: PROPOSAL_SCHEMA,
  base: { kind: 'reference-graph.v1', fingerprint: 'abc', name: 'sample-linear' },
  activities: [act('visita', 'Visita'), act('prueba', 'Prueba'), act('resultado', 'Resultado')],
  transitions: [edge('visita', 'prueba'), edge('prueba', 'resultado')],
  starts: ['visita'],
  ends: ['resultado'],
}
const view: DraftView = { draft: { id: 'd-0123456789ab', name: 'x', created_utc: '', updated_utc: '', revision: 0, versions: 0 }, base: proposal, working: proposal, validation: { errors: [], warnings: [], info: [], valid: true }, order: ['visita', 'prueba', 'resultado'], versions: [], notes: [] }
const order = ['visita', 'prueba', 'resultado']

test('arrastrar hacia arriba o abajo produce «antes de» o «después de» el destino', () => {
  assert.deepEqual(dropToOperation(order, 1, 0), { op: 'move_activity', id: 'prueba', before: 'visita' })
  assert.deepEqual(dropToOperation(order, 0, 2), { op: 'move_activity', id: 'visita', after: 'resultado' })
  assert.equal(dropToOperation(order, 1, 1), null)
  assert.equal(dropToOperation(order, -1, 1), null)
  assert.equal(dropToOperation(order, 0, 9), null)
})

test('los botones Subir y Bajar equivalen a mover una posición y no salen del rango', () => {
  assert.deepEqual(stepToOperation(order, 1, -1), { op: 'move_activity', id: 'prueba', before: 'visita' })
  assert.deepEqual(stepToOperation(order, 1, 1), { op: 'move_activity', id: 'prueba', after: 'resultado' })
  assert.equal(stepToOperation(order, 0, -1), null)
  assert.equal(stepToOperation(order, 2, 1), null)
})

test('los intervalos llevan unidad explícita y se convierten a días sin inventar nada', () => {
  assert.equal(intervalText(null), 'Sin intervalo planificado')
  assert.equal(intervalText({ value: 1, unit: 'days' }), '1 día')
  assert.equal(intervalText({ value: 10, unit: 'days' }), '10 días')
  assert.equal(intervalDays({ value: 2, unit: 'weeks' }), 14)
  assert.equal(intervalDays({ value: 48, unit: 'hours' }), 2)
  assert.equal(intervalDays(null), null)
  assert.deepEqual([parseIntervalValue(''), parseIntervalValue(' 7 '), parseIntervalValue('2,5'), parseIntervalValue('-1'), parseIntervalValue('abc'), parseIntervalValue('1e9')], [null, 7, 2.5, undefined, undefined, undefined])
})

test('la propuesta se dibuja con el diseño por capas existente, siguiendo las aristas', () => {
  const layout = layoutGraph(toLayoutGraph(proposal), new Map())
  const layer = new Map(layout.nodes.map((n) => [n.id, n.layer]))
  assert.deepEqual([layer.get('visita'), layer.get('prueba'), layer.get('resultado')], [0, 1, 2])
  const reordered: Proposal = { ...proposal, transitions: [edge('prueba', 'visita'), edge('visita', 'resultado')], starts: ['prueba'] }
  const l2 = new Map(layoutGraph(toLayoutGraph(reordered), new Map()).nodes.map((n) => [n.id, n.layer]))
  assert.deepEqual([l2.get('prueba'), l2.get('visita'), l2.get('resultado')], [0, 1, 2])
})

test('los ids técnicos se derivan del nombre y no chocan', () => {
  assert.equal(makeId('Valoración inicial', new Set()), 'p-valoracion-inicial')
  assert.equal(makeId('Valoración inicial', new Set(['p-valoracion-inicial'])), 'p-valoracion-inicial-2')
  assert.equal(makeId('¿¿??', new Set()), 'p-prestacion')
})

test('el cliente valida la forma del contrato v2 y rechaza otras versiones', () => {
  assert.equal(isProposal(proposal), true)
  assert.equal(isDraftView(view), true)
  assert.equal(isProposal({ ...proposal, schema: 'tobe-proposal.v1' }), false)
  assert.equal(isProposal({ ...proposal, transitions: [{ ...edge('a', 'b'), planned_interval: { value: 3, unit: 'años' } }] }), false)
  assert.equal(isDraftView({ ...view, validation: { errors: 'x' } }), false)
  assert.equal(isDraftView(null), false)
})

test('todos los códigos tienen mensaje fijo y las unidades y tipos están definidos', () => {
  assert.deepEqual([...UNITS], ['minutes', 'hours', 'days', 'weeks'])
  assert.deepEqual([...ACTIVITY_KINDS], ['activity', 'decision'])
  assert.match(describeError('ambiguous_reconnection'), /bifurcaci/i)
  assert.match(describeError('no_existe'), /No hay descripción/)
  for (const text of Object.values(ERROR_TEXT)) assert.ok(text.length > 10)
})
