import assert from 'node:assert/strict'
import test from 'node:test'
import { isOncoPathExplore } from '../../web/src/lib/oncopathApi.ts'
import { containsMark, isPrefixOf, matchesStep, paginate, transferBlocker } from '../../web/src/lib/oncopathTree.ts'
import { describeError } from '../../web/src/lib/pathwaysApi.ts'

const result = {
  synthetic: true, source: 'fixture', group: { key: 'all', label: 'Todos' }, level: 'type', selected_path: ['A'],
  prefix: { complete: false, patients: 4, scope: 'displayed_variants' },
  denominator: { patients: 4, complete: false, scope: 'top variants', cohort_patients: 10 },
  coverage: { patients: 4, pct_of_cohort: 0.4, cohort_patients: 10, complete_variant_coverage: 0.4, variants_returned: 1, variants_total: 2 },
  variants: [{ steps: ['A', 'B'], patients: 4, pct: 0.4, gaps_days: [{ n: 4, median: 5, q1: 3, q3: 7, min: 1, max: 9 }] }],
  most_frequent: null, end_of_sequence: { patients: 0, pct: 0 },
  next_steps: [{ label: 'B', patients: 4, pct_of_returned_prefix: 1, subcategory: null }], method: 'prefix-limited', classification_limit: 'No clinical inference',
  filters: { cohort: 'all', until_june: false, modalities: [] }, collapse_repeats: true, repeated_steps: [],
  long_intervals: { items: [], rule: 'Mayor mediana', limitations: 'Descriptivo' },
}

test('acepta el contrato progresivo y conserva el denominador incompleto', () => {
  assert.equal(isOncoPathExplore(result), true)
  assert.equal(isOncoPathExplore({ ...result, prefix: null }), false)
  assert.equal(isOncoPathExplore({ ...result, denominator: { ...result.denominator, complete: 'yes' } }), false)
  assert.equal(isOncoPathExplore({ ...result, next_steps: null }), false)
  assert.equal(isOncoPathExplore({ ...result, long_intervals: null }), false)
  assert.equal(isOncoPathExplore({ ...result, repeated_steps: null }), false)
  assert.equal(isOncoPathExplore(null), false)
})

test('marcas: exigen la etiqueta exacta y, si procede, el paso anterior', () => {
  assert.equal(containsMark(['A', 'B', 'C'], { label: 'B' }), true)
  assert.equal(containsMark(['A', 'B', 'C'], { label: 'B', previous: null }), true)
  assert.equal(containsMark(['A', 'B', 'C'], { label: 'B', previous: 'C' }), false)
  assert.equal(matchesStep(['A', 'B'], 1, { label: 'B', previous: 'A' }), true)
})

test('paginación: acota la página y nunca pierde elementos', () => {
  const items = Array.from({ length: 12 }, (_, i) => i)
  assert.deepEqual(paginate(items, 0, 5).items, [0, 1, 2, 3, 4])
  assert.deepEqual(paginate(items, 99, 5), { items: [10, 11], page: 2, pages: 3, start: 10 })
  assert.deepEqual(paginate([], -1, 5), { items: [], page: 0, pages: 1, start: 0 })
})

test('transferencia: no se recorta ni se renombra lo que el editor no admite', () => {
  assert.equal(transferBlocker(['A', 'B'], false), null)
  assert.match(transferBlocker(['A'], true) ?? '', /truncado/)
  assert.match(transferBlocker([], false) ?? '', /no tiene/)
  assert.match(transferBlocker(Array(201).fill('A'), false) ?? '', /200/)
  assert.match(transferBlocker(['x'.repeat(81)], false) ?? '', /80/)
})

test('árbol: solo los antecesores de la selección son prefijo', () => {
  assert.equal(isPrefixOf(['A'], ['A', 'B']), true)
  assert.equal(isPrefixOf(['B'], ['A', 'B']), false)
  assert.equal(isPrefixOf(['A', 'B', 'C'], ['A', 'B']), false)
})

test('errores: almacén y referencia tienen mensajes distintos', () => {
  assert.match(describeError('store_unavailable'), /HACK_PATHWAYS_DIR/)
  assert.doesNotMatch(describeError('store_unavailable'), /HACK_REFERENCE_GRAPH/)
  assert.match(describeError('reference_unavailable'), /HACK_REFERENCE_GRAPH/)
  assert.notEqual(describeError('asis_unavailable'), describeError('no-existe'))
})
