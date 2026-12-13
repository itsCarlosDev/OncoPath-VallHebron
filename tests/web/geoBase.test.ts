// Estado del mapa base: «apagado por el usuario» no es «falló». node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { baseStatus } from '../../web/src/components/geoPalette.ts'

const base = { requested: true, pending: false, styleFailed: false, tilesFailed: false }

test('sin base pedida: off, aunque haya fallos residuales', () => {
  assert.equal(baseStatus({ ...base, requested: false }), 'off')
  assert.equal(baseStatus({ ...base, requested: false, styleFailed: true, tilesFailed: true }), 'off')
})
test('pedida: loading, ready o failed', () => {
  assert.equal(baseStatus({ ...base, pending: true }), 'loading')
  assert.equal(baseStatus(base), 'ready')
  assert.equal(baseStatus({ ...base, styleFailed: true }), 'failed')
  assert.equal(baseStatus({ ...base, tilesFailed: true }), 'failed')
})
