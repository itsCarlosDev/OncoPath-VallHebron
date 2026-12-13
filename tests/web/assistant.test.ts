// Lógica pura del asistente en la interfaz: estados, acciones permitidas, voz y validación de la respuesta. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ASSISTANT_IDLE,
  assistantReducer,
  canSend,
  languageForRequest,
  pickVoice,
  resolveAction,
  viewOf,
  visibleActions,
  voiceAvailability,
  type AssistantState,
  type VoiceLike,
} from '../../web/src/components/voice/assistantLogic.ts'
import { isDockBusy } from '../../web/src/components/voice/dockLayout.ts'
import { isAssistantResponse } from '../../web/src/lib/api.ts'
import type { AssistantResponse } from '../../web/src/lib/contracts.ts'

const response = (patch: Partial<AssistantResponse> = {}): AssistantResponse => ({
  version: 1,
  status: 'ok',
  lang: 'es',
  question: 'resumen',
  answer: 'El conjunto tiene 5 filas.',
  routed_by: 'rules',
  provider: null,
  tool: { name: 'dataset_summary', params: {} },
  blocks: [
    { type: 'kpi', label: 'Filas', value: '5', hint: null },
    { type: 'table', caption: 'Resumen', columns: [{ key: 'group', header: 'Grupo' }], rows: [{ group: 'north' }], truncated: false },
  ],
  actions: [],
  tts_text: 'El conjunto tiene 5 filas.',
  mode: 'sample',
  source: 'items.csv',
  notice: null,
  error: null,
  elapsed_ms: 3,
  remote_available: false,
  ...patch,
})

// 1 ---------------------------------------------------------------------------------------------------------------
test('canSend: vacío, solo espacios, demasiado largo o bloqueado no se envían', () => {
  assert.equal(canSend('hola', false), true)
  assert.equal(canSend('', false), false)
  assert.equal(canSend('   \n ', false), false)
  assert.equal(canSend('a'.repeat(2000), false), true)
  assert.equal(canSend('a'.repeat(2001), false), false)
  assert.equal(canSend('hola', true), false)
})

test('languageForRequest: manda el idioma efectivo de transcripción', () => {
  assert.equal(languageForRequest('ca'), 'ca')
  assert.equal(languageForRequest('es'), 'es')
})

// 2 ---------------------------------------------------------------------------------------------------------------
test('reducer: flujo feliz idle → loading → done', () => {
  let s: AssistantState = assistantReducer(ASSISTANT_IDLE, { type: 'send', question: 'q', requestId: 1 })
  assert.equal(viewOf(s), 'loading')
  s = assistantReducer(s, { type: 'resolve', requestId: 1, response: response() })
  assert.equal(viewOf(s), 'success')
})

test('reducer: cancelar descarta la respuesta tardía; una petición vieja no pisa a la nueva', () => {
  let s: AssistantState = assistantReducer(ASSISTANT_IDLE, { type: 'send', question: 'q1', requestId: 1 })
  s = assistantReducer(s, { type: 'cancel' })
  assert.equal(s.phase, 'idle')
  s = assistantReducer(s, { type: 'resolve', requestId: 1, response: response() })
  assert.equal(s.phase, 'idle') // llegó tarde: ignorada

  s = assistantReducer(s, { type: 'send', question: 'q2', requestId: 2 })
  s = assistantReducer(s, { type: 'send', question: 'q3', requestId: 3 })
  s = assistantReducer(s, { type: 'resolve', requestId: 2, response: response({ question: 'q2' }) })
  assert.equal(viewOf(s), 'loading') // la de q2 ya no vale
  s = assistantReducer(s, { type: 'fail', requestId: 2, message: 'x' })
  assert.equal(viewOf(s), 'loading')
  s = assistantReducer(s, { type: 'fail', requestId: 3, message: 'sin conexión' })
  assert.equal(viewOf(s), 'failed')
  assert.equal(s.phase === 'failed' && s.question, 'q3') // el retry conoce la pregunta
})

test('viewOf distingue éxito, vacío, sin coincidencia y error del servidor', () => {
  const done = (r: AssistantResponse): AssistantState => ({ phase: 'done', question: r.question, response: r })
  assert.equal(viewOf(done(response())), 'success')
  assert.equal(viewOf(done(response({ status: 'empty' }))), 'empty')
  assert.equal(viewOf(done(response({ status: 'no_match' }))), 'no_match')
  assert.equal(viewOf(done(response({ status: 'error' }))), 'error')
})

// 3 ---------------------------------------------------------------------------------------------------------------
test('resolveAction: solo rutas permitidas Y existentes; nada de URLs libres', () => {
  const routes = [
    { id: 'map', path: '/mapa' },
    { id: 'dashboard', path: '/' },
  ]
  assert.equal(resolveAction({ type: 'navigate', route_id: 'map', label: 'Ver' }, routes), '/mapa')
  assert.equal(resolveAction({ type: 'navigate', route_id: 'dashboard', label: 'x' }, routes), null) // existe pero no está permitida
  assert.equal(resolveAction({ type: 'navigate', route_id: 'https://evil.example', label: 'x' }, routes), null)
  assert.equal(resolveAction({ type: 'navigate', route_id: 'map', label: 'x' }, [{ id: 'dashboard', path: '/' }]), null) // permitida pero no existe
  assert.equal(resolveAction({ type: 'download', route_id: 'map', label: 'x' } as never, routes), null)
})

// 4 ---------------------------------------------------------------------------------------------------------------
const v = (lang: string, localService: boolean, extra: Partial<VoiceLike> = {}): VoiceLike => ({ lang, localService, ...extra })

test('voz: prefiere locales y no usa voces en línea sin consentimiento', () => {
  const voices = [v('es-ES', false, { name: 'remota' }), v('es-MX', true, { name: 'local' }), v('ca-ES', false)]
  assert.equal(pickVoice(voices, 'es', false)?.name, 'local')
  assert.equal(voiceAvailability(voices, 'es'), 'local')
  assert.equal(pickVoice(voices, 'ca', false), null) // solo en línea: bloqueada
  assert.equal(voiceAvailability(voices, 'ca'), 'remote-only')
  assert.equal(pickVoice(voices, 'ca', true)?.lang, 'ca-ES') // con consentimiento
  assert.equal(pickVoice(voices, 'en', true), null)
  assert.equal(voiceAvailability(voices, 'en'), 'none')
})

test('voz: sin voces (lista aún vacía) y formatos de idioma con guion bajo', () => {
  assert.equal(pickVoice([], 'es', true), null)
  assert.equal(voiceAvailability([], 'es'), 'none')
  assert.equal(pickVoice([v('ca_ES', true)], 'ca', false)?.lang, 'ca_ES')
  const withDefault = [v('es-ES', true, { name: 'a' }), v('es-ES', true, { name: 'b', default: true })]
  assert.equal(pickVoice(withDefault, 'es', false)?.name, 'b')
})

test('isDockBusy: con la respuesta abierta el dock no se minimiza', () => {
  const idle = { micOn: false, finishing: false, composerOpen: false, hasLive: false, pending: false, micError: false }
  assert.equal(isDockBusy(idle), false)
  assert.equal(isDockBusy({ ...idle, answerOpen: true }), true)
})

// 5 ---------------------------------------------------------------------------------------------------------------
test('isAssistantResponse acepta la forma del contrato', () => {
  assert.equal(isAssistantResponse(response()), true)
  assert.equal(isAssistantResponse(response({ status: 'no_match', tool: null, blocks: [], provider: 'gemini:x', routed_by: 'llm' })), true)
  assert.equal(isAssistantResponse(response({ error: { code: 'config', message: 'm', retryable: false } })), true)
  assert.equal(isAssistantResponse(response({ actions: [{ type: 'navigate', route_id: 'map', label: 'Ver' }] })), true)
})

test('isAssistantResponse rechaza respuestas malformadas', () => {
  const bad = (patch: Record<string, unknown>) => isAssistantResponse({ ...response(), ...patch })
  assert.equal(isAssistantResponse(null), false)
  assert.equal(isAssistantResponse('hola'), false)
  assert.equal(bad({ version: 2 }), false)
  assert.equal(bad({ status: 'weird' }), false)
  assert.equal(bad({ lang: 'fr' }), false)
  assert.equal(bad({ routed_by: 'magic' }), false)
  assert.equal(bad({ blocks: [{ type: 'html', value: '<b>' }] }), false)
  assert.equal(bad({ blocks: [{ type: 'kpi', label: 'a', value: 5, hint: null }] }), false)
  assert.equal(bad({ actions: [{ type: 'open_url', route_id: 'x', label: 'y' }] }), false)
  assert.equal(bad({ error: { code: 'boom', message: 'm', retryable: true } }), false)
  assert.equal(bad({ tool: { name: 3, params: {} } }), false)
  assert.equal(bad({ elapsed_ms: '3' }), false)
  const { answer: _answer, ...withoutAnswer } = response()
  assert.equal(isAssistantResponse(withoutAnswer), false)
})

// 6 · T-021: respuestas hostiles o desmesuradas se rechazan (no congelan ni rompen la interfaz) ------------------------
test('isAssistantResponse: límites de tamaño (filas, bloques, columnas, textos, acciones)', () => {
  const bad = (patch: Record<string, unknown>) => isAssistantResponse({ ...response(), ...patch })
  const table = (rows: number, cols = 1) => ({
    type: 'table',
    caption: 'c',
    columns: Array.from({ length: cols }, (_, i) => ({ key: `k${i}`, header: 'h' })),
    rows: Array.from({ length: rows }, () => Object.fromEntries(Array.from({ length: cols }, (_, i) => [`k${i}`, 'v']))),
    truncated: false,
  })
  assert.equal(bad({ blocks: [table(100)] }), true) // el límite exacto sigue siendo válido
  assert.equal(bad({ blocks: [table(101)] }), false)
  assert.equal(bad({ blocks: [table(1, 13)] }), false)
  assert.equal(bad({ blocks: Array.from({ length: 21 }, () => ({ type: 'kpi', label: 'a', value: '1', hint: null })) }), false)
  assert.equal(bad({ blocks: [{ type: 'kpi', label: 'a', value: 'x'.repeat(501), hint: null }] }), false)
  assert.equal(bad({ blocks: [{ ...table(1), rows: [{ k0: 'x'.repeat(501) }] }] }), false)
  assert.equal(bad({ answer: 'x'.repeat(5001) }), false)
  assert.equal(bad({ tts_text: 'x'.repeat(2001) }), false)
  assert.equal(bad({ question: 'x'.repeat(2001) }), false)
  assert.equal(bad({ notice: 'x'.repeat(5001) }), false)
  const action = { type: 'navigate', route_id: 'map', label: 'Ver' }
  assert.equal(bad({ actions: Array.from({ length: 6 }, () => action) }), false)
  assert.equal(bad({ actions: [{ ...action, route_id: 'x'.repeat(65) }] }), false)
})

test('isAssistantResponse: tipos numéricos y valores no finitos', () => {
  const bad = (patch: Record<string, unknown>) => isAssistantResponse({ ...response(), ...patch })
  assert.equal(bad({ elapsed_ms: NaN }), false)
  assert.equal(bad({ elapsed_ms: Infinity }), false)
  assert.equal(bad({ elapsed_ms: '3' }), false)
  assert.equal(bad({ version: '1' }), false)
  // Los KPI son texto ya formateado: un número crudo (o NaN) no es un valor válido
  assert.equal(bad({ blocks: [{ type: 'kpi', label: 'a', value: NaN, hint: null }] }), false)
  assert.equal(bad({ blocks: [{ type: 'kpi', label: 'a', value: 42, hint: null }] }), false)
})

test('isAssistantResponse: JSON con claves peligrosas o campos extra no cambia el resultado ni contamina prototipos', () => {
  const hostile = JSON.parse(JSON.stringify(response()).replace('"mode":"sample"', '"mode":"sample","__proto__":{"polluted":true},"constructor":{"x":1}'))
  assert.equal(isAssistantResponse(hostile), true) // campos desconocidos se ignoran, no se leen
  assert.equal(({} as Record<string, unknown>).polluted, undefined)
  assert.equal(isAssistantResponse(JSON.parse('{"__proto__":{"version":1}}')), false)
  assert.equal(isAssistantResponse([]), false)
  assert.equal(isAssistantResponse(Object.create(null)), false)
})

test('resolveAction: ningún id con forma de URL, ruta o comando es navegable', () => {
  const routes = [{ id: 'map', path: '/mapa' }, { id: 'datos', path: '/datos' }]
  for (const id of ['https://evil.example', '//evil.example', 'javascript:alert(1)', '/mapa', '../mapa', 'map ', 'MAP', 'map\0', '']) {
    assert.equal(resolveAction({ type: 'navigate', route_id: id, label: 'x' }, routes), null, id)
  }
  assert.equal(resolveAction({ type: 'navigate', route_id: 'map', label: 'x' }, routes), '/mapa')
})

// 7 · T-021b: vista de «consulta remota pendiente de autorización» ------------------------------------------------------
test('viewOf: no_match con proveedor disponible = needs_remote (se OFRECE); sin él, no_match', () => {
  const done = (r: AssistantResponse): AssistantState => ({ phase: 'done', question: r.question, response: r })
  assert.equal(viewOf(done(response({ status: 'no_match', remote_available: true }))), 'needs_remote')
  assert.equal(viewOf(done(response({ status: 'no_match', remote_available: false }))), 'no_match')
  assert.equal(viewOf(done(response({ status: 'ok', remote_available: false }))), 'success')
  assert.equal(viewOf(done(response({ status: 'error', remote_available: false }))), 'error')
  assert.equal(viewOf(done(response({ status: 'ok' }))), 'success') // una respuesta resuelta nunca pide autorización
})

test('el estado «consultando» distingue la consulta remota de la local (el dock no presenta lo remoto como local)', () => {
  const local = assistantReducer(ASSISTANT_IDLE, { type: 'send', question: 'q', requestId: 1 })
  const remote = assistantReducer(ASSISTANT_IDLE, { type: 'send', question: 'q', requestId: 2, remote: true })
  assert.equal(local.phase === 'loading' && local.remote, false)
  assert.equal(remote.phase === 'loading' && remote.remote, true)
})

test('isAssistantResponse: remote_available es opcional (compat.) pero, si viene, debe ser booleano', () => {
  const { remote_available: _omit, ...legacy } = response()
  assert.equal(isAssistantResponse(legacy), true)
  assert.equal(isAssistantResponse(response({ remote_available: true })), true)
  assert.equal(isAssistantResponse({ ...response(), remote_available: 'true' }), false)
  assert.equal(isAssistantResponse({ ...response(), remote_available: 1 }), false)
})

// 8 · T-022: solo se pintan acciones permitidas, existentes, únicas y acotadas ----------------------------------------------
test('visibleActions: filtra ids inválidos o manipulados y no duplica destinos', () => {
  const routes = [{ id: 'map', path: '/mapa' }, { id: 'datos', path: '/datos' }]
  const nav = (route_id: string, label = 'x') => ({ type: 'navigate' as const, route_id, label })
  const shown = visibleActions([nav('https://evil.example'), nav('map', 'Ver en mapa'), nav('map', 'otra vez'), nav('../x'), nav('datos'), { type: 'download', route_id: 'map', label: 'x' } as never], routes)
  assert.deepEqual(shown.map((s) => [s.action.route_id, s.path]), [['map', '/mapa']]) // `datos` existe pero no está permitida
  assert.equal(shown[0].action.label, 'Ver en mapa') // gana la primera aparición
  assert.deepEqual(visibleActions([], routes), [])
  assert.deepEqual(visibleActions([nav('evil')], routes), []) // nada que pintar: no hay enlace engañoso
  assert.deepEqual(visibleActions([nav('map')], []), []) // permitida pero la ruta no existe en la app
})
