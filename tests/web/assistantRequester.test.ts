// Resiliencia del asistente (T-020): una sola petición vigente, cancelación, respuestas obsoletas, deduplicación y tiempo máximo.
// Cada prueba falla si se quita la protección correspondiente. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { ASSISTANT_IDLE, assistantReducer, viewOf, type AssistantEvent, type AssistantState } from '../../web/src/components/voice/assistantLogic.ts'
import { createAssistantRequester, type PostFn } from '../../web/src/components/voice/assistantRequester.ts'
import { ApiError, postAssistantQuery } from '../../web/src/lib/api.ts'
import type { AssistantResponse } from '../../web/src/lib/contracts.ts'

const response = (question: string): AssistantResponse => ({
  version: 1,
  status: 'ok',
  lang: 'es',
  question,
  answer: `respuesta a ${question}`,
  routed_by: 'rules',
  provider: null,
  tool: null,
  blocks: [],
  actions: [],
  tts_text: '',
  mode: 'sample',
  source: 'items.csv',
  notice: null,
  error: null,
  elapsed_ms: 1,
  remote_available: false,
})

type Call = { question: string; lang?: string; remote: boolean; signal: AbortSignal; resolve: (r: AssistantResponse) => void; reject: (e: unknown) => void }

/** Servidor falso que NO respeta `abort` (como un backend que sigue calculando y responde tarde): cada llamada se resuelve a mano. */
function harness() {
  const calls: Call[] = []
  let state: AssistantState = ASSISTANT_IDLE
  const events: AssistantEvent[] = []
  const post: PostFn = (question, lang, signal, remote) =>
    new Promise<AssistantResponse>((resolve, reject) => {
      calls.push({ question, lang, remote, signal, resolve, reject })
    })
  const requester = createAssistantRequester(post, (event) => {
    events.push(event)
    state = assistantReducer(state, event)
  })
  const settle = () => new Promise((r) => setImmediate(r))
  return { requester, calls, events, state: () => state, settle }
}

test('respuesta de una consulta ANTIGUA no pisa a la más reciente (aunque llegue después)', async () => {
  const h = harness()
  h.requester.send('uno')
  h.requester.send('dos') // sustituye a «uno»: aborta su fetch
  assert.equal(h.calls[0].signal.aborted, true)
  assert.equal(h.calls.length, 2)
  h.calls[1].resolve(response('dos'))
  await h.settle()
  assert.equal(viewOf(h.state()), 'success')
  h.calls[0].resolve(response('uno')) // el servidor «uno» termina tarde: debe ignorarse
  await h.settle()
  const s = h.state()
  assert.equal(s.phase === 'done' && s.response.question, 'dos')
})

test('cancelar vuelve al reposo, aborta el fetch y descarta la respuesta tardía', async () => {
  const h = harness()
  h.requester.send('lenta')
  assert.equal(viewOf(h.state()), 'loading')
  h.requester.cancel()
  assert.equal(h.state().phase, 'idle')
  assert.equal(h.calls[0].signal.aborted, true)
  h.calls[0].resolve(response('lenta'))
  await h.settle()
  assert.equal(h.state().phase, 'idle') // sin protección volvería a «done» tras cancelar
})

test('un fallo tardío de una consulta cancelada no muestra un error', async () => {
  const h = harness()
  h.requester.send('x')
  h.requester.cancel()
  h.calls[0].reject(new DOMException('abort', 'AbortError'))
  await h.settle()
  assert.equal(h.state().phase, 'idle')
  assert.equal(h.events.filter((e) => e.type === 'fail').length, 0)
})

test('la MISMA pregunta en vuelo no se duplica; otra pregunta sí sustituye a la anterior', () => {
  const h = harness()
  assert.equal(h.requester.send('hola', 'es'), true)
  assert.equal(h.requester.send('hola', 'es'), false) // doble clic / doble Ctrl+Enter
  assert.equal(h.calls.length, 1)
  assert.equal(h.requester.send('hola', 'ca'), true) // otro idioma = otra petición
  assert.equal(h.calls.length, 2)
  assert.equal(h.requester.send('adiós', 'ca'), true)
  assert.equal(h.calls.length, 3)
})

test('reintentar tras un fallo repite la pregunta y el idioma, y un doble clic no duplica', async () => {
  const h = harness()
  h.requester.send('top 2 por total', 'ca')
  h.calls[0].reject(new ApiError('No se pudo conectar con la API.'))
  await h.settle()
  assert.equal(viewOf(h.state()), 'failed')
  assert.equal(h.requester.retry(), true)
  assert.equal(h.requester.retry(), false) // segundo clic mientras la primera sigue en vuelo
  assert.equal(h.calls.length, 2)
  assert.deepEqual([h.calls[1].question, h.calls[1].lang], ['top 2 por total', 'ca'])
  h.calls[1].resolve(response('top 2 por total'))
  await h.settle()
  assert.equal(viewOf(h.state()), 'success')
})

test('reintentar sin haber enviado nada no hace nada; tras cancelar vuelve a lanzar la misma pregunta', async () => {
  const h = harness()
  assert.equal(h.requester.retry(), false)
  h.requester.send('abc')
  h.requester.cancel()
  assert.equal(h.requester.retry(), true)
  assert.equal(h.calls.length, 2)
  assert.equal(h.calls[1].question, 'abc')
})

test('cada fallo lleva su mensaje y no deja el estado bloqueado en «loading»', async () => {
  const h = harness()
  h.requester.send('x')
  h.calls[0].reject(new ApiError('boom'))
  await h.settle()
  const s = h.state()
  assert.equal(s.phase, 'failed')
  assert.equal(s.phase === 'failed' && s.message, 'boom')
  h.requester.send('x') // se puede volver a enviar (nada quedó «en vuelo»)
  assert.equal(h.calls.length, 2)
})

test('dispose (cerrar o desmontar) aborta y no emite eventos posteriores', async () => {
  const h = harness()
  h.requester.send('x')
  const before = h.events.length
  h.requester.dispose()
  assert.equal(h.calls[0].signal.aborted, true)
  h.calls[0].resolve(response('x'))
  await h.settle()
  assert.equal(h.events.length, before)
})

// --- cliente HTTP: tiempo máximo y cancelación --------------------------------------------------------------------------
const realFetch = globalThis.fetch
const restore = () => void (globalThis.fetch = realFetch)

/** Falla en tiempo acotado si `promise` no termina: un temporizador eliminado ya no deja el test colgado. */
const within = <T>(promise: Promise<T>, ms: number, what: string) =>
  Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`WATCHDOG: ${what} no terminó en ${ms} ms`)), ms))])

test('postAssistantQuery: si el servidor no responde, error de tiempo claro (no «loading» eterno)', async () => {
  globalThis.fetch = ((_url: string, init: RequestInit) =>
    new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('abort', 'AbortError'))))) as typeof fetch
  try {
    await assert.rejects(
      within(postAssistantQuery('q', undefined, undefined, 30), 2000, 'el temporizador del cliente'),
      (e: unknown) => e instanceof ApiError && /tardó más de/.test(e.message) && /reintentarla/.test(e.message),
    )
  } finally {
    restore()
  }
})

test('postAssistantQuery: la cancelación del usuario NO se confunde con un fallo de red ni con un tiempo agotado', async () => {
  globalThis.fetch = ((_url: string, init: RequestInit) =>
    new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('abort', 'AbortError'))))) as typeof fetch
  const controller = new AbortController()
  try {
    const pending = postAssistantQuery('q', undefined, controller.signal, 5000)
    controller.abort()
    await assert.rejects(pending, (e: unknown) => !(e instanceof ApiError) && (e as Error).name === 'AbortError')
  } finally {
    restore()
  }
})

test('postAssistantQuery: API caída = «No se pudo conectar»; abortar el temporizador no deja nada pendiente', async () => {
  globalThis.fetch = (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch
  try {
    await assert.rejects(postAssistantQuery('q', 'es'), (e: unknown) => e instanceof ApiError && /No se pudo conectar/.test(e.message))
  } finally {
    restore()
  }
})

test('postAssistantQuery: una respuesta ya cancelada no se entrega aunque el cuerpo llegue', async () => {
  const controller = new AbortController()
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => {
      controller.abort() // el usuario cancela mientras se lee el cuerpo
      return response('q')
    },
  })) as unknown as typeof fetch
  try {
    await assert.rejects(postAssistantQuery('q', undefined, controller.signal), (e: unknown) => (e as Error).name === 'AbortError')
  } finally {
    restore()
  }
})

test('postAssistantQuery: respuesta válida, 422 y forma inesperada', async () => {
  try {
    globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => response('q') })) as unknown as typeof fetch
    assert.equal((await postAssistantQuery('q', undefined)).answer, 'respuesta a q')
    globalThis.fetch = (async () => ({ ok: false, status: 422, json: async () => ({}) })) as unknown as typeof fetch
    await assert.rejects(postAssistantQuery('q', undefined), /no es válida/)
    globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ hola: 1 }) })) as unknown as typeof fetch
    await assert.rejects(postAssistantQuery('q', undefined), /inesperada/)
  } finally {
    restore()
  }
})

// --- T-021b: la autorización remota es explícita, de un solo uso y nunca se hereda -----------------------------------------
test('por defecto NINGUNA petición lleva autorización remota; solo la lleva la que la pide explícitamente', () => {
  const h = harness()
  h.requester.send('hola')
  assert.equal(h.calls[0].remote, false)
  h.requester.send('hola', 'es', true) // el usuario pulsa «Enviar a Gemini»
  assert.equal(h.calls[1].remote, true)
  assert.equal((h.state() as { remote?: boolean }).remote, true) // el estado dice que es remota (el dock lo muestra)
  h.requester.send('otra pregunta') // la siguiente NO hereda la autorización
  assert.equal(h.calls[2].remote, false)
})

test('reintentar NUNCA reenvía a un proveedor externo: tras una consulta remota fallida, el retry va sin autorización', async () => {
  const h = harness()
  h.requester.send('qué tal vamos', 'es', true)
  h.calls[0].reject(new ApiError('No se pudo conectar con la API.'))
  await h.settle()
  assert.equal(h.requester.retry(), true)
  assert.equal(h.calls[1].remote, false) // sin silenciosos reenvíos a Gemini
  assert.equal(h.calls[1].question, 'qué tal vamos')
})

test('cancelar una consulta remota no autoriza otra: ni el retry ni una pregunta editada llevan permiso', () => {
  const h = harness()
  h.requester.send('qué tal vamos', 'es', true)
  h.requester.cancel()
  assert.equal(h.calls[0].signal.aborted, true)
  h.requester.retry()
  assert.equal(h.calls[1].remote, false)
  h.requester.send('qué tal vamos esta semana', 'es') // pregunta editada: requiere una autorización nueva
  assert.equal(h.calls[2].remote, false)
})

test('doble clic en «Enviar a Gemini» = UNA sola petición; la local y la remota de la misma pregunta son distintas', () => {
  const h = harness()
  assert.equal(h.requester.send('q', 'es', true), true)
  assert.equal(h.requester.send('q', 'es', true), false) // doble clic
  assert.equal(h.calls.length, 1)
  assert.equal(h.requester.send('q', 'es', false), true) // otra clase de petición: sustituye a la anterior
  assert.equal(h.calls.length, 2)
  assert.equal(h.calls[0].signal.aborted, true)
})

test('una respuesta remota antigua (cancelada) no pisa a la respuesta local posterior', async () => {
  const h = harness()
  h.requester.send('q', 'es', true)
  h.requester.cancel()
  h.requester.send('q2', 'es')
  h.calls[1].resolve(response('q2'))
  await h.settle()
  h.calls[0].resolve(response('q')) // llega tarde
  await h.settle()
  const s = h.state()
  assert.equal(s.phase === 'done' && s.response.question, 'q2')
})

test('postAssistantQuery: allow_remote solo viaja si es true; ausente = false; el contrato antiguo sigue valiendo', async () => {
  const bodies: string[] = []
  globalThis.fetch = (async (_u: string, init: RequestInit) => {
    bodies.push(String(init.body))
    const { remote_available: _omit, ...legacy } = response('q') // un backend anterior no envía remote_available
    return { ok: true, status: 200, json: async () => legacy }
  }) as unknown as typeof fetch
  try {
    const legacy = await postAssistantQuery('q', 'es')
    assert.equal(legacy.remote_available, false) // se normaliza
    await postAssistantQuery('q', undefined, undefined, undefined, false)
    await postAssistantQuery('q', 'ca', undefined, undefined, true)
    assert.deepEqual(bodies.map((b) => JSON.parse(b)), [{ question: 'q', lang: 'es' }, { question: 'q' }, { question: 'q', lang: 'ca', allow_remote: true }])
    globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ ...response('q'), remote_available: 'yes' }) })) as unknown as typeof fetch
    await assert.rejects(postAssistantQuery('q', undefined), /inesperada/) // un valor no booleano se rechaza
  } finally {
    restore()
  }
})
