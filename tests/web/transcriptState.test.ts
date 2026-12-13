// Regresión de la lógica pura del AI Dock (visibilidad del texto y skeleton). Ejecuta: node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyDismissal,
  contentKey,
  currentLine,
  fadeActive,
  SPEAKING_HOLD_MS,
  dismissMark,
  initialPending,
  isSuppressed,
  lingerShouldRun,
  PENDING_ARM_MS,
  PENDING_GAP_MS,
  PENDING_GRACE_MS,
  showSkeleton,
  stepPending,
  type SkeletonInput,
} from '../../web/src/components/voice/transcriptState.ts'

const cap = (seq: number, text = `t${seq}`) => ({ seq, text })

// ---------------------------------------------------------------- cierre y actualizaciones tardías

test('descartar oculta la frase y una actualización tardía de la MISMA frase no la reabre', () => {
  const mark = dismissMark([cap(0)], cap(1, 'provisional'))
  assert.equal(mark, 1)
  // llega tarde un parcial corregido y el final de la frase 1
  assert.deepEqual(applyDismissal([cap(0)], cap(1, 'corregido'), mark), { finals: [], partial: null })
  assert.deepEqual(applyDismissal([cap(0), cap(1, 'final')], null, mark), { finals: [], partial: null })
})

test('una intervención NUEVA sí aparece tras un cierre', () => {
  const mark = dismissMark([cap(0), cap(1)], null)
  const next = applyDismissal([cap(0), cap(1)], cap(2, 'nueva frase'), mark)
  assert.deepEqual(next.finals, [])
  assert.deepEqual(next.partial, cap(2, 'nueva frase'))
  assert.deepEqual(applyDismissal([cap(0), cap(1), cap(2, 'ok')], null, mark).finals, [cap(2, 'ok')])
})

test('sesión nueva: tras reiniciar la marca (-1) la frase 0 vuelve a verse', () => {
  assert.deepEqual(applyDismissal([cap(0)], null, -1).finals, [cap(0)])
  assert.equal(dismissMark([], null), -1)
})

test('frase descartada que sigue en curso queda «suprimida» (sin skeleton ni texto)', () => {
  const raw = cap(3, 'sigue llegando')
  const visible = applyDismissal([], raw, 3).partial
  assert.equal(isSuppressed(raw, visible), true)
  assert.equal(isSuppressed(null, null), false)
  assert.equal(isSuppressed(raw, raw), false)
})

test('la retirada automática se suspende con frase en curso o voz pendiente, y corre en reposo', () => {
  assert.equal(lingerShouldRun({ hasText: true, inProgress: false, pending: false }), true)
  assert.equal(lingerShouldRun({ hasText: true, inProgress: true, pending: false }), false)
  assert.equal(lingerShouldRun({ hasText: true, inProgress: false, pending: true }), false) // texto en uso
  assert.equal(lingerShouldRun({ hasText: false, inProgress: false, pending: false }), false)
})

// ---------------------------------------------------------------- skeleton

const base: SkeletonInput = {
  capturing: true,
  noSignal: false,
  sttPhase: 'listening',
  pending: true,
  hasText: false,
  suppressed: false,
}

test('skeleton: solo con voz pendiente, motor listo y sin texto', () => {
  assert.equal(showSkeleton(base), true)
  assert.equal(showSkeleton({ ...base, sttPhase: 'transcribing' }), true)
})

test('skeleton: nunca en silencio, con texto, sin motor, con error o sin captura', () => {
  assert.equal(showSkeleton({ ...base, pending: false }), false) // silencio
  assert.equal(showSkeleton({ ...base, hasText: true }), false) // ya hay texto real
  assert.equal(showSkeleton({ ...base, suppressed: true }), false) // frase descartada
  for (const sttPhase of ['off', 'preparing', 'unavailable', 'error'] as const) {
    assert.equal(showSkeleton({ ...base, sttPhase }), false, sttPhase) // sin motor listo: sin animación falsa
  }
  assert.equal(showSkeleton({ ...base, capturing: false }), false) // permiso/parado
  assert.equal(showSkeleton({ ...base, noSignal: true }), false)
})

// ---------------------------------------------------------------- «pendiente»

const run = (steps: Array<{ active: boolean; key?: string }>, dt = 100) => {
  let s = initialPending('k0')
  let now = 0
  const trace: boolean[] = []
  for (const step of steps) {
    now += dt
    s = stepPending(s, { active: step.active, now, dtMs: dt, key: step.key ?? 'k0' })
    trace.push(s.pending)
  }
  return { s, trace }
}
const repeat = (n: number, active: boolean, key = 'k0') => Array.from({ length: n }, () => ({ active, key }))

test('silencio o ruido breve no arman el skeleton', () => {
  assert.equal(run(repeat(100, false)).trace.some(Boolean), false)
  const blip = run([...repeat(2, true), ...repeat(30, false)]) // 200 ms de golpe < PENDING_ARM_MS
  assert.equal(blip.trace.some(Boolean), false)
})

test('voz continua arma el pendiente tras PENDING_ARM_MS', () => {
  const need = Math.ceil(PENDING_ARM_MS / 100)
  const { trace } = run(repeat(need + 2, true))
  assert.equal(trace[need - 2], false)
  assert.equal(trace[need - 1], true)
})

test('al llegar texto (clave distinta) el pendiente se cumple y no queda skeleton', () => {
  const { s } = run([...repeat(6, true), ...repeat(2, true, 'k1')])
  assert.equal(s.pending, false)
})

test('si el texto nunca llega, el pendiente se abandona tras PENDING_GRACE_MS (no es perpetuo)', () => {
  const quiet = Math.ceil(PENDING_GRACE_MS / 100) + 2
  const { trace } = run([...repeat(6, true), ...repeat(quiet, false)])
  assert.equal(trace[8], true) // justo tras la voz sigue pendiente (el final tarda ~1,2 s)
  assert.equal(trace[trace.length - 1], false)
})

test('voz que continúa tras recibir texto vuelve a armarse para la frase siguiente', () => {
  const { trace } = run([...repeat(6, true), ...repeat(1, true, 'k1'), ...repeat(6, true, 'k1')])
  assert.equal(trace[6], false)
  assert.equal(trace[trace.length - 1], true)
})

test('el habla real tiene valles entre sílabas: huecos cortos NO reinician la racha y arman el pendiente', () => {
  const gap = Math.floor(PENDING_GAP_MS / 100) - 1 // 200 ms < PENDING_GAP_MS
  const { trace } = run([...repeat(2, true), ...repeat(gap, false), ...repeat(2, true), ...repeat(gap, false), ...repeat(2, true)])
  assert.equal(trace.some(Boolean), true)
})

test('pausas largas entre ruidos breves sí reinician la racha (no arman)', () => {
  const longGap = Math.ceil(PENDING_GAP_MS / 100) + 2
  const { trace } = run([...repeat(2, true), ...repeat(longGap, false), ...repeat(2, true), ...repeat(longGap, false), ...repeat(2, true)])
  assert.equal(trace.some(Boolean), false)
})

// ---------------------------------------------------------------- presentación compacta de textos largos

test('el dock muestra UNA sola línea: la frase en curso o, si no, la última confirmada', () => {
  assert.deepEqual(currentLine([cap(0), cap(1)], null), { text: 't1', inProgress: false })
  assert.deepEqual(currentLine([cap(0)], cap(1, 'en curso')), { text: 'en curso', inProgress: true })
  assert.equal(currentLine([], null), null)
})

test('fundido de salida: solo mientras corre la retirada y para el MISMO contenido', () => {
  const key = contentKey([cap(0, 'hola')], null)
  assert.equal(fadeActive({ lingerRun: true, fadingKey: key, contentKey: key }), true)
  // llega voz nueva (la retirada se suspende): el texto vuelve a verse, no se queda a medias
  assert.equal(fadeActive({ lingerRun: false, fadingKey: key, contentKey: key }), false)
  // llega otra frase o una corrección: ya no es el contenido que se estaba retirando
  assert.equal(fadeActive({ lingerRun: true, fadingKey: key, contentKey: contentKey([cap(0, 'hola'), cap(1, 'otra')], null) }), false)
  assert.notEqual(contentKey([], cap(0, 'a')), contentKey([], cap(0, 'ab'))) // las correcciones cambian la firma
})

test('tres puntos: voz con huecos cortos no parpadea; se apagan tras SPEAKING_HOLD_MS sin voz', () => {
  let s = initialPending('k0')
  let now = 0
  const tick = (active: boolean) => {
    now += 100
    s = stepPending(s, { active, now, dtMs: 100, key: 'k0' })
    return s.speaking
  }
  assert.equal(tick(false), false) // silencio
  assert.equal(tick(true), true)
  const gap = Math.floor(SPEAKING_HOLD_MS / 100) - 1
  for (let i = 0; i < gap; i++) assert.equal(tick(false), true, `valle ${i}`) // pausa entre sílabas: sigue
  assert.equal(tick(true), true)
  let off = false
  for (let i = 0; i < Math.ceil(SPEAKING_HOLD_MS / 100) + 1; i++) off = !tick(false)
  assert.equal(off, true) // cesó la intervención: vuelve el orbe
})
