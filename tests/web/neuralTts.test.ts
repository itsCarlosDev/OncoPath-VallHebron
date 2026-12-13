// Voz neuronal local (Piper): elección de motor, reproductor Web Audio (nivel real, cancelación, errores) y fallback a Web
// Speech en el store. Todo con dobles de prueba: ni red, ni audio, ni navegador. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import type { TtsStatusResult, TtsVoice } from '../../web/src/lib/contracts.ts'
import { isTtsStatusResult } from '../../web/src/lib/api.ts'
import {
  chooseEngine,
  describeNeuralVoice,
  neuralURI,
  parseNeuralURI,
  usableNeuralVoices,
} from '../../web/src/components/voice/neuralVoices.ts'
import {
  createNeuralPlayer,
  levelFromRms,
  rmsOf,
  smoothLevel,
  type AnalyserLike,
  type ContextLike,
  type NeuralFailure,
  type NeuralPlayer,
  type SourceLike,
} from '../../web/src/components/voice/neuralTts.ts'
import { DEFAULT_PREFS, type VoiceInfo } from '../../web/src/components/voice/speechPrefs.ts'

const ES: TtsVoice = { id: 'es_ES-davefx-medium', name: 'Dave (castellano)', lang: 'es', installed: true, license: 'CC0 1.0', attribution: 'Voz Piper es_ES davefx' }
const CA: TtsVoice = { id: 'ca_ES-upc_ona-medium', name: 'Ona (català)', lang: 'ca', installed: true, license: 'CC BY-SA 3.0 ES', attribution: 'Corpus UPC/FestCat' }
const status = (over: Partial<TtsStatusResult> = {}): TtsStatusResult => ({ available: true, reason: 'ok', engine: 'piper', voices: [ES, CA], detail: 'ok', ...over })
const bv = (voiceURI: string, lang: string, localService = true): VoiceInfo => ({ voiceURI, name: voiceURI, lang, localService })
const tick = () => new Promise((resolve) => setImmediate(resolve))

// 1 · identificadores y elección de motor ------------------------------------------------------------------------------
test('identificadores: solo ids del catálogo; lo que no empieza por neural: es una voz del navegador', () => {
  assert.equal(neuralURI(ES.id), 'neural:es_ES-davefx-medium')
  assert.equal(parseNeuralURI('neural:es_ES-davefx-medium'), ES.id)
  assert.equal(parseNeuralURI('Microsoft Helena'), null)
  assert.equal(parseNeuralURI('neural:../../etc'), null)
  assert.equal(parseNeuralURI('neural:'), null)
  assert.equal(parseNeuralURI(undefined), null)
  assert.equal(describeNeuralVoice(ES), 'Dave (castellano) · es · neuronal local (Piper)')
})

test('voces utilizables: motor disponible, voz instalada e idioma correcto', () => {
  assert.deepEqual(usableNeuralVoices(status(), 'es').map((v) => v.id), [ES.id])
  assert.deepEqual(usableNeuralVoices(status(), 'ca').map((v) => v.id), [CA.id])
  assert.deepEqual(usableNeuralVoices(status(), 'en'), []) // no hay voz inglesa: ese idioma sigue con el navegador
  assert.deepEqual(usableNeuralVoices(status({ voices: [{ ...ES, installed: false }] }), 'es'), [])
  assert.deepEqual(usableNeuralVoices(status({ available: false, reason: 'missing-package' }), 'es'), [])
  assert.deepEqual(usableNeuralVoices(null, 'es'), [])
})

test('motor: la voz neuronal es OPT-IN, nunca el defecto aunque esté instalada', () => {
  const voices = [bv('Helena', 'es-ES')]
  const base = { lang: 'es' as const, neural: status(), voices, allowRemote: false }
  assert.equal(chooseEngine({ ...base, prefs: DEFAULT_PREFS }).kind, 'browser')
  assert.equal(chooseEngine({ ...base, prefs: { ...DEFAULT_PREFS, voices: { es: neuralURI(ES.id) } } }).kind, 'neural')
  // elegir una del navegador devuelve a Web Speech
  assert.equal(chooseEngine({ ...base, prefs: { ...DEFAULT_PREFS, voices: { es: 'Helena' } } }).kind, 'browser')
})

test('motor: elegida pero no disponible (sin instalar, voz borrada o API caída) cae a Web Speech con aviso', () => {
  const prefs = { ...DEFAULT_PREFS, voices: { es: neuralURI(ES.id) } }
  const voices = [bv('Helena', 'es-ES')]
  for (const neural of [null, status({ available: false, reason: 'missing-voice' }), status({ voices: [{ ...ES, installed: false }, CA] })]) {
    const choice = chooseEngine({ prefs, lang: 'es', neural, voices, allowRemote: false })
    assert.equal(choice.kind, 'browser')
    assert.equal(choice.kind === 'browser' && choice.fallback, 'missing')
  }
  // sin voz del navegador ni neuronal: ninguna, y no promete nada
  assert.equal(chooseEngine({ prefs, lang: 'es', neural: null, voices: [], allowRemote: false }).kind, 'none')
})

test('motor: catalán solo neuronal (sin voz catalana del navegador) y el español no se cruza', () => {
  const prefs = { ...DEFAULT_PREFS, voices: { ca: neuralURI(CA.id) } }
  assert.equal(chooseEngine({ prefs, lang: 'ca', neural: status(), voices: [bv('Helena', 'es-ES')], allowRemote: false }).kind, 'neural')
  const wrongLang = { ...DEFAULT_PREFS, voices: { es: neuralURI(CA.id) } } // una voz catalana elegida para español no se usa
  assert.equal(chooseEngine({ prefs: wrongLang, lang: 'es', neural: status(), voices: [], allowRemote: false }).kind, 'none')
})

test('contrato: la forma del estado se comprueba en ejecución', () => {
  assert.equal(isTtsStatusResult(status()), true)
  assert.equal(isTtsStatusResult({ ...status(), voices: [{ ...ES, lang: 'en' }] }), false)
  assert.equal(isTtsStatusResult({ ...status(), reason: 'boom' }), false)
  assert.equal(isTtsStatusResult({ ...status(), voices: 'x' }), false)
  assert.equal(isTtsStatusResult(null), false)
})

// 2 · nivel de salida ---------------------------------------------------------------------------------------------------
test('nivel: RMS real → 0..1, acotado y suavizado (ataque rápido, caída lenta)', () => {
  assert.equal(rmsOf([]), 0)
  assert.ok(Math.abs(rmsOf([0.5, -0.5, 0.5, -0.5]) - 0.5) < 1e-9)
  assert.equal(levelFromRms(0), 0)
  assert.equal(levelFromRms(10), 1)
  assert.equal(levelFromRms(NaN), 0)
  assert.equal(levelFromRms(-1), 0)
  const up = smoothLevel(0, 1)
  const down = smoothLevel(1, 0)
  assert.ok(up > 0.5 && 1 - down < up) // sube más deprisa de lo que baja
})

// 3 · reproductor con Web Audio falso ------------------------------------------------------------------------------------
function makeEnv(opts: { amplitude?: number; fetchImpl?: (url: string, init: { signal: AbortSignal; body: string }) => Promise<unknown>; decodeFails?: boolean; noContext?: boolean } = {}) {
  const log: string[] = []
  const requests: { url: string; body: unknown; signal: AbortSignal }[] = []
  const sources: (SourceLike & { ended: () => void; stopped: number })[] = []
  let frames: (() => void)[] = []
  let amplitude = opts.amplitude ?? 0.1
  const analyser: AnalyserLike = {
    fftSize: 0,
    getFloatTimeDomainData: (array) => array.fill(amplitude),
    connect: () => log.push('analyser.connect'),
    disconnect: () => log.push('analyser.disconnect'),
  }
  const context: ContextLike = {
    state: 'suspended',
    destination: {},
    resume: async () => void log.push('resume'),
    close: async () => void log.push('close'),
    decodeAudioData: async () => {
      if (opts.decodeFails) throw new Error('bad data')
      return { duration: 1 }
    },
    createBufferSource: () => {
      const source = {
        buffer: null as unknown,
        onended: null as (() => void) | null,
        stopped: 0,
        connect: () => log.push('source.connect'),
        disconnect: () => log.push('source.disconnect'),
        start: () => log.push('source.start'),
        stop() {
          this.stopped++
        },
        ended() {
          this.onended?.()
        },
      }
      sources.push(source)
      return source
    },
    createAnalyser: () => analyser,
  }
  const okResponse = { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8), json: async () => ({}) }
  const player = createNeuralPlayer({
    fetch: async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body), signal: init.signal })
      return (opts.fetchImpl ? opts.fetchImpl(url, init) : okResponse) as never
    },
    createContext: () => {
      if (opts.noContext) throw new Error('sin Web Audio')
      return context
    },
    schedule: (fn) => {
      frames.push(fn)
      return () => {
        frames = frames.filter((f) => f !== fn)
      }
    },
  })
  const events: string[] = []
  const handlers = (tag = '') => ({
    onStart: () => events.push(`${tag}start`),
    onEnd: () => events.push(`${tag}end`),
    onError: (f: NeuralFailure) => events.push(`${tag}error:${f.kind}`),
  })
  const frame = () => {
    const pending = frames
    frames = []
    pending.forEach((f) => f())
  }
  return { player, events, handlers, log, requests, sources, frame, setAmplitude: (v: number) => void (amplitude = v), pendingFrames: () => frames.length }
}

test('reproductor: pide el WAV al backend local, suena y SOLO entonces avisa de `start`; al terminar, `end` y nivel 0', async () => {
  const env = makeEnv({ amplitude: 0.1 })
  env.player.play({ text: 'Hola', voice: ES.id, speed: 1.1 }, env.handlers())
  assert.deepEqual(env.events, []) // pedida pero sin audio todavía: no se presenta como sonando
  await tick()
  assert.deepEqual(env.events, ['start'])
  assert.equal(env.requests[0].url, '/api/tts') // ruta relativa: solo el proxy local, nunca un servicio externo
  assert.deepEqual(env.requests[0].body, { text: 'Hola', voice: ES.id, speed: 1.1 })
  assert.ok(env.log.includes('resume')) // el contexto se reanuda en el gesto del usuario
  assert.ok(env.log.indexOf('source.start') > -1)
  env.frame()
  assert.ok(env.player.level.current > 0.1, `nivel real (${env.player.level.current})`) // RMS 0,1 → ~0,28 con suavizado
  env.setAmplitude(0)
  for (let i = 0; i < 40; i++) env.frame()
  assert.ok(env.player.level.current < 0.01) // sin señal, la luz se apaga sola
  env.sources[0].ended()
  assert.deepEqual(env.events, ['start', 'end'])
  assert.equal(env.player.level.current, 0)
  assert.equal(env.pendingFrames(), 0) // bucle de nivel detenido: sin trabajo en reposo
})

test('reproductor: detener corta la fuente, libera el bucle y no emite `end`; es idempotente', async () => {
  const env = makeEnv()
  env.player.play({ text: 'Hola', voice: ES.id, speed: 1 }, env.handlers())
  await tick()
  env.frame()
  env.player.stop()
  env.player.stop()
  assert.equal(env.sources[0].stopped, 1)
  assert.equal(env.player.level.current, 0)
  assert.equal(env.pendingFrames(), 0)
  assert.ok(env.log.includes('analyser.disconnect') && env.log.includes('source.disconnect'))
  env.sources[0].ended() // un `ended` tardío del motor no debe contar
  assert.deepEqual(env.events, ['start'])
})

test('reproductor: cancelar durante la síntesis aborta la petición y no reproduce ni informa de nada', async () => {
  let release: (v: unknown) => void = () => undefined
  const env = makeEnv({ fetchImpl: () => new Promise((resolve) => (release = resolve)) })
  env.player.play({ text: 'Hola', voice: ES.id, speed: 1 }, env.handlers())
  await tick()
  env.player.stop()
  assert.equal(env.requests[0].signal.aborted, true)
  release({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8), json: async () => ({}) }) // llega tarde
  await tick()
  assert.deepEqual(env.events, [])
  assert.equal(env.sources.length, 0)
})

test('reproductor: una segunda petición antes de acabar la primera la sustituye y solo suena la segunda', async () => {
  const env = makeEnv()
  env.player.play({ text: 'Uno', voice: ES.id, speed: 1 }, env.handlers('a:'))
  env.player.play({ text: 'Dos', voice: ES.id, speed: 1 }, env.handlers('b:'))
  await tick()
  await tick()
  assert.equal(env.requests[0].signal.aborted, true)
  assert.deepEqual(env.events, ['b:start'])
  assert.equal(env.sources.length, 1)
  // si la primera ya sonaba, también se corta
  env.player.play({ text: 'Tres', voice: ES.id, speed: 1 }, env.handlers('c:'))
  await tick()
  assert.equal(env.sources[0].stopped, 1)
  assert.deepEqual(env.events, ['b:start', 'c:start'])
})

test('reproductor: errores del motor y de la red se informan con un tipo estable y sin texto', async () => {
  const failing = (status: number, reason: string) => ({ ok: false, status, arrayBuffer: async () => new ArrayBuffer(0), json: async () => ({ detail: { reason, message: 'x' } }) })
  const cases: [string, ReturnType<typeof makeEnv>, string][] = [
    ['sin instalar', makeEnv({ fetchImpl: async () => failing(503, 'missing-voice') }), 'error:unavailable'],
    ['ocupado', makeEnv({ fetchImpl: async () => failing(429, 'busy') }), 'error:busy'],
    ['texto rechazado', makeEnv({ fetchImpl: async () => failing(422, 'bad-text') }), 'error:rejected'],
    ['fallo del motor', makeEnv({ fetchImpl: async () => failing(500, 'engine-failed') }), 'error:playback'],
    ['API caída', makeEnv({ fetchImpl: async () => Promise.reject(new TypeError('Failed to fetch')) }), 'error:network'],
    ['WAV corrupto', makeEnv({ decodeFails: true }), 'error:decode'],
  ]
  for (const [name, env, expected] of cases) {
    env.player.play({ text: 'secreto', voice: ES.id, speed: 1 }, env.handlers())
    await tick()
    await tick()
    assert.deepEqual(env.events, [expected], name)
    assert.equal(env.sources.length, 0, name) // nada suena tras un error
    assert.equal(env.player.level.current, 0, name)
  }
})

test('reproductor: sin Web Audio informa y no lanza', () => {
  const env = makeEnv({ noContext: true })
  env.player.play({ text: 'Hola', voice: ES.id, speed: 1 }, env.handlers())
  assert.deepEqual(env.events, ['error:playback'])
})

test('reproductor: `dispose` cierra el contexto de audio', async () => {
  const env = makeEnv()
  env.player.play({ text: 'Hola', voice: ES.id, speed: 1 }, env.handlers())
  await tick()
  env.player.dispose()
  assert.ok(env.log.includes('close'))
  assert.equal(env.sources[0].stopped, 1)
})

// 4 · store: elección, fallback y cancelación ----------------------------------------------------------------------------
type Handler = ((e?: unknown) => void) | null
class FakeUtterance {
  voice: unknown = null
  lang = ''
  rate = 1
  pitch = 1
  onstart: Handler = null
  onend: Handler = null
  onerror: Handler = null
  onpause: Handler = null
  onresume: Handler = null
  text: string
  constructor(text: string) {
    this.text = text
  }
}

function fakePlayer() {
  const calls: { text: string; voice: string; speed: number; events: Parameters<NeuralPlayer['play']>[1] }[] = []
  const counters = { stops: 0, warms: [] as string[], disposed: 0 }
  const player: NeuralPlayer = {
    level: { current: 0 },
    play: (request, events) => void calls.push({ ...request, events }),
    stop: () => void counters.stops++,
    warm: (voice) => void counters.warms.push(voice),
    dispose: () => void counters.disposed++,
  }
  return { player, calls, counters }
}

function installBrowser(voices: VoiceInfo[]) {
  const spoken: FakeUtterance[] = []
  const storage = new Map<string, string>()
  const g = globalThis as Record<string, unknown>
  g.speechSynthesis = { getVoices: () => voices, speak: (u: FakeUtterance) => spoken.push(u), cancel: () => undefined, addEventListener: () => undefined }
  g.SpeechSynthesisUtterance = FakeUtterance
  g.localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) }
  return { spoken, storage }
}

async function freshStore(voices: VoiceInfo[], neural: TtsStatusResult | null = status()) {
  const browser = installBrowser(voices)
  const fake = fakePlayer()
  const store = await import('../../web/src/components/voice/speechStore.ts')
  store.__resetForTests(fake.player)
  store.getState()
  store.__setNeuralForTests(neural)
  return { store, browser, ...fake }
}

test('store: sin elegir voz neuronal habla Web Speech aunque Piper esté instalado (opt-in)', async () => {
  const { store, browser, calls } = await freshStore([bv('Helena', 'es-ES')])
  assert.equal(store.speak('Hola', 'es'), true)
  assert.equal(calls.length, 0)
  assert.equal(browser.spoken.length, 1)
  assert.equal(store.getState().engine, 'web-speech')
})

test('store: con voz neuronal elegida pide el audio local, usa la velocidad guardada y el estado sale del reproductor', async () => {
  const { store, browser, calls } = await freshStore([bv('Helena', 'es-ES')])
  store.setVoice('es', neuralURI(ES.id))
  store.setRate(1.2)
  assert.deepEqual(JSON.parse(browser.storage.get('assistant:tts-prefs') ?? '{}').voices, { es: neuralURI(ES.id) }) // solo un id
  assert.equal(store.speak('Hola', 'es'), true)
  assert.equal(browser.spoken.length, 0) // no se usa la voz del navegador
  assert.equal(calls[0].voice, ES.id)
  assert.equal(calls[0].speed, 1.2)
  let state = store.getState()
  assert.deepEqual([state.status, state.engine], ['starting', 'neural']) // pedida: aún no suena
  calls[0].events.onStart()
  assert.equal(store.getState().status, 'speaking')
  calls[0].events.onEnd()
  state = store.getState()
  assert.deepEqual([state.status, state.engine, state.error], ['idle', null, null])
})

test('store: la muestra y las respuestas en catalán usan la voz neuronal aunque el navegador no tenga voz catalana', async () => {
  const { store, calls } = await freshStore([bv('Helena', 'es-ES')])
  assert.equal(store.speak('Bon dia', 'ca'), false) // sin elegir: no hay voz catalana, no se promete nada
  store.setVoice('ca', neuralURI(CA.id))
  assert.equal(store.preview('ca'), true)
  assert.equal(calls[0].voice, CA.id)
  assert.match(calls[0].text, /assistent/)
})

test('store: detener corta el reproductor, deja el estado en reposo y es idempotente', async () => {
  const { store, calls, counters } = await freshStore([bv('Helena', 'es-ES')])
  store.setVoice('es', neuralURI(ES.id))
  store.speak('Hola', 'es')
  calls[0].events.onStart()
  const before = counters.stops
  store.stop()
  store.stop()
  assert.ok(counters.stops > before)
  const state = store.getState()
  assert.deepEqual([state.status, state.engine, state.error, state.notice], ['idle', null, null, null])
  calls[0].events.onEnd() // un evento tardío de la lectura cortada se ignora
  calls[0].events.onError({ kind: 'network', message: 'x' })
  assert.equal(store.getState().status, 'idle')
  assert.equal(store.getState().error, null)
})

test('store: una segunda lectura antes de acabar la primera deja vigente solo la segunda', async () => {
  const { store, calls } = await freshStore([bv('Helena', 'es-ES')])
  store.setVoice('es', neuralURI(ES.id))
  store.speak('Uno', 'es')
  store.speak('Dos', 'es')
  calls[0].events.onStart() // evento de la primera, ya obsoleta
  assert.equal(store.getState().status, 'starting')
  calls[1].events.onStart()
  assert.equal(store.getState().status, 'speaking')
  calls[0].events.onEnd()
  assert.equal(store.getState().status, 'speaking')
})

test('store: si la voz neuronal falla habla con el navegador, avisa y no rompe nada', async () => {
  const { store, browser, calls } = await freshStore([bv('Helena', 'es-ES')])
  store.setVoice('es', neuralURI(ES.id))
  store.speak('Hola', 'es')
  calls[0].events.onError({ kind: 'unavailable', message: 'no instalada' })
  assert.equal(browser.spoken.length, 1) // la misma frase por Web Speech
  assert.equal(browser.spoken[0].text, 'Hola')
  const state = store.getState()
  assert.equal(state.engine, 'web-speech')
  assert.match(state.notice ?? '', /voz neuronal local no respondió/)
  assert.equal(state.error, null)
  assert.equal(state.neural, null) // ya no se ofrece hasta volver a comprobar
  browser.spoken[0].onstart?.()
  assert.equal(store.getState().status, 'speaking')
})

test('store: fallo de la voz neuronal SIN voz de reserva en el navegador → error legible, reposo y texto disponible', async () => {
  const { store, browser, calls } = await freshStore([bv('Helena', 'es-ES')])
  store.setVoice('ca', neuralURI(CA.id)) // el navegador no tiene voz catalana
  store.speak('Bon dia', 'ca')
  calls[0].events.onError({ kind: 'network', message: 'No se pudo conectar con la voz neuronal local.' })
  const state = store.getState()
  assert.equal(browser.spoken.length, 0)
  assert.equal(state.status, 'idle')
  assert.match(state.error ?? '', /No se pudo conectar/)
})

test('store: una voz neuronal elegida y no instalada cae a la del navegador con el aviso de siempre (sin llamar al motor)', async () => {
  const { store, browser, calls } = await freshStore([bv('Helena', 'es-ES')], status({ available: false, reason: 'missing-package' }))
  store.setVoice('es', neuralURI(ES.id))
  assert.equal(store.speak('Hola', 'es'), true)
  assert.equal(calls.length, 0)
  assert.equal(browser.spoken.length, 1)
  assert.equal(store.currentChoice('es').kind === 'browser' && store.currentChoice('es').fallback, 'missing')
})

test('store: el nivel de salida es el del reproductor (real) y vale 0 en reposo o con Web Speech', async () => {
  const { store, player } = await freshStore([bv('Helena', 'es-ES')])
  assert.equal(store.outputLevel.current, 0)
  player.level.current = 0.42
  store.setVoice('es', neuralURI(ES.id))
  store.speak('Hola', 'es') // crea/usa el reproductor inyectado
  assert.equal(store.outputLevel.current, 0.42)
  store.stop()
})

test('store: elegir una voz neuronal precalienta el motor (sin reproducir) y las del navegador no', async () => {
  const { store, counters, calls } = await freshStore([bv('Helena', 'es-ES')])
  store.setVoice('es', 'Helena')
  assert.deepEqual(counters.warms, [])
  store.setVoice('es', neuralURI(ES.id))
  assert.deepEqual(counters.warms, [ES.id])
  assert.equal(calls.length, 0)
})

test('store: retirar el permiso de voces en línea NO corta la voz neuronal (es local)', async () => {
  const { store, calls } = await freshStore([bv('Helena', 'es-ES')])
  store.setVoice('es', neuralURI(ES.id))
  store.setAllowRemote(true)
  store.speak('Hola', 'es')
  calls[0].events.onStart()
  store.setAllowRemote(false)
  assert.equal(store.getState().status, 'speaking')
})
