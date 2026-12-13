// Estado ÚNICO de la voz del asistente, compartido por el panel de respuesta, los ajustes y el AI Dock. Store externo
// mínimo (sin dependencias) para `useSyncExternalStore`. Dos motores, un mismo contrato:
//  · Web Speech (por defecto): el estado sale solo de los eventos REALES de la `SpeechSynthesisUtterance`.
//  · Voz neuronal local (Piper, opcional y de OPT-IN): el estado sale del reproductor Web Audio (`neuralTts.ts`) y su
//    nivel de salida es la amplitud medida con un `AnalyserNode`.
// Nunca reproduce nada por sí solo. Si la voz neuronal falla, cae a Web Speech con un aviso y sin romper la interfaz.
import type { AssistantLang, TtsStatusResult } from '../../lib/contracts.ts'
import { fetchTtsStatus } from '../../lib/api.ts'
import { chooseEngine, NEURAL_FALLBACK_NOTICE, parseNeuralURI, type EngineChoice } from './neuralVoices.ts'
import { createNeuralPlayer, type NeuralFailure, type NeuralPlayer } from './neuralTts.ts'
import {
  clampPitch,
  clampRate,
  DEFAULT_PREFS,
  parsePrefs,
  PREFS_KEY,
  buildSpeechDiag,
  resolveVoice,
  SAMPLE_PHRASE,
  serializePrefs,
  type SpeechPrefs,
  type SpeechStatus,
} from './speechPrefs.ts'

export type SpeechEngineKind = 'web-speech' | 'neural'

export type SpeechState = {
  supported: boolean
  status: SpeechStatus
  /** Error real del motor (p. ej. `not-allowed`), ya redactado para el usuario. Cancelar/interrumpir NO es un error. */
  error: string | null
  /** Aviso no bloqueante (p. ej. «la voz neuronal no respondió; se usa la del navegador»). */
  notice: string | null
  /** Consentimiento para voces en línea: solo en esta sesión de página, en memoria (no se guarda). */
  allowRemote: boolean
  prefs: SpeechPrefs
  voices: readonly SpeechSynthesisVoice[]
  /** Motor de la lectura en curso (`null` en reposo). */
  engine: SpeechEngineKind | null
  /** Estado del motor neuronal local según la API; `null` = desconocido o API no accesible (se trata como no disponible). */
  neural: TtsStatusResult | null
}

const synthOf = (): SpeechSynthesis | null => (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis ?? null

function loadPrefs(): SpeechPrefs {
  try {
    return parsePrefs(globalThis.localStorage?.getItem(PREFS_KEY))
  } catch {
    return DEFAULT_PREFS // almacenamiento bloqueado: funciona igual, sin recordar
  }
}

function savePrefs(prefs: SpeechPrefs) {
  try {
    globalThis.localStorage?.setItem(PREFS_KEY, serializePrefs(prefs))
  } catch {
    // sin almacenamiento: la preferencia vive solo en memoria
  }
}

/** Diagnóstico SOLO en desarrollo (`npm run dev`): `window.__ttsDiag` guarda las últimas reproducciones SIN el texto. */
const isDev = () => Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV)
function recordDiag(entry: unknown) {
  if (!isDev()) return
  const g = globalThis as { __ttsDiag?: unknown[] }
  const list = (g.__ttsDiag ??= [])
  list.push(entry)
  if (list.length > 50) list.shift()
}

const INITIAL: SpeechState = { supported: false, status: 'idle', error: null, notice: null, allowRemote: false, prefs: DEFAULT_PREFS, voices: [], engine: null, neural: null }
let state: SpeechState = INITIAL
let initialised = false
let seq = 0 // identifica la reproducción vigente: los eventos de una anterior (cancelada) se ignoran
const listeners = new Set<() => void>()

let playerOverride: NeuralPlayer | null = null
let player: NeuralPlayer | null = null

/** Nivel REAL de salida (0..1) de la voz neuronal (RMS de un `AnalyserNode`); la luz y los puntos del dock lo leen. Con
 * Web Speech, que no expone su audio, vale siempre 0. */
export const outputLevel: { readonly current: number } = {
  get current() {
    return player?.level.current ?? 0
  },
}

function neuralPlayer(): NeuralPlayer {
  return (player ??= playerOverride ?? createNeuralPlayer())
}

function set(patch: Partial<SpeechState>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

const inBrowser = () => typeof (globalThis as { window?: unknown }).window !== 'undefined' && typeof globalThis.fetch === 'function'

/** Vuelve a preguntar a la API si hay voz neuronal instalada (p. ej. tras instalarla). Un fallo = no disponible, sin error. */
export async function refreshNeural(): Promise<void> {
  if (!inBrowser()) return
  try {
    set({ neural: await fetchTtsStatus() })
  } catch {
    set({ neural: null })
  }
}

function init() {
  if (initialised) return
  initialised = true
  const synth = synthOf()
  state = { ...state, supported: synth !== null, prefs: loadPrefs() }
  void refreshNeural() // solo comprueba la disponibilidad (GET local): no carga modelos ni reproduce nada
  if (!synth) return
  // `getVoices()` puede estar vacío al principio: se vuelve a leer en cada `voiceschanged`.
  const refresh = () => set({ voices: synth.getVoices() })
  state = { ...state, voices: synth.getVoices() }
  synth.addEventListener?.('voiceschanged', refresh)
}

export function subscribe(listener: () => void) {
  init()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getState(): SpeechState {
  init()
  return state
}

/** Motor y voz que se usarán ahora para `lang` (la misma decisión que toma `speak`). */
export function currentChoice(lang: AssistantLang, localOnly = false): EngineChoice<SpeechSynthesisVoice> {
  init()
  return chooseEngine({ prefs: state.prefs, lang, neural: state.neural, voices: state.voices, allowRemote: !localOnly && state.allowRemote })
}

/** Corta la reproducción y deja el estado en reposo (idempotente). Lo llaman «Detener», el micrófono y el desmontaje. */
export function stop() {
  seq++
  synthOf()?.cancel()
  player?.stop()
  if (state.status !== 'idle' || state.error || state.notice || state.engine) set({ status: 'idle', error: null, notice: null, engine: null })
}

/** Lee `text` con la voz resuelta para `lang`. Devuelve false (sin hablar) si no hay voz utilizable o no hay soporte. */
export function speak(text: string, lang: AssistantLang, localOnly = false): boolean {
  init()
  if (!text.trim()) return false
  const choice = currentChoice(lang, localOnly)
  if (choice.kind === 'neural') return speakNeural(text, lang, choice.voice.id, localOnly)
  return choice.kind === 'browser' && speakBrowser(text, lang, choice)
}

function speakNeural(text: string, lang: AssistantLang, voiceId: string, localOnly: boolean): boolean {
  const id = ++seq
  synthOf()?.cancel()
  recordDiag({ engine: 'neural', lang, voice: voiceId, rate: state.prefs.rate, textChars: text.length })
  const current = (fn: () => void) => () => {
    if (id === seq) fn()
  }
  set({ status: 'starting', error: null, notice: null, engine: 'neural' })
  neuralPlayer().play(
    { text, voice: voiceId, speed: state.prefs.rate },
    {
      onStart: current(() => set({ status: 'speaking', error: null })),
      onEnd: current(() => set({ status: 'idle', engine: null })),
      onError: (failure) => {
        if (id === seq) neuralFailed(text, lang, failure, localOnly)
      },
    },
  )
  return true
}

/** La voz neuronal falló: se anota, se refresca su estado y, si el navegador tiene voz, se sigue con ella (sin bucles). */
function neuralFailed(text: string, lang: AssistantLang, failure: NeuralFailure, localOnly: boolean) {
  if (failure.kind === 'unavailable' || failure.kind === 'network') set({ neural: null }) // deja de ofrecerse hasta refrescar
  void refreshNeural()
  const voices = { ...state.prefs.voices }
  delete voices[lang] // sin la elección neuronal: la mejor voz local del navegador para ese idioma
  const fallback = resolveVoice(state.voices, { ...state.prefs, voices }, lang, !localOnly && state.allowRemote)
  if (synthOf() && fallback.voice) {
    speakBrowser(text, lang, { kind: 'browser', voice: fallback.voice, fallback: 'none' }, NEURAL_FALLBACK_NOTICE)
    return
  }
  set({ status: 'idle', engine: null, error: `${failure.message} No hay voz del navegador de reserva; el texto sigue disponible.` })
}

function speakBrowser(text: string, lang: AssistantLang, choice: EngineChoice<SpeechSynthesisVoice>, notice: string | null = null): boolean {
  const synth = synthOf()
  if (!synth) return false
  const resolved = choice.kind === 'browser' ? { voice: choice.voice, fallback: choice.fallback } : resolveVoice(state.voices, state.prefs, lang, state.allowRemote)
  const { voice } = resolved
  if (!voice) {
    recordDiag(buildSpeechDiag({ lang, prefs: state.prefs, voices: state.voices, resolved, assignedURI: null, allowRemote: state.allowRemote, textChars: text.length }))
    return false // sin voz utilizable NO se habla: nunca se cae a la voz predeterminada del navegador
  }
  const id = ++seq
  player?.stop()
  synth.cancel()
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.voice = voice
  recordDiag(buildSpeechDiag({ lang, prefs: state.prefs, voices: state.voices, resolved, assignedURI: utterance.voice?.voiceURI ?? null, allowRemote: state.allowRemote, textChars: text.length }))
  utterance.lang = voice.lang
  utterance.rate = state.prefs.rate
  utterance.pitch = state.prefs.pitch
  const current = (fn: () => void) => () => {
    if (id === seq) fn()
  }
  utterance.onstart = current(() => set({ status: 'speaking', error: null }))
  utterance.onpause = current(() => set({ status: 'paused' }))
  utterance.onresume = current(() => set({ status: 'speaking' }))
  utterance.onend = current(() => set({ status: 'idle', engine: null }))
  utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
    if (id !== seq) return
    const benign = event.error === 'canceled' || event.error === 'interrupted'
    set({ status: 'idle', engine: null, error: benign ? null : `El navegador no pudo reproducir la voz (${event.error}).` })
  }
  set({ status: 'starting', error: null, notice, engine: 'web-speech' })
  synth.speak(utterance)
  return true
}

/** Frase de muestra en la voz y los ajustes actuales (o la elegida en el selector). */
export const preview = (lang: AssistantLang) => speak(SAMPLE_PHRASE[lang], lang)

export function setVoice(lang: AssistantLang, voiceURI: string | null) {
  init()
  const voices = { ...state.prefs.voices }
  if (voiceURI) voices[lang] = voiceURI
  else delete voices[lang]
  const prefs = { ...state.prefs, voices }
  savePrefs(prefs)
  set({ prefs })
  const neuralId = parseNeuralURI(voiceURI)
  if (neuralId && state.neural?.available) neuralPlayer().warm(neuralId) // la 1.ª síntesis tarda ~2 s: se adelanta
}

export function setRate(rate: number) {
  const prefs = { ...state.prefs, rate: clampRate(rate) }
  savePrefs(prefs)
  set({ prefs })
}

export function setPitch(pitch: number) {
  const prefs = { ...state.prefs, pitch: clampPitch(pitch) }
  savePrefs(prefs)
  set({ prefs })
}

export function setAllowRemote(allow: boolean) {
  init()
  // Retirar el permiso corta una lectura que pudiera ser en línea; la voz neuronal es local y no se toca.
  if (!allow && state.status !== 'idle' && state.engine !== 'neural') stop()
  set({ allowRemote: allow })
}

/** Solo para pruebas: restablece el módulo (y permite inyectar un reproductor falso). */
export function __resetForTests(fakePlayer?: NeuralPlayer) {
  seq = 0
  initialised = false
  listeners.clear()
  player?.dispose()
  player = null
  playerOverride = fakePlayer ?? null
  state = INITIAL
}

/** Solo para pruebas: fija el estado del motor neuronal sin pasar por la red. */
export function __setNeuralForTests(neural: TtsStatusResult | null) {
  state = { ...state, neural }
}
