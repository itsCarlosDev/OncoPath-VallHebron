// Administración de datos: formato de agregados y rutas del cliente. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { DECISIONS, DECISION_LABEL, groupContext, groupTitle, pct, total } from '../../web/src/lib/dataAdminApi.ts'

test('porcentajes y totales no inventan datos con cero filas', () => {
  assert.equal(pct(1, 4), '25 %')
  assert.equal(pct(0, 0), '—')
  assert.equal(total({ VERDE: 3, ROJO: 1 }), 4)
})

test('las tres decisiones tienen etiqueta y las combinaciones sin texto no rompen la interfaz', () => {
  assert.deepEqual([...DECISIONS], ['keep', 'exclude', 'review'])
  for (const d of DECISIONS) assert.ok(DECISION_LABEL[d].length > 0)
  assert.equal(groupTitle({ labels: {} }), '(sin descripción)')
  assert.equal(groupContext({ labels: { DESCR_UT_GESTORA: 'A', DESCR_SERVEI_SOLICITANT: '' } }), 'A')
})
