// Política de aparición, cierre y persistencia de los coachmarks. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_REMINDER_AFTER_MS, EMPTY_RECORD, MAX_SHOWS, loadRecord, parseRecord, recordDismissed, recordShown, recordUsed, resetMemory, saveRecord, shouldShow, storageKey } from '../../web/src/components/onboarding/coachmarkPolicy.ts'
import type { CoachmarkRecord, KeyValueStorage } from '../../web/src/components/onboarding/coachmarkPolicy.ts'
import { AI_DOCK_COACHMARK } from '../../web/src/components/onboarding/coachmarks.ts'

const H = 60 * 60 * 1000
const base = { eligible: true, shownThisSession: false, now: 1_000_000_000 }

test('primera oportunidad adecuada: se muestra', () => {
  assert.equal(shouldShow({ ...base, record: EMPTY_RECORD }), true)
})

test('nunca si las condiciones de la interfaz no lo permiten o ya se mostró en esta sesión', () => {
  assert.equal(shouldShow({ ...base, record: EMPTY_RECORD, eligible: false }), false)
  assert.equal(shouldShow({ ...base, record: EMPTY_RECORD, shownThisSession: true }), false)
})

test('descartado expresamente o función ya usada: no se insiste, ni en la primera ni en el recordatorio', () => {
  assert.equal(shouldShow({ ...base, record: recordDismissed(EMPTY_RECORD) }), false)
  assert.equal(shouldShow({ ...base, record: recordUsed(EMPTY_RECORD) }), false)
  const shown = recordShown(EMPTY_RECORD, base.now - 100 * H)
  assert.equal(shouldShow({ ...base, record: recordDismissed(shown) }), false)
  assert.equal(shouldShow({ ...base, record: recordUsed(shown) }), false)
})

test('recordatorio: solo uno, solo pasado el plazo, y nunca más', () => {
  const first = recordShown(EMPTY_RECORD, base.now - 1 * H)
  assert.equal(shouldShow({ ...base, record: first }), false, 'recarga al poco: no repite')
  const later = recordShown(EMPTY_RECORD, base.now - DEFAULT_REMINDER_AFTER_MS)
  assert.equal(shouldShow({ ...base, record: later }), true, 'cumplido el plazo: un recordatorio')
  const second = recordShown(later, base.now)
  assert.equal(second.shownCount, MAX_SHOWS)
  assert.equal(shouldShow({ ...base, record: second, now: base.now + 1000 * H }), false, 'máximo dos apariciones')
})

test('fecha ausente o en el futuro: no hay recordatorio (no se insiste por un dato dudoso)', () => {
  assert.equal(shouldShow({ ...base, record: { ...EMPTY_RECORD, shownCount: 1, lastShownAt: null } }), false)
  assert.equal(shouldShow({ ...base, record: { ...EMPTY_RECORD, shownCount: 1, lastShownAt: base.now + 5 * H } }), false)
})

test('registro persistido: ida y vuelta, y valores corruptos = estado inicial', () => {
  const store = new Map<string, string>()
  const storage: KeyValueStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) }
  resetMemory()
  const rec: CoachmarkRecord = { dismissed: true, used: false, shownCount: 1, lastShownAt: 123 }
  saveRecord('x', rec, storage)
  assert.deepEqual(loadRecord('x', storage), rec)
  assert.ok(store.has(storageKey('x')))
  for (const bad of ['', 'no es json', 'null', '[]', '{"v":99}', '{"v":1,"shownCount":"3"}']) {
    const parsed = parseRecord(bad)
    assert.equal(parsed.dismissed, false, bad)
    assert.equal(parsed.shownCount, 0, bad)
  }
  assert.equal(parseRecord('{"v":1,"shownCount":-4,"lastShownAt":"x"}').lastShownAt, null)
})

test('almacenamiento bloqueado: no lanza y se conserva en memoria durante la sesión', () => {
  const blocked: KeyValueStorage = {
    getItem: () => {
      throw new Error('SecurityError')
    },
    setItem: () => {
      throw new Error('QuotaExceeded')
    },
  }
  resetMemory()
  assert.deepEqual(loadRecord('y', blocked), EMPTY_RECORD)
  assert.doesNotThrow(() => saveRecord('y', recordDismissed(EMPTY_RECORD), blocked))
  assert.equal(loadRecord('y', blocked).dismissed, true, 'no se vuelve a insistir en esta sesión')
  assert.deepEqual(loadRecord('z', null), EMPTY_RECORD, 'sin almacenamiento disponible')
})

test('mensaje del AI Dock: honesto (sin prometer IA ni transcripción segura) y adaptado a la capacidad real', () => {
  const normal = AI_DOCK_COACHMARK.body({})
  assert.match(AI_DOCK_COACHMARK.title, /¿Sabías que puedes hablarme\?/)
  assert.match(normal, /Pulsa aquí para dictar una pregunta/)
  assert.match(normal, /cuando está instalado/)
  assert.match(normal, /Todavía no hay respuestas de IA/)
  const down = AI_DOCK_COACHMARK.body({ sttUnavailable: true })
  assert.match(down, /no está disponible/)
  assert.doesNotMatch(down, /Pulsa aquí para dictar/)
  assert.equal(AI_DOCK_COACHMARK.actionLabel, 'Abrir asistente')
})
