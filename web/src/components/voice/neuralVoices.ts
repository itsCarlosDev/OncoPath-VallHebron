// Lógica PURA de la voz neuronal local (Piper): identificadores, qué voces están usables y qué motor habla.
// Sin DOM ni red; se prueba con `node --test tests/web/`. La política es de OPT-IN: la voz neuronal solo se usa si la
// persona la ELIGIÓ y está instalada; si no, todo sigue como con Web Speech.
import type { AssistantLang, TtsStatusResult, TtsVoice } from '../../lib/contracts.ts'
import { resolveVoice, type Fallback, type SpeechPrefs, type VoiceInfo } from './speechPrefs.ts'

export const NEURAL_PREFIX = 'neural:'

export const neuralURI = (id: string) => `${NEURAL_PREFIX}${id}`

/** Id del catálogo (`es_ES-davefx-medium`) si `uri` es una voz neuronal; si no, `null` (es una voz del navegador). */
export function parseNeuralURI(uri: string | undefined | null): string | null {
  if (!uri || !uri.startsWith(NEURAL_PREFIX)) return null
  const id = uri.slice(NEURAL_PREFIX.length)
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null
}

/** Voces neuronales UTILIZABLES ahora para un idioma: el motor está disponible y la voz instalada y verificada. */
export function usableNeuralVoices(status: TtsStatusResult | null, lang: AssistantLang): TtsVoice[] {
  if (!status || !status.available) return []
  return status.voices.filter((v) => v.installed && v.lang === lang)
}

export type EngineChoice<T extends VoiceInfo = VoiceInfo> =
  | { kind: 'neural'; voice: TtsVoice }
  | { kind: 'browser'; voice: T; fallback: Fallback }
  | { kind: 'none' }

/**
 * Motor que hablará. Neuronal solo si la voz guardada para ese idioma es neuronal Y está usable; si estaba elegida pero ya
 * no lo está (motor sin instalar, voz borrada, API caída) cae a Web Speech con el mismo aviso `missing` de siempre.
 */
export function chooseEngine<T extends VoiceInfo>(input: {
  prefs: SpeechPrefs
  lang: AssistantLang
  neural: TtsStatusResult | null
  voices: readonly T[]
  allowRemote: boolean
}): EngineChoice<T> {
  const savedId = parseNeuralURI(input.prefs.voices[input.lang])
  if (savedId) {
    const voice = usableNeuralVoices(input.neural, input.lang).find((v) => v.id === savedId)
    if (voice) return { kind: 'neural', voice }
  }
  const browser = resolveVoice(input.voices, input.prefs, input.lang, input.allowRemote)
  if (browser.voice) return { kind: 'browser', voice: browser.voice, fallback: browser.fallback }
  return { kind: 'none' }
}

export const describeNeuralVoice = (v: TtsVoice) => `${v.name} · ${v.lang} · neuronal local (Piper)`

/** Aviso cuando la voz neuronal elegida ya no se puede usar y se habla con el navegador. */
export function neuralFallbackNotice(choice: EngineChoice, prefs: SpeechPrefs, lang: AssistantLang): string | null {
  if (choice.kind !== 'browser' || !parseNeuralURI(prefs.voices[lang])) return null
  return `La voz neuronal elegida no está disponible; se usa ${choice.voice.name}.`
}

export const NEURAL_FALLBACK_NOTICE = 'La voz neuronal local no respondió; se usa la voz del navegador.'
