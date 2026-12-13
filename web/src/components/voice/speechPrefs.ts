// Lógica PURA de las preferencias y la selección de voz (sin DOM). Se prueba con `node --test tests/web/`.
import type { AssistantLang } from '../../lib/contracts.ts'
import { pickVoice, primaryTag } from './assistantLogic.ts'

export type SpeechPrefs = {
  /** Voz elegida por idioma (`voiceURI`). Solo un identificador de voz del navegador: sin datos personales. */
  voices: Partial<Record<AssistantLang, string>>
  rate: number
  pitch: number
}

export const RATE_MIN = 0.75
export const RATE_MAX = 1.25
export const PITCH_MIN = 0.8
export const PITCH_MAX = 1.2
export const PREFS_KEY = 'assistant:tts-prefs'
export const DEFAULT_PREFS: SpeechPrefs = { voices: {}, rate: 1, pitch: 1 }

const LANGS: AssistantLang[] = ['es', 'ca', 'en']
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

export const clampRate = (n: number) => clamp(Number.isFinite(n) ? n : 1, RATE_MIN, RATE_MAX)
export const clampPitch = (n: number) => clamp(Number.isFinite(n) ? n : 1, PITCH_MIN, PITCH_MAX)

/** Lee lo guardado con tolerancia total: JSON roto, tipos erróneos o valores fuera de rango dan los valores por defecto. */
export function parsePrefs(raw: string | null | undefined): SpeechPrefs {
  if (!raw) return DEFAULT_PREFS
  try {
    const v: unknown = JSON.parse(raw)
    if (typeof v !== 'object' || v === null) return DEFAULT_PREFS
    const r = v as Record<string, unknown>
    const voices: SpeechPrefs['voices'] = {}
    if (typeof r.voices === 'object' && r.voices !== null) {
      for (const lang of LANGS) {
        const uri = (r.voices as Record<string, unknown>)[lang]
        if (typeof uri === 'string' && uri.length > 0 && uri.length <= 300) voices[lang] = uri
      }
    }
    return { voices, rate: clampRate(Number(r.rate ?? 1)), pitch: clampPitch(Number(r.pitch ?? 1)) }
  } catch {
    return DEFAULT_PREFS
  }
}

export const serializePrefs = (p: SpeechPrefs) => JSON.stringify({ voices: p.voices, rate: p.rate, pitch: p.pitch })

export type VoiceInfo = { voiceURI: string; name: string; lang: string; localService: boolean; default?: boolean }

/** Voces de un idioma: las locales primero (y dentro, la predeterminada), luego las en línea. Nunca se ocultan las remotas. */
export function voicesForLang<T extends VoiceInfo>(voices: readonly T[], lang: AssistantLang): T[] {
  const list = voices.filter((v) => primaryTag(v.lang) === lang)
  const rank = (v: T) => (v.localService ? 0 : 2) + (v.default ? 0 : 1)
  return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

/**
 * Voces aprobadas tras una escucha humana (Chrome en macOS, T-023c). Solo se priorizan cuando existen de verdad,
 * son locales y son del idioma: no sustituyen una elección explícita ni se inventan en otros sistemas.
 */
export const PREFERRED_VOICE_NAMES: Partial<Record<AssistantLang, readonly string[]>> = { es: ['Vernon'], ca: ['Montse'] }

const nameMatches = (voiceName: string, wanted: string) => voiceName.toLowerCase().split(/[\s(]/)[0] === wanted.toLowerCase()

/** Mejor voz por defecto: la aprobada si está instalada (local, del idioma); si no, la mejor local/predeterminada. */
export function pickDefaultVoice<T extends VoiceInfo>(voices: readonly T[], lang: AssistantLang, allowRemote: boolean): T | null {
  for (const wanted of PREFERRED_VOICE_NAMES[lang] ?? []) {
    const hit = voices.find((v) => v.localService && primaryTag(v.lang) === lang && nameMatches(v.name, wanted))
    if (hit) return hit
  }
  return pickVoice(voices, lang, allowRemote)
}

export type Fallback = 'none' | 'missing' | 'remote-blocked'
export type Resolved<T> = { voice: T | null; fallback: Fallback }

/**
 * Voz que se usará. Si la elegida ya no existe (`missing`) o es en línea sin consentimiento (`remote-blocked`) se cae a la
 * mejor voz local del idioma y se avisa con `fallback`; una voz en línea nunca se usa sin `allowRemote`.
 */
export function resolveVoice<T extends VoiceInfo>(voices: readonly T[], prefs: SpeechPrefs, lang: AssistantLang, allowRemote: boolean): Resolved<T> {
  const saved = prefs.voices[lang]
  if (saved) {
    const chosen = voices.find((v) => v.voiceURI === saved && primaryTag(v.lang) === lang)
    if (chosen && (chosen.localService || allowRemote)) return { voice: chosen, fallback: 'none' }
    return { voice: pickDefaultVoice(voices, lang, allowRemote), fallback: chosen ? 'remote-blocked' : 'missing' }
  }
  return { voice: pickDefaultVoice(voices, lang, allowRemote), fallback: 'none' }
}

export const describeVoice = (v: VoiceInfo) => `${v.name} · ${v.lang} · ${v.localService ? 'local' : 'en línea'}`

/** Aviso legible cuando la voz que se usará NO es la elegida (o ninguna elegida y se usa la mejor local). */
export function fallbackNotice(resolved: Resolved<VoiceInfo>): string | null {
  if (!resolved.voice || resolved.fallback === 'none') return null
  return `${resolved.fallback === 'missing' ? 'La voz elegida ya no está disponible' : 'La voz elegida es en línea y no tiene permiso'}; se usa ${resolved.voice.name}.`
}

/** Entrada del diagnóstico de desarrollo. NUNCA lleva el texto leído: solo su longitud. */
export type SpeechDiag = {
  lang: AssistantLang
  requestedURI: string | null
  requestedAvailable: boolean
  effective: { voiceURI: string; name: string; lang: string; local: boolean } | null
  assignedURI: string | null
  fallback: Fallback
  voicesLoaded: number
  allowRemote: boolean
  rate: number
  pitch: number
  textChars: number
}

export function buildSpeechDiag(input: {
  lang: AssistantLang
  prefs: SpeechPrefs
  voices: readonly VoiceInfo[]
  resolved: Resolved<VoiceInfo>
  assignedURI: string | null
  allowRemote: boolean
  textChars: number
}): SpeechDiag {
  const requestedURI = input.prefs.voices[input.lang] ?? null
  const v = input.resolved.voice
  return {
    lang: input.lang,
    requestedURI,
    requestedAvailable: requestedURI !== null && input.voices.some((x) => x.voiceURI === requestedURI),
    effective: v ? { voiceURI: v.voiceURI, name: v.name, lang: v.lang, local: v.localService } : null,
    assignedURI: input.assignedURI,
    fallback: input.resolved.fallback,
    voicesLoaded: input.voices.length,
    allowRemote: input.allowRemote,
    rate: input.prefs.rate,
    pitch: input.prefs.pitch,
    textChars: input.textChars,
  }
}

export const SAMPLE_PHRASE: Record<AssistantLang, string> = {
  es: 'Hola, soy tu asistente. Así suena mi voz.',
  ca: 'Hola, sóc el teu assistent. Així sona la meva veu.',
  en: 'Hello, I am your assistant. This is how my voice sounds.',
}

/** `starting` = pedida pero sin evento `start` todavía; `speaking`/`paused` solo con eventos reales del motor. */
export type SpeechStatus = 'idle' | 'starting' | 'speaking' | 'paused'

/** Fase del asistente para el dock: procesando una petición, hablando (o en pausa) o nada. El micrófono manda sobre todo. */
export type AssistantPhase = 'processing' | 'speaking' | 'paused' | null

export function assistantPhase(input: { micOn: boolean; requestLoading: boolean; speech: SpeechStatus }): AssistantPhase {
  if (input.micOn) return null // escuchar al usuario nunca convive con otro estado
  if (input.requestLoading) return 'processing'
  if (input.speech === 'speaking') return 'speaking'
  if (input.speech === 'paused') return 'paused'
  return null
}
