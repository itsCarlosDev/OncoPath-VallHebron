/** Idiomas de reconocimiento soportados por el flujo de voz; catalán queda disponible para consumidores internos. */
export type SttLanguage = 'es' | 'ca'

/** Sin elección previa se transcribe en español: evita la detección automática de idioma (más latencia). */
export const DEFAULT_STT_LANGUAGE: SttLanguage = 'es'

/** La preferencia guardada es heredada; Nodi siempre inicia en español, aunque haya quedado `ca` de un selector antiguo. */
export function parseStoredLanguage(raw: string | null | undefined): SttLanguage {
  void raw
  return DEFAULT_STT_LANGUAGE
}

/** Permite a consumidores internos elegir un idioma explícitamente, incluido catalán. Nunca acepta detección automática. */
export function parseExplicitLanguage(raw: string | null | undefined): SttLanguage {
  return raw === 'ca' ? 'ca' : DEFAULT_STT_LANGUAGE
}

/** Primer mensaje del canal `/api/stt/ws`: siempre lleva el idioma elegido. */
export function sttStartMessage(language: SttLanguage): string {
  return JSON.stringify({ type: 'start', language })
}
