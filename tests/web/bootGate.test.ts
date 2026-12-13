// Sincronía entre el fin del arranque y la animación del mapa. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { BOOT_DONE_EVENT, BOOT_MAX_WAIT_MS, createBootGate } from '../../web/src/lib/bootGate.ts'

function setup() {
  const dataset: Record<string, string | undefined> = {}
  const target = new EventTarget()
  const timers = new Map<number, { fn: () => void; ms: number }>()
  let next = 1
  const gate = createBootGate(
    { dataset },
    target,
    { set: (fn, ms) => (timers.set(next, { fn, ms }), next++), clear: (id) => void timers.delete(id as number) },
    (name) => new Event(name),
  )
  return { gate, dataset, timers }
}

test('sin arranque montado no hay espera (navegación interna, boot-preview)', () => {
  const { gate } = setup()
  let called = 0
  gate.whenDone(() => called++)
  assert.equal(called, 1)
})

test('con arranque en curso espera a markDone y llama una sola vez', () => {
  const { gate, timers } = setup()
  gate.markRunning()
  assert.equal(gate.isRunning(), true)
  let called = 0
  gate.whenDone(() => called++)
  assert.equal(called, 0)
  gate.markDone()
  assert.equal(called, 1)
  assert.equal(gate.isRunning(), false)
  gate.markDone() // un segundo aviso no repite
  assert.equal(called, 1)
  assert.equal(timers.size, 0, 'el temporizador de seguridad se cancela')
})

test('si el arranque ya terminó antes de registrar el listener, se llama de inmediato', () => {
  const { gate } = setup()
  gate.markRunning()
  gate.markDone()
  let called = 0
  gate.whenDone(() => called++)
  assert.equal(called, 1)
})

test('temporizador de seguridad: no bloquea para siempre si el arranque no avisa', () => {
  const { gate, timers } = setup()
  gate.markRunning()
  let called = 0
  gate.whenDone(() => called++)
  const [timer] = [...timers.values()]
  assert.equal(timer.ms, BOOT_MAX_WAIT_MS)
  timer.fn()
  assert.equal(called, 1)
})

test('cancelar evita la llamada posterior', () => {
  const { gate, timers } = setup()
  gate.markRunning()
  let called = 0
  const cancel = gate.whenDone(() => called++)
  cancel()
  gate.markDone()
  assert.equal(called, 0)
  assert.equal(timers.size, 0)
  assert.equal(BOOT_DONE_EVENT, 'app:boot-done')
})
