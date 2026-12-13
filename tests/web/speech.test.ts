// Voz del asistente: preferencias, selección con fallback, fase del dock y estado por eventos reales. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  assistantPhase,
  buildSpeechDiag,
  clampPitch,
  clampRate,
  DEFAULT_PREFS,
  describeVoice,
  fallbackNotice,
  parsePrefs,
  pickDefaultVoice,
  resolveVoice,
  serializePrefs,
  voicesForLang,
  type VoiceInfo,
} from '../../web/src/components/voice/speechPrefs.ts'

const v = (voiceURI: string, lang: string, localService: boolean, extra: Partial<VoiceInfo> = {}): VoiceInfo => ({
  voiceURI,
  name: voiceURI,
  lang,
  localService,
  ...extra,
})

// 1 ---------------------------------------------------------------------------------------------------------------
test('preferencias: rango moderado y valores corruptos dan los valores por defecto', () => {
  assert.equal(clampRate(5), 1.25)
  assert.equal(clampRate(0.1), 0.75)
  assert.equal(clampPitch(9), 1.2)
  assert.equal(clampPitch(NaN), 1)
  assert.deepEqual(parsePrefs(null), DEFAULT_PREFS)
  assert.deepEqual(parsePrefs('{no json'), DEFAULT_PREFS)
  assert.deepEqual(parsePrefs('"texto"'), DEFAULT_PREFS)
  const p = parsePrefs(JSON.stringify({ voices: { es: 'a', ca: 7, fr: 'x' }, rate: 99, pitch: 'x' }))
  assert.deepEqual(p.voices, { es: 'a' }) // tipos erróneos e idiomas desconocidos descartados
  assert.equal(p.rate, 1.25)
  assert.equal(p.pitch, 1)
})

test('preferencias: ida y vuelta sin datos extra (solo ids de voz, velocidad y tono)', () => {
  const prefs = { voices: { es: 'Helena', ca: 'Montse' }, rate: 0.9, pitch: 1.1 }
  const raw = serializePrefs({ ...prefs, extra: 'secreto' } as never)
  assert.equal(raw.includes('secreto'), false)
  assert.deepEqual(parsePrefs(raw), prefs)
})

// 2 ---------------------------------------------------------------------------------------------------------------
test('voicesForLang: locales primero (la predeterminada delante) y las en línea después', () => {
  const list = [v('r1', 'es-ES', false, { default: true }), v('l2', 'es-MX', true), v('l1', 'es-ES', true, { default: true }), v('ca', 'ca-ES', true)]
  assert.deepEqual(voicesForLang(list, 'es').map((x) => x.voiceURI), ['l1', 'l2', 'r1'])
  assert.deepEqual(voicesForLang(list, 'ca').map((x) => x.voiceURI), ['ca'])
  assert.deepEqual(voicesForLang(list, 'en'), [])
})

test('describeVoice: nombre, idioma y si es local o en línea', () => {
  assert.equal(describeVoice(v('Helena', 'es-ES', true)), 'Helena · es-ES · local')
  assert.equal(describeVoice(v('Google español', 'es-ES', false)), 'Google español · es-ES · en línea')
})

// 3 ---------------------------------------------------------------------------------------------------------------
test('resolveVoice: respeta la elegida; sin ella usa la mejor local', () => {
  const voices = [v('l1', 'es-ES', true), v('l2', 'es-ES', true), v('r', 'es-ES', false)]
  assert.equal(resolveVoice(voices, { ...DEFAULT_PREFS, voices: { es: 'l2' } }, 'es', false).voice?.voiceURI, 'l2')
  const none = resolveVoice(voices, DEFAULT_PREFS, 'es', false)
  assert.equal(none.voice?.voiceURI, 'l1')
  assert.equal(none.fallback, 'none')
})

test('resolveVoice: una voz en línea elegida SIN consentimiento cae a una local y avisa', () => {
  const voices = [v('l1', 'es-ES', true), v('r', 'es-ES', false)]
  const prefs = { ...DEFAULT_PREFS, voices: { es: 'r' } }
  const blocked = resolveVoice(voices, prefs, 'es', false)
  assert.equal(blocked.voice?.voiceURI, 'l1')
  assert.equal(blocked.fallback, 'remote-blocked')
  const allowed = resolveVoice(voices, prefs, 'es', true)
  assert.equal(allowed.voice?.voiceURI, 'r')
  assert.equal(allowed.fallback, 'none')
})

test('resolveVoice: si la voz elegida desaparece se usa un fallback seguro y se avisa', () => {
  const prefs = { ...DEFAULT_PREFS, voices: { es: 'borrada' } }
  const r = resolveVoice([v('l1', 'es-ES', true)], prefs, 'es', false)
  assert.equal(r.voice?.voiceURI, 'l1')
  assert.equal(r.fallback, 'missing')
  const empty = resolveVoice([], prefs, 'es', false)
  assert.equal(empty.voice, null)
})

test('resolveVoice: no promete voces que no hay (catalán sin voz catalana) ni cruza idiomas', () => {
  const voices = [v('es1', 'es-ES', true)]
  assert.equal(resolveVoice(voices, DEFAULT_PREFS, 'ca', true).voice, null)
  // una preferencia guardada para otro idioma no se aplica
  assert.equal(resolveVoice(voices, { ...DEFAULT_PREFS, voices: { ca: 'es1' } }, 'ca', true).voice, null)
  // solo voces en línea y sin consentimiento: ninguna utilizable
  assert.equal(resolveVoice([v('r', 'ca-ES', false)], DEFAULT_PREFS, 'ca', false).voice, null)
})

test('voz aprobada: Vernon (es) y Montse (ca) se priorizan por idioma, solo si están y son locales', () => {
  const voices = [
    v('mon', 'es-ES', true, { name: 'Mónica', default: true }),
    v('ver', 'es-ES', true, { name: 'Vernon (español (España))' }),
    v('cat', 'ca-ES', true, { name: 'Montse' }),
    v('joa', 'ca-ES', false, { name: 'Joana' }),
  ]
  assert.equal(resolveVoice(voices, DEFAULT_PREFS, 'es', false).voice?.voiceURI, 'ver')
  assert.equal(resolveVoice(voices, DEFAULT_PREFS, 'ca', false).voice?.voiceURI, 'cat')
  assert.equal(resolveVoice(voices, DEFAULT_PREFS, 'es', false).fallback, 'none')
  // idioma independiente: Vernon no se aplica al catalán ni Montse al español
  assert.equal(pickDefaultVoice([v('ver', 'es-ES', true, { name: 'Vernon' })], 'ca', true), null)
  assert.equal(pickDefaultVoice([v('cat', 'ca-ES', true, { name: 'Montse' })], 'es', true), null)
})

test('voz aprobada: la elección explícita del usuario manda, y sin ellas no se inventa nada (Windows)', () => {
  const voices = [v('mon', 'es-ES', true, { name: 'Mónica' }), v('ver', 'es-ES', true, { name: 'Vernon' }), v('cat', 'ca-ES', true, { name: 'Montse' })]
  const explicit = { ...DEFAULT_PREFS, voices: { es: 'mon' } }
  assert.equal(resolveVoice(voices, explicit, 'es', false).voice?.voiceURI, 'mon')
  assert.equal(resolveVoice(voices, explicit, 'ca', false).voice?.voiceURI, 'cat') // preferencias independientes por idioma
  // Windows: sin Vernon/Montse se mantiene la mejor local de siempre
  const win = [v('h', 'es-ES', true, { name: 'Microsoft Helena', default: true }), v('l', 'es-ES', true, { name: 'Microsoft Laura' })]
  assert.equal(resolveVoice(win, DEFAULT_PREFS, 'es', false).voice?.voiceURI, 'h')
  // una «Vernon» en línea NO se prioriza sin consentimiento y una elegida que desaparece cae a la aprobada
  assert.equal(resolveVoice([v('l', 'es-ES', true, { name: 'Laura' }), v('r', 'es-ES', false, { name: 'Vernon' })], DEFAULT_PREFS, 'es', false).voice?.voiceURI, 'l')
  const gone = resolveVoice(voices, { ...DEFAULT_PREFS, voices: { es: 'borrada' } }, 'es', false)
  assert.equal(gone.voice?.voiceURI, 'ver')
  assert.equal(gone.fallback, 'missing')
})

// 4 ---------------------------------------------------------------------------------------------------------------
test('assistantPhase: el micrófono manda y nunca conviven escuchar, procesar y hablar', () => {
  const base = { micOn: false, requestLoading: false, speech: 'idle' as const }
  assert.equal(assistantPhase(base), null)
  assert.equal(assistantPhase({ ...base, requestLoading: true }), 'processing')
  assert.equal(assistantPhase({ ...base, speech: 'speaking' }), 'speaking')
  assert.equal(assistantPhase({ ...base, speech: 'paused' }), 'paused')
  assert.equal(assistantPhase({ ...base, speech: 'starting' }), null) // sin evento `start` real todavía
  assert.equal(assistantPhase({ ...base, micOn: true, requestLoading: true, speech: 'speaking' }), null)
  assert.equal(assistantPhase({ ...base, requestLoading: true, speech: 'speaking' }), 'processing')
})

// 5 · store con un `speechSynthesis` falso: el estado sale SOLO de los eventos de la utterance -------------------------
type Handler = ((e?: unknown) => void) | null
class FakeUtterance {
  text: string
  voice: unknown = null
  lang = ''
  rate = 1
  pitch = 1
  onstart: Handler = null
  onend: Handler = null
  onerror: Handler = null
  onpause: Handler = null
  onresume: Handler = null
  constructor(text: string) {
    this.text = text
  }
}

function install(voices: VoiceInfo[]) {
  const spoken: FakeUtterance[] = []
  const listeners: Record<string, (() => void)[]> = {}
  let cancels = 0
  const synth = {
    getVoices: () => voices,
    speak: (u: FakeUtterance) => spoken.push(u),
    cancel: () => {
      cancels++
    },
    addEventListener: (name: string, fn: () => void) => (listeners[name] ??= []).push(fn),
  }
  const storage = new Map<string, string>()
  const g = globalThis as Record<string, unknown>
  g.speechSynthesis = synth
  g.SpeechSynthesisUtterance = FakeUtterance
  g.localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, val: string) => void storage.set(k, val) }
  return { spoken, storage, cancels: () => cancels, fire: (name: string) => listeners[name]?.forEach((f) => f()), setVoices: (next: VoiceInfo[]) => void (voices = next) }
}

test('store: starting → speaking → idle según los eventos reales; cancelar no es un error', async () => {
  const env = install([v('l1', 'es-ES', true)])
  const store = await import('../../web/src/components/voice/speechStore.ts')
  store.__resetForTests()
  assert.equal(store.getState().status, 'idle')
  assert.equal(store.speak('Hola', 'es'), true)
  assert.equal(store.getState().status, 'starting') // aún no hay `start`: no se presenta como hablando
  const u = env.spoken[0]
  assert.equal(u.text, 'Hola')
  u.onstart?.()
  assert.equal(store.getState().status, 'speaking')
  u.onpause?.()
  assert.equal(store.getState().status, 'paused')
  u.onresume?.()
  assert.equal(store.getState().status, 'speaking')
  store.stop()
  assert.equal(store.getState().status, 'idle')
  u.onerror?.({ error: 'interrupted' }) // el navegador avisa tras cancelar: ignorado
  assert.equal(store.getState().error, null)
  assert.ok(env.cancels() >= 1)
})

test('store: error real (not-allowed) se informa; el final de una lectura vieja no pisa a la nueva', async () => {
  const env = install([v('l1', 'es-ES', true)])
  const store = await import('../../web/src/components/voice/speechStore.ts')
  store.__resetForTests()
  store.speak('Uno', 'es')
  store.speak('Dos', 'es')
  const [first, second] = env.spoken
  second.onstart?.()
  first.onend?.() // evento tardío de la lectura anterior
  assert.equal(store.getState().status, 'speaking')
  second.onerror?.({ error: 'not-allowed' })
  assert.equal(store.getState().status, 'idle')
  assert.match(store.getState().error ?? '', /not-allowed/)
})

test('store: sin voz utilizable no habla; las en línea requieren consentimiento; aplica velocidad y tono', async () => {
  const env = install([v('r', 'ca-ES', false), v('l1', 'es-ES', true)])
  const store = await import('../../web/src/components/voice/speechStore.ts')
  store.__resetForTests()
  assert.equal(store.speak('Hola', 'ca'), false) // solo hay una voz en línea y no hay permiso
  assert.equal(env.spoken.length, 0)
  store.setAllowRemote(true)
  assert.equal(store.speak('Hola', 'ca'), true)
  store.setAllowRemote(false) // retirar el permiso corta la lectura
  assert.equal(store.getState().status, 'idle')
  store.setRate(2)
  store.setPitch(0.1)
  assert.deepEqual([store.getState().prefs.rate, store.getState().prefs.pitch], [1.25, 0.8])
  store.speak('Hola', 'es')
  const u = env.spoken.at(-1)!
  assert.deepEqual([u.rate, u.pitch, u.lang], [1.25, 0.8, 'es-ES'])
})

test('store: la preferencia se recuerda (solo ids, velocidad y tono) y el consentimiento NO', async () => {
  const env = install([v('l1', 'es-ES', true)])
  const store = await import('../../web/src/components/voice/speechStore.ts')
  store.__resetForTests()
  store.setVoice('es', 'l1')
  store.setRate(0.9)
  store.setAllowRemote(true)
  const saved = JSON.parse(env.storage.get('assistant:tts-prefs') ?? '{}')
  assert.deepEqual(saved, { voices: { es: 'l1' }, rate: 0.9, pitch: 1 })
  assert.equal('allowRemote' in saved, false)
  store.__resetForTests() // «recarga»: se relee del almacenamiento
  assert.equal(store.getState().prefs.voices.es, 'l1')
  assert.equal(store.getState().allowRemote, false)
})

test('store: voiceschanged actualiza la lista; sin soporte o sin almacenamiento no falla', async () => {
  const env = install([])
  const store = await import('../../web/src/components/voice/speechStore.ts')
  store.__resetForTests()
  assert.equal(store.getState().voices.length, 0)
  const notified: number[] = []
  store.subscribe(() => notified.push(1))
  env.setVoices([v('l1', 'es-ES', true)])
  env.fire('voiceschanged')
  assert.equal(store.getState().voices.length, 1)
  assert.ok(notified.length >= 1)

  const g = globalThis as Record<string, unknown>
  g.localStorage = { getItem: () => { throw new Error('bloqueado') }, setItem: () => { throw new Error('bloqueado') } }
  store.__resetForTests()
  assert.deepEqual(store.getState().prefs, DEFAULT_PREFS)
  assert.doesNotThrow(() => store.setRate(1.1))
  delete g.speechSynthesis
  store.__resetForTests()
  assert.equal(store.getState().supported, false)
  assert.equal(store.speak('Hola', 'es'), false)
})

// 6 · T-023a: la voz que se anuncia es la que se asigna; el diagnóstico no lleva texto --------------------------------------
test('fallbackNotice: solo avisa cuando la voz efectiva NO es la elegida, y dice cuál se usa', () => {
  const voices = [v('l1', 'es-ES', true, { name: 'Local Uno' }), v('r', 'es-ES', false)]
  assert.equal(fallbackNotice(resolveVoice(voices, DEFAULT_PREFS, 'es', false)), null)
  assert.equal(fallbackNotice(resolveVoice(voices, { ...DEFAULT_PREFS, voices: { es: 'l1' } }, 'es', false)), null)
  assert.match(fallbackNotice(resolveVoice(voices, { ...DEFAULT_PREFS, voices: { es: 'borrada' } }, 'es', false)) ?? '', /ya no está disponible; se usa Local Uno/)
  assert.match(fallbackNotice(resolveVoice(voices, { ...DEFAULT_PREFS, voices: { es: 'r' } }, 'es', false)) ?? '', /en línea y no tiene permiso; se usa Local Uno/)
  assert.equal(fallbackNotice(resolveVoice([], DEFAULT_PREFS, 'es', false)), null) // sin voz no hay nada que anunciar
})

test('buildSpeechDiag: voz pedida frente a efectiva y asignada, sin el texto leído', () => {
  const voices = [v('l1', 'es-ES', true), v('l2', 'es-ES', true)]
  const prefs = { ...DEFAULT_PREFS, voices: { es: 'l2' } }
  const d = buildSpeechDiag({ lang: 'es', prefs, voices, resolved: resolveVoice(voices, prefs, 'es', false), assignedURI: 'l2', allowRemote: false, textChars: 42 })
  assert.deepEqual([d.requestedURI, d.requestedAvailable, d.effective?.voiceURI, d.assignedURI, d.fallback, d.voicesLoaded, d.textChars], ['l2', true, 'l2', 'l2', 'none', 2, 42])
  assert.equal(Object.keys(d).some((k) => /text$/i.test(k) && k !== 'textChars'), false)
  const missing = buildSpeechDiag({ lang: 'es', prefs: { ...DEFAULT_PREFS, voices: { es: 'zzz' } }, voices, resolved: resolveVoice(voices, { ...DEFAULT_PREFS, voices: { es: 'zzz' } }, 'es', false), assignedURI: 'l1', allowRemote: false, textChars: 1 })
  assert.deepEqual([missing.requestedAvailable, missing.fallback], [false, 'missing'])
  const unloaded = buildSpeechDiag({ lang: 'es', prefs, voices: [], resolved: resolveVoice([], prefs, 'es', false), assignedURI: null, allowRemote: false, textChars: 1 })
  assert.deepEqual([unloaded.voicesLoaded, unloaded.effective, unloaded.assignedURI], [0, null, null])
})

test('store: la voz elegida se asigna al utterance (Probar y Escuchar igual) y el cambio vale para la siguiente', async () => {
  const env = install([v('Helena', 'es-ES', true, { default: true }), v('Laura', 'es-ES', true), v('Pablo', 'es-ES', true)])
  const store = await import('../../web/src/components/voice/speechStore.ts')
  store.__resetForTests()
  store.speak('uno', 'es')
  store.preview('es')
  assert.deepEqual(env.spoken.map((u) => (u.voice as VoiceInfo).voiceURI), ['Helena', 'Helena']) // por defecto: la predeterminada local
  store.setVoice('es', 'Laura')
  store.speak('dos', 'es')
  store.preview('es')
  store.setVoice('es', 'Pablo')
  store.speak('tres', 'es')
  assert.deepEqual(env.spoken.slice(2).map((u) => (u.voice as VoiceInfo).voiceURI), ['Laura', 'Laura', 'Pablo'])
  assert.ok(env.spoken.every((u) => u.voice !== null)) // nunca se deja la voz sin asignar (el navegador usaría la suya)
  store.__resetForTests() // «recarga»: la preferencia persistida se restaura
  store.speak('cuatro', 'es')
  assert.equal((env.spoken.at(-1)!.voice as VoiceInfo).voiceURI, 'Pablo')
})

test('store: con la lista de voces aún sin cargar NO se habla (no se cae a la voz predeterminada); al cargarse, sí', async () => {
  const env = install([])
  const store = await import('../../web/src/components/voice/speechStore.ts')
  store.__resetForTests()
  assert.equal(store.speak('hola', 'es'), false)
  assert.equal(env.spoken.length, 0)
  env.setVoices([v('Helena', 'es-ES', true)])
  env.fire('voiceschanged')
  assert.equal(store.speak('hola', 'es'), true)
  assert.equal((env.spoken[0].voice as VoiceInfo).voiceURI, 'Helena')
})

test('store: una voz guardada que desaparece cae a la mejor local y la elegida en línea sin permiso nunca se asigna', async () => {
  const env = install([v('Helena', 'es-ES', true), v('Nube', 'es-ES', false)])
  const store = await import('../../web/src/components/voice/speechStore.ts')
  store.__resetForTests()
  store.setVoice('es', 'borrada')
  store.speak('x', 'es')
  assert.equal((env.spoken[0].voice as VoiceInfo).voiceURI, 'Helena')
  store.setVoice('es', 'Nube')
  store.speak('y', 'es')
  assert.equal((env.spoken[1].voice as VoiceInfo).voiceURI, 'Helena') // sin consentimiento
  store.setAllowRemote(true)
  store.speak('z', 'es')
  assert.equal((env.spoken[2].voice as VoiceInfo).voiceURI, 'Nube') // con consentimiento sí
})
