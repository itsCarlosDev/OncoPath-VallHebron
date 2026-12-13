// Variantes frecuentes: validación del contrato y formato de porcentajes y días. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { formatGapDays, formatPct, isVariants, variantsQueryString } from '../../web/src/lib/variantsApi.ts'

const gap = { n: 4, mean: 5, median: 5, q1: 3.5, q3: 6.5, min: 2, max: 8 }
const ok = {
  synthetic: true,
  source: 'sample',
  level: 'type',
  group: { key: 'all', label: 'Todos' },
  collapse_repeats: true,
  denominator: { patients: 11, definition: 'x', patients_in_source: 12, excluded: 1 },
  variants_total: 3,
  coverage: { patients: 11, pct: 1, shown: 3 },
  variants: [{ rank: 1, steps: ['A', 'B'], n_steps: 2, truncated: false, patients: 5, pct: 5 / 11, with_simultaneous: 1, gaps_days: [gap], examples: ['AB12'] }],
  method: {},
}

test('el cliente valida el contrato de variantes', () => {
  assert.equal(isVariants(ok), true)
  assert.equal(isVariants({ ...ok, variants: [{ ...ok.variants[0], gaps_days: [{ n: 'x' }] }] }), false)
  assert.equal(isVariants({ ...ok, denominator: {} }), false)
  assert.equal(isVariants(null), false)
})

test('porcentajes y días se muestran con unidad y rango intercuartílico', () => {
  assert.match(formatPct(5 / 11), /45,5\s?%/)
  assert.equal(formatPct(null), '—')
  assert.equal(formatGapDays(gap), '5 d [3,5–6,5]')
  assert.equal(formatGapDays({ ...gap, median: null }), '—')
  assert.equal(formatGapDays(undefined), '—')
})

test('la consulta lleva todos los parámetros explícitos', () => {
  assert.equal(variantsQueryString({ level: 'type', group: 'colon', top: 5, collapse: false }), '?level=type&group=colon&top=5&collapse=false')
})
