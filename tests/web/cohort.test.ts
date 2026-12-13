// Panel Colon vs Recto: formato estadístico, recorrido medio y validación del cliente. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { isCohortPathways } from '../../web/src/lib/cohortApi.ts'
import type { CohortStep, Describe, GroupTest } from '../../web/src/lib/cohortApi.ts'
import { axisMax, effectSize, formatP, formatStat, meanPath } from '../../web/src/lib/cohortPaths.ts'

const norm = { test: 'dagostino_pearson', statistic: 50, p: 0.0001, normal: false, reason: null }
const desc = (median: number, q1: number, q3: number, n = 10, mean = median, sd = 1): Describe => ({ n, mean, sd, median, q1, q3, min: q1, max: q3, normality: norm })
const test_: GroupTest = {
  n: [10, 10], normality: [norm, norm], method: 'mann_whitney_u', parametric: false, statistic: 40, p: 0.02, p_holm: 0.04,
  effect: { name: 'r', value: -0.2 }, diff: { name: 'diferencia de medianas', value: -3, ci_low: -6, ci_high: -1 }, reason: null,
}
const step = (name: string, colon: [number, number], recte: [number, number], central: 'mean' | 'median' = 'median'): CohortStep => ({
  step: name, central, time_test: test_,
  reach_test: { method: 'chi2_yates', statistic: 1, p: 0.3, p_holm: 0.6, diff: 0.1, ci_low: 0, ci_high: 0.2 },
  colon: { reached: 5, pct: colon[1], time: desc(colon[0], colon[0] - 1, colon[0] + 5), occurrences: desc(1, 1, 2) },
  recte: { reached: 5, pct: recte[1], time: desc(recte[0], recte[0] - 1, recte[0] + 5), occurrences: desc(1, 1, 2) },
  total: { reached: 10, pct: (colon[1] + recte[1]) / 2, time: desc((colon[0] + recte[0]) / 2, 0, Math.max(colon[0], recte[0]) + 5), occurrences: desc(1, 1, 2) },
})

test('formato: mediana [RIC] si no es normal, media ± DE si lo es', () => {
  assert.equal(formatStat(desc(12.5, 3.1, 40.2), 'median'), '12,5 [3,1–40,2]')
  assert.equal(formatStat(desc(0, 0, 0, 30, 12.25, 3), 'mean'), '12,3 ± 3')
  assert.equal(formatStat(desc(1, 1, 1, 0), 'median'), '—')
  assert.equal(formatP(0.0004), '< 0,001')
  assert.equal(formatP(0.0042), '0,004')
  assert.equal(formatP(0.25), '0,25')
  assert.equal(effectSize(test_), 'pequeño')
})

test('recorrido medio: ordena por el valor central y filtra por alcance', () => {
  const steps = [step('TAC', [30, 0.6], [10, 0.7]), step('Visita', [0, 0.9], [2, 0.9]), step('Cirugía', [60, 0.2], [40, 0.4])]
  const colon = meanPath(steps, 'colon', 0.25)
  assert.deepEqual(colon.map((n) => n.step.step), ['Visita', 'TAC'])
  assert.deepEqual(colon.map((n) => n.delta), [null, 30])
  const recte = meanPath(steps, 'recte', 0.25)
  assert.deepEqual(recte.map((n) => [n.step.step, n.value]), [['Visita', 2], ['TAC', 10], ['Cirugía', 40]])
  assert.equal(axisMax(steps), 80) // mayor Q3 = 65 → escala de 20 en 20
  const total = meanPath(steps, 'total', 0.25)
  assert.deepEqual(total.map((n) => n.step.step), ['Visita', 'TAC', 'Cirugía'])
})

test('el cliente rechaza respuestas con forma inesperada', () => {
  assert.equal(isCohortPathways({ synthetic: true }), false)
  assert.equal(isCohortPathways(null), false)
})
