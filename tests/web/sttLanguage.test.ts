// Idioma del STT: español por defecto, elecciones explícitas conservadas y `start` con idioma. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_STT_LANGUAGE, parseExplicitLanguage, parseStoredLanguage, sttStartMessage } from '../../web/src/components/voice/sttLanguage.ts'

test('Nodi ignora la preferencia heredada y siempre inicia en español', () => {
  assert.equal(DEFAULT_STT_LANGUAGE, 'es')
  for (const raw of [null, undefined, '', 'es', 'ca', 'auto', 'en', 'AUTO', 'es-ES', '{}', 'null']) {
    assert.equal(parseStoredLanguage(raw), 'es', String(raw))
  }
})

test('consumidores internos pueden elegir español o catalán explícitamente, nunca auto', () => {
  assert.equal(parseExplicitLanguage('es'), 'es')
  assert.equal(parseExplicitLanguage('ca'), 'ca')
  assert.equal(parseExplicitLanguage('auto'), 'es')
})

test('el inicio de transcripción envía el idioma seleccionado', () => {
  assert.deepEqual(JSON.parse(sttStartMessage('es')), { type: 'start', language: 'es' })
  assert.deepEqual(JSON.parse(sttStartMessage('ca')), { type: 'start', language: 'ca' })
})

test('el inicio por defecto no pide detección automática', () => {
  const message = JSON.parse(sttStartMessage(parseStoredLanguage(null)))
  assert.equal(message.language, 'es')
  assert.notEqual(message.language, 'auto')
})
