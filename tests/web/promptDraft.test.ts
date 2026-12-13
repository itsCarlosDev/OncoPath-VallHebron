// Regresión del borrador de la pregunta dictada (acumulación, ediciones, sesiones, descartes). node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyEvent,
  createDraftStore,
  discard,
  draftText,
  dropPartial,
  EMPTY_DRAFT,
  editText,
  isDraftEmpty,
  joinParts,
  nextFinish,
  promotePartial,
  shouldOpenComposer,
  startSession,
  wordCount,
  type DraftEvent,
  type DraftState,
} from '../../web/src/components/voice/promptDraft.ts'

const fin = (session: number, seq: number, text: string): DraftEvent => ({ session, kind: 'final', seq, text })
const par = (session: number, seq: number, text: string): DraftEvent => ({ session, kind: 'partial', seq, text })
const run = (state: DraftState, events: DraftEvent[]) => events.reduce(applyEvent, state)
const fresh = (session = 1) => startSession(EMPTY_DRAFT, session)

// 1 ----------------------------------------------------------------------------------------------------------------
test('una frase corta: el provisional no es texto confirmado y el final lo sustituye sin duplicar', () => {
  let s = run(fresh(), [par(1, 0, 'hola')])
  assert.equal(draftText(s), '') // el provisional no entra en el texto editable
  assert.equal(s.partial?.text, 'hola')
  s = run(s, [fin(1, 0, 'Hola mundo.')])
  assert.equal(draftText(s), 'Hola mundo.')
  assert.equal(s.partial, null)
  assert.equal(wordCount(draftText(s)), 2)
})

// 2 ----------------------------------------------------------------------------------------------------------------
test('más de ocho segmentos finales conservan TAMBIÉN los primeros (sin el límite de subtítulos)', () => {
  const events = Array.from({ length: 25 }, (_, i) => fin(1, i, `frase${i}.`))
  const text = draftText(run(fresh(), events))
  assert.ok(text.startsWith('frase0. frase1.'))
  assert.ok(text.endsWith('frase23. frase24.'))
  for (let i = 0; i < 25; i++) assert.equal(text.split(`frase${i}.`).length - 1, 1, `frase${i} exactamente una vez`)
})

// 3 ----------------------------------------------------------------------------------------------------------------
test('dictado prolongado (≈5 min, 120 frases, con pausas y llegada desordenada): orden correcto y nada se pierde', () => {
  const events: DraftEvent[] = []
  for (let i = 0; i < 120; i++) {
    events.push(par(1, i, `fr${i} prov`), par(1, i, `fr${i} prov más`))
    events.push(fin(1, i, `fr${i}.`))
  }
  // dos finales llegan desordenados (el segundo antes que el primero)
  const swapped = [...events]
  const a = swapped.findIndex((e) => e.kind === 'final' && e.seq === 40)
  const b = swapped.findIndex((e) => e.kind === 'final' && e.seq === 41)
  ;[swapped[a], swapped[b]] = [swapped[b], swapped[a]]
  const s = run(fresh(), swapped)
  const words = draftText(s).split(' ')
  assert.equal(words.length, 120)
  assert.deepEqual(words.slice(0, 3), ['fr0.', 'fr1.', 'fr2.'])
  assert.deepEqual(words.slice(38, 44), ['fr38.', 'fr39.', 'fr40.', 'fr41.', 'fr42.', 'fr43.']) // orden por seq
  assert.equal(words.at(-1), 'fr119.')
})

// 4 ----------------------------------------------------------------------------------------------------------------
test('parciales corregidos varias veces: solo hay uno vigente y el final lo sustituye (sin palabras repetidas)', () => {
  let s = run(fresh(), [par(1, 0, 'quiero saber'), par(1, 0, 'quiero saber cuántos'), par(1, 0, 'quiero saber cuántas')])
  assert.equal(s.partial?.text, 'quiero saber cuántas')
  assert.equal(draftText(s), '')
  s = run(s, [fin(1, 0, 'Quiero saber cuántas ventas hubo.')])
  assert.equal(draftText(s), 'Quiero saber cuántas ventas hubo.')
  assert.equal(s.partial, null)
  // un parcial tardío de esa frase ya confirmada no la reabre ni la duplica
  s = run(s, [par(1, 0, 'quiero saber cuántas ventas')])
  assert.equal(s.partial, null)
  assert.equal(draftText(s), 'Quiero saber cuántas ventas hubo.')
})

// 5 ----------------------------------------------------------------------------------------------------------------
test('final tardío tras «Detener» (misma sesión) se incorpora UNA sola vez; el de una sesión anterior se ignora', () => {
  let s = run(fresh(1), [fin(1, 0, 'Primera.'), par(1, 1, 'segunda frase en cur')])
  s = run(s, [fin(1, 1, 'Segunda frase en curso.')]) // llega después de pulsar «Detener» (flush del servidor)
  s = run(s, [fin(1, 1, 'Segunda frase en curso.')]) // retransmisión duplicada
  assert.equal(draftText(s), 'Primera. Segunda frase en curso.')
  // el usuario empieza otra sesión: un final rezagado de la sesión 1 no debe mezclarse
  const next = startSession(s, 2)
  assert.equal(applyEvent(next, fin(1, 2, 'Rezagada de otra sesión.')), next)
  assert.equal(draftText(next), 'Primera. Segunda frase en curso.')
})

// 6 ----------------------------------------------------------------------------------------------------------------
test('finalización: estados de «Detener», timeout y conexión perdida; cuándo se abre el editor', () => {
  assert.equal(nextFinish('idle', 'stop-sent'), 'finishing')
  assert.equal(nextFinish('finishing', 'closed'), 'done')
  assert.equal(nextFinish('finishing', 'timeout'), 'incomplete')
  assert.equal(nextFinish('idle', 'lost'), 'incomplete')
  assert.equal(nextFinish('done', 'begin'), 'idle')
  assert.equal(nextFinish('idle', 'closed'), 'idle') // un cierre sin «Detener» no finaliza nada
  assert.equal(shouldOpenComposer('done', false), true)
  assert.equal(shouldOpenComposer('incomplete', false), true)
  assert.equal(shouldOpenComposer('done', true), false) // silencio: no hay nada que revisar
  assert.equal(shouldOpenComposer('finishing', false), false) // aún se espera el final pendiente
})

test('timeout: lo último reconocido (provisional) se CONSERVA; en un cierre normal un provisional sin final se descarta', () => {
  const s = run(fresh(), [fin(1, 0, 'Se oyó esto.'), par(1, 1, 'y esto a medias')])
  assert.equal(draftText(promotePartial(s)), 'Se oyó esto. y esto a medias')
  assert.equal(draftText(dropPartial(s)), 'Se oyó esto.')
  assert.equal(promotePartial(s).partial, null)
  // un final posterior de la misma frase no la duplica
  assert.equal(draftText(run(promotePartial(s), [fin(1, 1, 'Y esto a medias.')])), 'Se oyó esto. Y esto a medias.')
})

// 7 ----------------------------------------------------------------------------------------------------------------
test('editar y seguir dictando no pierde las correcciones; lo tardío de lo ya corregido no las pisa', () => {
  let s = run(fresh(1), [fin(1, 0, 'Cuantos clientes compro en mayo'), fin(1, 1, 'por zona.')])
  s = editText(s, '¿Cuántos clientes compraron en mayo\npor zona?') // corrección manual (con salto de línea)
  assert.equal(draftText(s), '¿Cuántos clientes compraron en mayo\npor zona?')
  // llega tarde un final de una frase ya plegada: NO sobrescribe la edición
  const late = applyEvent(s, fin(1, 1, 'por zona.'))
  assert.equal(late, s)
  // vuelve a dictar: se AÑADE al borrador, con las correcciones intactas
  s = run(startSession(s, 2), [fin(2, 0, 'Y además por canal.')])
  assert.equal(draftText(s), '¿Cuántos clientes compraron en mayo\npor zona? Y además por canal.')
  // una segunda edición posterior también se conserva
  s = editText(s, draftText(s) + ' Gracias.')
  assert.ok(draftText(startSession(s, 3)).endsWith('Gracias.'))
})

test('si la edición termina en salto de línea, lo dictado después no añade un espacio de más', () => {
  assert.equal(joinParts('Línea uno.\n', 'Dos.'), 'Línea uno.\nDos.')
  assert.equal(joinParts('', 'solo'), 'solo')
  assert.equal(joinParts('a', ''), 'a')
})

// 8 ----------------------------------------------------------------------------------------------------------------
test('cerrar y reabrir el editor no toca el borrador: el estado es idempotente y estable', () => {
  const s = run(fresh(), [fin(1, 0, 'Pregunta completa.')])
  const again = applyEvent(s, fin(1, 0, 'Pregunta completa.')) // misma información: mismo objeto (sin renders)
  assert.equal(again, s)
  assert.equal(editText(s, draftText(s)), s) // el eco de un textarea controlado no cambia nada
  assert.equal(dropPartial(s), s)
})

// 9 ----------------------------------------------------------------------------------------------------------------
test('descartar e iniciar una pregunta nueva: lo tardío de lo descartado se ignora; lo nuevo entra', () => {
  let s = run(fresh(1), [fin(1, 0, 'Vieja uno.'), par(1, 1, 'vieja dos en curso')])
  s = discard(s)
  assert.equal(isDraftEmpty(s), true)
  assert.equal(s.partial, null)
  // si el micrófono seguía abierto, llegan actualizaciones tardías de las frases descartadas: no reabren nada
  assert.equal(applyEvent(s, fin(1, 1, 'Vieja dos en curso.')), s)
  assert.equal(applyEvent(s, par(1, 0, 'vieja uno')), s)
  // una frase NUEVA de la misma sesión sí se acepta
  assert.equal(draftText(applyEvent(s, fin(1, 2, 'Nueva pregunta.'))), 'Nueva pregunta.')
  // y una sesión nueva empieza de cero
  assert.equal(draftText(run(startSession(s, 2), [fin(2, 0, 'Otra.')])), 'Otra.')
})

// 10 ---------------------------------------------------------------------------------------------------------------
test('duplicados y sesiones anteriores: ni repiten contenido ni se mezclan', () => {
  let s = fresh(5)
  s = run(s, [fin(5, 0, 'Uno.'), fin(5, 0, 'Uno.'), fin(5, 1, 'Dos.'), fin(5, 1, 'Dos.'), fin(4, 0, 'Sesión vieja.'), fin(6, 0, 'Futura.')])
  assert.equal(draftText(s), 'Uno. Dos.')
  // una corrección real del mismo segmento SÍ reemplaza (no se acumula la versión vieja)
  assert.equal(draftText(applyEvent(s, fin(5, 1, 'Dos corregida.'))), 'Uno. Dos corregida.')
  // eventos vacíos no hacen nada
  assert.equal(applyEvent(s, fin(5, 2, '   ')), s)
})

// almacén ----------------------------------------------------------------------------------------------------------
test('almacén: avisa solo cuando hay cambios y expone el texto validado para la futura consulta a la IA', () => {
  const store = createDraftStore()
  let notified = 0
  const off = store.subscribe(() => notified++)
  store.startSession(1)
  store.applyEvent(fin(1, 0, '  ¿Cuántas ventas hubo?  '))
  store.applyEvent(fin(1, 0, '¿Cuántas ventas hubo?')) // duplicado: sin aviso
  assert.equal(notified, 2)
  assert.equal(store.getPromptText(), '¿Cuántas ventas hubo?')
  store.edit('¿Cuántas ventas hubo en 2025?')
  assert.equal(store.getPromptText(), '¿Cuántas ventas hubo en 2025?')
  store.discard()
  assert.equal(store.getPromptText(), '')
  off()
  store.applyEvent(fin(1, 5, 'Tras desuscribir'))
  assert.equal(notified, 4)
})
