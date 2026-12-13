// Modo conversación (T-024): detector de fin de voz con señales sintéticas y transiciones de la máquina de estados.
// Solo lógica pura: el silencio, el micrófono y el audio audible reales necesitan hardware y una persona (ver la tarjeta T-024).
// node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CONVERSATION_IDLE,
  COUNTDOWN_SECONDS,
  conversationReducer,
  createEndpointDetector,
  DEFAULT_ENDPOINT,
  finishDisposition,
  MAX_SPOKEN_CHARS,
  spokenSummary,
  type ConversationEvent,
  type ConversationState,
  type EndpointVerdict,
} from '../../web/src/components/voice/conversationLogic.ts'

const DT = 100

/** Alimenta el detector con `ms` de señal constante y devuelve el primer veredicto distinto de «wait» (o «wait»). */
function feed(detector: ReturnType<typeof createEndpointDetector>, ms: number, input: { active: boolean; hasText?: boolean; ready?: boolean }): EndpointVerdict {
  for (let t = 0; t < ms; t += DT) {
    const verdict = detector.step({ active: input.active, hasText: input.hasText ?? false, ready: input.ready ?? true, dtMs: DT })
    if (verdict !== 'wait') return verdict
  }
  return 'wait'
}

// ---------------------------------------------------------------- detector de fin de voz

test('detector: voz y luego ~2 s de silencio cierran la grabación', () => {
  const d = createEndpointDetector()
  assert.equal(feed(d, 1500, { active: true }), 'wait')
  assert.equal(d.heard, true)
  assert.equal(feed(d, DEFAULT_ENDPOINT.silenceMs - DT, { active: false }), 'wait') // aún no
  assert.equal(feed(d, DT, { active: false }), 'silence')
})

test('detector: el silencio ANTES de hablar no cierra la grabación (criterio 3)', () => {
  const d = createEndpointDetector()
  // 6 s sin voz: mucho más que el umbral de silencio, pero nadie ha hablado.
  assert.equal(feed(d, 6000, { active: false }), 'wait')
  assert.equal(d.heard, false)
})

test('detector: sin voz durante todo el plazo se cancela como «no-speech» (nunca como silencio)', () => {
  const d = createEndpointDetector()
  assert.equal(feed(d, DEFAULT_ENDPOINT.noSpeechMs, { active: false }), 'no-speech')
})

test('detector: una pausa breve entre frases no cierra y reinicia la cuenta de silencio', () => {
  const d = createEndpointDetector()
  feed(d, 1000, { active: true })
  assert.equal(feed(d, 1500, { active: false }), 'wait') // pausa de 1,5 s < 2 s
  assert.equal(feed(d, 500, { active: true }), 'wait') // sigue hablando
  assert.equal(feed(d, 1500, { active: false }), 'wait') // otra pausa de 1,5 s: la cuenta empezó de cero
  assert.equal(feed(d, 500, { active: false }), 'silence')
})

test('detector: un ruido corto (clic, golpe) no cuenta como haber hablado', () => {
  const d = createEndpointDetector()
  feed(d, 100, { active: true }) // 100 ms < minSpeechMs
  assert.equal(d.heard, false)
  feed(d, 1000, { active: false }) // el hueco supera speechGapMs: el acumulado se reinicia
  feed(d, 100, { active: true })
  assert.equal(d.heard, false)
  assert.equal(feed(d, DEFAULT_ENDPOINT.noSpeechMs, { active: false }), 'no-speech') // y nunca llegó a cerrar por silencio
})

test('detector: huecos entre sílabas (< speechGapMs) no impiden detectar el inicio de la frase', () => {
  const d = createEndpointDetector()
  for (let i = 0; i < 4; i++) {
    feed(d, 100, { active: true })
    feed(d, 100, { active: false }) // hueco de 100 ms
  }
  assert.equal(d.heard, true)
})

test('detector: texto de Whisper confirma la voz aunque la energía fuera baja', () => {
  const d = createEndpointDetector()
  feed(d, 100, { active: false, hasText: true })
  assert.equal(d.heard, true)
  assert.equal(feed(d, DEFAULT_ENDPOINT.silenceMs, { active: false, hasText: true }), 'silence')
})

test('detector: mientras el motor carga no corre el reloj de silencio ni el de «sin voz»', () => {
  const d = createEndpointDetector()
  assert.equal(feed(d, 20_000, { active: false, ready: false }), 'wait')
  // Voz durante la carga: queda registrada, pero el silencio solo cuenta con el motor listo.
  const e = createEndpointDetector()
  feed(e, 1000, { active: true, ready: false })
  assert.equal(feed(e, 5000, { active: false, ready: false }), 'wait')
  assert.equal(feed(e, DEFAULT_ENDPOINT.silenceMs, { active: false, ready: true }), 'silence')
})

test('detector: un ruido continuo nunca cierra por silencio; el tope de seguridad sí', () => {
  const d = createEndpointDetector()
  assert.equal(feed(d, DEFAULT_ENDPOINT.maxRecordingMs, { active: true }), 'max')
})

test('detector: umbral configurable', () => {
  const d = createEndpointDetector({ ...DEFAULT_ENDPOINT, silenceMs: 500 })
  feed(d, 1000, { active: true })
  assert.equal(feed(d, 500, { active: false }), 'silence')
})

// ---------------------------------------------------------------- resumen hablado

test('spokenSummary: texto corto intacto; largo recortado en frase y nunca por encima del tope', () => {
  assert.equal(spokenSummary('Hay 12 puntos.\nSon  dos zonas.'), 'Hay 12 puntos. Son dos zonas.')
  const long = Array.from({ length: 80 }, (_, i) => `Fila ${i} con valor ${i * 3}.`).join(' ')
  const out = spokenSummary(long)
  assert.ok(out.length <= MAX_SPOKEN_CHARS)
  assert.ok(out.endsWith('.'), out)
  // Sin signos de frase: recorta en palabra con puntos suspensivos.
  const noStops = spokenSummary('palabra '.repeat(100))
  assert.ok(noStops.length <= MAX_SPOKEN_CHARS && noStops.endsWith('…'))
  assert.equal(spokenSummary('   '), '')
})

// ---------------------------------------------------------------- máquina de estados

const run = (events: ConversationEvent[], from: ConversationState = CONVERSATION_IDLE) => events.reduce(conversationReducer, from)
const on = (events: ConversationEvent[] = []) => run([{ type: 'enable', enabled: true }, ...events])
const recordingDone = (text = 'cuántos puntos hay', result: 'done' | 'incomplete' = 'done') => {
  const s = on([{ type: 'start' }, { type: 'end' }])
  return conversationReducer(s, { type: 'finished', turn: s.turn, text, result })
}

test('estado: por defecto desactivado y en reposo; «start» sin el modo activo no hace nada (manual intacto)', () => {
  assert.equal(CONVERSATION_IDLE.enabled, false)
  assert.equal(CONVERSATION_IDLE.phase, 'idle')
  assert.equal(conversationReducer(CONVERSATION_IDLE, { type: 'start' }), CONVERSATION_IDLE)
})

test('estado: turno completo hablar → terminar → cuenta atrás → enviar', () => {
  let s = on([{ type: 'start' }])
  assert.equal(s.phase, 'listening')
  s = conversationReducer(s, { type: 'end' })
  assert.equal(s.phase, 'finishing')
  s = conversationReducer(s, { type: 'finished', turn: s.turn, text: ' cuántos puntos hay ', result: 'done' })
  assert.equal(s.phase, 'countdown')
  assert.equal(s.question, 'cuántos puntos hay')
  assert.equal(s.secondsLeft, COUNTDOWN_SECONDS)
  for (let i = 0; i < COUNTDOWN_SECONDS - 1; i++) s = conversationReducer(s, { type: 'tick', turn: s.turn })
  assert.equal(s.phase, 'countdown') // aún no se envía antes de agotar la cuenta
  s = conversationReducer(s, { type: 'tick', turn: s.turn })
  assert.equal(s.phase, 'awaiting')
  assert.equal(s.question, 'cuántos puntos hay')
  s = conversationReducer(s, { type: 'responded', turn: s.turn })
  assert.equal(s.phase, 'idle')
  assert.equal(s.enabled, true) // el modo sigue activo para otro turno
})

test('estado: «Cancelar» en la cuenta atrás impide el envío; los ticks tardíos se ignoran (criterio 4)', () => {
  let s = recordingDone()
  const turn = s.turn
  s = conversationReducer(s, { type: 'cancel' })
  assert.equal(s.phase, 'idle')
  for (let i = 0; i < 5; i++) s = conversationReducer(s, { type: 'tick', turn })
  assert.equal(s.phase, 'idle')
  assert.equal(s.question, null)
})

test('estado: «Editar» detiene el envío automático y pide abrir el editor (criterio 4)', () => {
  let s = recordingDone()
  const turn = s.turn
  s = conversationReducer(s, { type: 'edit' })
  assert.equal(s.phase, 'idle')
  assert.equal(s.openEditor, true)
  s = conversationReducer(s, { type: 'tick', turn })
  assert.equal(s.phase, 'idle')
})

test('estado: apagar el modo durante la cuenta atrás o la espera detiene el avance automático', () => {
  for (const s0 of [recordingDone(), conversationReducer(recordingDone(), { type: 'tick', turn: 1 })]) {
    const off = conversationReducer(s0, { type: 'enable', enabled: false })
    assert.equal(off.enabled, false)
    assert.equal(off.phase, 'idle')
    assert.equal(conversationReducer(off, { type: 'tick', turn: s0.turn }), off)
  }
  // Con el modo apagado, «start» no abre turno de conversación.
  assert.equal(conversationReducer(conversationReducer(recordingDone(), { type: 'enable', enabled: false }), { type: 'start' }).phase, 'idle')
})

test('estado: transcripción vacía no se envía y avisa', () => {
  const s = recordingDone('   ')
  assert.equal(s.phase, 'idle')
  assert.equal(s.notice, 'empty')
  assert.equal(s.question, null)
})

test('estado: transcripción posiblemente incompleta nunca se envía sola: abre el editor', () => {
  const s = recordingDone('cuántos pun', 'incomplete')
  assert.equal(s.phase, 'idle')
  assert.equal(s.openEditor, true)
  assert.equal(s.notice, 'incomplete')
})

test('estado: un «finished» de un turno anterior (cancelado) no resucita la cuenta atrás', () => {
  let s = on([{ type: 'start' }, { type: 'end' }])
  const stale = s.turn
  s = conversationReducer(s, { type: 'cancel' })
  s = conversationReducer(s, { type: 'start' }) // turno nuevo (el contador de turnos es monotónico)
  assert.equal(conversationReducer(s, { type: 'finished', turn: stale, text: 'hola', result: 'done' }), s)
  // Ni en la misma fase ni en la de otro turno.
  const finishing = conversationReducer(s, { type: 'end' })
  assert.equal(conversationReducer(finishing, { type: 'finished', turn: stale, text: 'hola', result: 'done' }), finishing)
})

test('estado: el mismo «finished» repetido no duplica el avance (sin envíos dobles)', () => {
  const s = recordingDone()
  const again = conversationReducer(s, { type: 'finished', turn: s.turn, text: 'cuántos puntos hay', result: 'done' })
  assert.equal(again, s)
  // Y un tick tras pasar a «awaiting» no vuelve a emitirlo.
  let t = s
  for (let i = 0; i < COUNTDOWN_SECONDS; i++) t = conversationReducer(t, { type: 'tick', turn: t.turn })
  assert.equal(t.phase, 'awaiting')
  assert.equal(conversationReducer(t, { type: 'tick', turn: t.turn }), t)
})

test('estado: abandonar (sin voz, micrófono perdido) no envía nada y avisa', () => {
  for (const notice of ['no-speech', 'mic', 'unavailable'] as const) {
    const s = on([{ type: 'start' }, { type: 'abort', notice }])
    assert.equal(s.phase, 'idle')
    assert.equal(s.notice, notice)
    assert.equal(s.question, null)
  }
})

test('estado: «finishing» colgado se resuelve devolviendo el control, solo para el turno vigente', () => {
  const s = on([{ type: 'start' }, { type: 'end' }])
  assert.equal(conversationReducer(s, { type: 'finish-timeout', turn: s.turn - 1 }), s)
  const out = conversationReducer(s, { type: 'finish-timeout', turn: s.turn })
  assert.equal(out.phase, 'idle')
  assert.equal(out.openEditor, true)
})

test('estado: respuesta o fallo de otro turno no cierra el actual', () => {
  const s = conversationReducer(
    (() => {
      let t = recordingDone()
      for (let i = 0; i < COUNTDOWN_SECONDS; i++) t = conversationReducer(t, { type: 'tick', turn: t.turn })
      return t
    })(),
    { type: 'speech-blocked' },
  )
  assert.equal(s.notice, 'speech-blocked') // el aviso no cambia la fase
  assert.equal(conversationReducer(s, { type: 'responded', turn: s.turn - 1 }), s)
  assert.equal(conversationReducer(s, { type: 'answer-failed', turn: s.turn + 1 }), s)
  assert.equal(conversationReducer(s, { type: 'answer-failed', turn: s.turn }).phase, 'idle')
})

test('estado: «terminar» manual solo actúa escuchando; «cancelar» en reposo no hace nada', () => {
  assert.equal(conversationReducer(on(), { type: 'end' }).phase, 'idle')
  const idle = on()
  assert.equal(conversationReducer(idle, { type: 'cancel' }), idle)
})

// ---------------------------------------------------------------- QA T-024: un aviso de fin repetido no borra el borrador

test('finishDisposition: solo el turno que esperaba el texto lo consume; un aviso tardío nunca borra lo que se edita', () => {
  assert.equal(finishDisposition('finishing', false), 'finish')
  assert.equal(finishDisposition('finishing', true), 'finish')
  // Turno cancelado/abandonado mientras se grababa: lo que llegue tarde se descarta.
  assert.equal(finishDisposition('idle', true), 'discard')
  // Segundo aviso (p. ej. el plazo de 4 s de useTranscription): en cualquier otra fase NO se toca el borrador.
  for (const phase of ['idle', 'listening', 'countdown', 'awaiting'] as const) assert.equal(finishDisposition(phase, false), 'ignore')
})
