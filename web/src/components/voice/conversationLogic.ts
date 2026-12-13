// Modo conversación por voz (T-024): lógica PURA, sin React ni DOM. Se prueba con `node --test tests/web/`, así que solo usa
// sintaxis de TypeScript borrable (nada de enums ni de propiedades de parámetro).
//
// Dos piezas:
//  1. Detector de fin de voz (`createEndpointDetector`): decide cuándo termina de hablar quien dicta, a partir de la señal
//     `active` que YA calcula `micLevelEstimator` (RMS contra un suelo de ruido adaptativo, con histéresis). Sin dependencias
//     ni modelo de VAD: es detección de ENERGÍA, no de habla (ver límites en docs/tasks/T-024).
//  2. Máquina de estados del turno (`conversationReducer`): escuchar → terminar → cuenta atrás → enviar → leer la respuesta.
//     Cada paso de «avance automático» tiene una salida (cancelar, editar, apagar el modo) que lo detiene.

// ---------------------------------------------------------------- detector de fin de voz

export type EndpointConfig = {
  /** Silencio continuo, DESPUÉS de haber oído voz, que cierra la grabación. */
  silenceMs: number
  /** Voz acumulada necesaria para dar por iniciada la frase (un golpe o un clic no cuentan). */
  minSpeechMs: number
  /** Una pausa de actividad menor que esto no interrumpe el acumulado de voz (huecos entre sílabas). */
  speechGapMs: number
  /** Sin voz en todo este tiempo (con el motor listo): se cancela sin enviar nada. */
  noSpeechMs: number
  /** Tope de seguridad de una grabación (un ruido continuo nunca cerraría por silencio). */
  maxRecordingMs: number
}

export const DEFAULT_ENDPOINT: EndpointConfig = {
  silenceMs: 2000,
  minSpeechMs: 300,
  speechGapMs: 300,
  noSpeechMs: 12_000,
  maxRecordingMs: 60_000,
}

export type EndpointVerdict = 'wait' | 'silence' | 'no-speech' | 'max'

export type EndpointInput = {
  /** Hay actividad de voz en este instante (`LevelEstimate.active`). */
  active: boolean
  /** Whisper ya entregó texto de esta grabación: confirma que hubo voz aunque la energía fuera baja. */
  hasText: boolean
  /** El motor de transcripción está listo. Mientras carga no corre el reloj de silencio ni el de «sin voz». */
  ready: boolean
  /** Milisegundos desde el paso anterior. */
  dtMs: number
}

/** Tiempo discreto (`dtMs`), sin reloj propio: determinista y comprobable con señales sintéticas. */
export function createEndpointDetector(config: EndpointConfig = DEFAULT_ENDPOINT) {
  let heard = false
  let voicedMs = 0
  let gapMs = 0
  let silenceMs = 0
  let waitedMs = 0
  let recordedMs = 0
  return {
    step(input: EndpointInput): EndpointVerdict {
      recordedMs += input.dtMs
      if (input.active) {
        voicedMs += input.dtMs
        gapMs = 0
        silenceMs = 0
      } else {
        gapMs += input.dtMs
        if (gapMs > config.speechGapMs && !heard) voicedMs = 0 // el ruido suelto no se acumula hasta parecer una frase
      }
      if (!heard && (voicedMs >= config.minSpeechMs || input.hasText)) heard = true

      if (recordedMs >= config.maxRecordingMs) return 'max'
      if (!input.ready) return 'wait'
      if (heard) {
        if (!input.active) silenceMs += input.dtMs
        return silenceMs >= config.silenceMs ? 'silence' : 'wait'
      }
      waitedMs += input.dtMs
      return waitedMs >= config.noSpeechMs ? 'no-speech' : 'wait'
    },
    /** ¿Se ha empezado a hablar? (la UI puede mostrar «Te escucho» solo entonces). */
    get heard() {
      return heard
    },
  }
}

// ---------------------------------------------------------------- texto para leer

/** Máximo de caracteres que se leen solos: el resto está en pantalla (las tablas nunca se leen). */
export const MAX_SPOKEN_CHARS = 280

/** Resumen hablado: el `tts_text` del backend recortado en un límite de frase (o de palabra) y sin saltos de línea. */
export function spokenSummary(ttsText: string, maxChars: number = MAX_SPOKEN_CHARS): string {
  const text = ttsText.replace(/\s+/g, ' ').trim()
  if (text.length <= maxChars) return text
  const head = text.slice(0, maxChars)
  const sentenceEnd = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '))
  if (sentenceEnd >= maxChars * 0.4) return head.slice(0, sentenceEnd + 1)
  const wordEnd = head.lastIndexOf(' ')
  return `${(wordEnd > 0 ? head.slice(0, wordEnd) : head).replace(/[,;:\s]+$/, '')}…`
}

// ---------------------------------------------------------------- máquina de estados del turno

export const COUNTDOWN_SECONDS = 3
/** Más que el plazo de cierre de Whisper (4 s): si «terminando» no concluye, se abandona y se devuelve el control. */
export const FINISH_TIMEOUT_MS = 6000

export type ConversationPhase =
  | 'idle' // sin turno en curso (también con el modo desactivado)
  | 'listening' // grabando; el detector vigila el silencio
  | 'finishing' // micrófono liberado; Whisper cierra la última frase
  | 'countdown' // texto reconocido a la vista: «Cancelar» / «Editar» antes de enviar
  | 'awaiting' // enviada: esperando la respuesta (y, si llega bien, se lee)

export type ConversationNotice =
  | 'no-speech' // no se oyó nada
  | 'empty' // se oyó algo pero Whisper no entregó texto
  | 'incomplete' // la transcripción pudo quedar incompleta: se revisa antes de enviar
  | 'unavailable' // sin motor local de transcripción
  | 'mic' // el micrófono se perdió
  | 'timeout' // Whisper no terminó a tiempo
  | 'speech-blocked' // el navegador no dejó leer en voz alta: queda «Escuchar»

export type ConversationState = {
  enabled: boolean
  phase: ConversationPhase
  /** Identifica el turno: lo que llega de uno anterior (cancelado) se ignora. */
  turn: number
  secondsLeft: number
  /** Pregunta que se envió automáticamente en este turno (y cuya respuesta se leerá). */
  question: string | null
  notice: ConversationNotice | null
  /** El turno terminó sin enviar y el usuario debe revisar el texto: abrir el editor. */
  openEditor: boolean
}

export const CONVERSATION_IDLE: ConversationState = { enabled: false, phase: 'idle', turn: 0, secondsLeft: 0, question: null, notice: null, openEditor: false }

export type ConversationEvent =
  | { type: 'enable'; enabled: boolean }
  | { type: 'start' }
  | { type: 'end' } // fin de la grabación (silencio, botón «Terminar» o Escape)
  | { type: 'abort'; notice: ConversationNotice } // se abandona sin enviar (sin voz, micrófono perdido, motor no disponible…)
  | { type: 'cancel' }
  | { type: 'edit' }
  | { type: 'finished'; turn: number; text: string; result: 'done' | 'incomplete' }
  | { type: 'finish-timeout'; turn: number }
  | { type: 'tick'; turn: number }
  | { type: 'responded'; turn: number }
  | { type: 'answer-failed'; turn: number }
  | { type: 'speech-blocked' }
  | { type: 'ack-notice' }

const settle = (state: ConversationState, patch: Partial<ConversationState> = {}): ConversationState => ({
  ...state,
  phase: 'idle',
  secondsLeft: 0,
  question: null,
  openEditor: false,
  ...patch,
})

/** Transición pura. Todo evento de un turno que ya no es el vigente (o de otra fase) se ignora: devuelve el mismo estado. */
export function conversationReducer(state: ConversationState, event: ConversationEvent): ConversationState {
  switch (event.type) {
    case 'enable':
      // Apagar el modo detiene cualquier avance automático; una grabación en curso sigue como dictado manual.
      return event.enabled ? { ...settle(state), enabled: true, turn: state.turn + 1 } : { ...settle(state), enabled: false, turn: state.turn + 1 }
    case 'start':
      return state.enabled ? { ...settle(state), enabled: true, phase: 'listening', turn: state.turn + 1 } : state
    case 'end':
      return state.phase === 'listening' ? { ...state, phase: 'finishing' } : state
    case 'abort':
      return state.phase === 'listening' || state.phase === 'finishing' ? settle(state, { turn: state.turn + 1, notice: event.notice }) : state
    case 'cancel':
      return state.phase === 'idle' ? state : settle(state, { turn: state.turn + 1 })
    case 'edit':
      // Editar detiene el envío automático y devuelve el control (el editor se abre).
      return state.phase === 'countdown' ? settle(state, { turn: state.turn + 1, openEditor: true }) : state
    case 'finished': {
      if (state.phase !== 'finishing' || event.turn !== state.turn) return state
      const text = event.text.trim()
      if (!text) return settle(state, { turn: state.turn + 1, notice: 'empty' })
      // Una transcripción posiblemente incompleta nunca se envía sola: se revisa.
      if (event.result === 'incomplete') return settle(state, { turn: state.turn + 1, notice: 'incomplete', openEditor: true })
      return { ...state, phase: 'countdown', secondsLeft: COUNTDOWN_SECONDS, question: text, notice: null }
    }
    case 'finish-timeout':
      return state.phase === 'finishing' && event.turn === state.turn ? settle(state, { turn: state.turn + 1, notice: 'timeout', openEditor: true }) : state
    case 'tick': {
      if (state.phase !== 'countdown' || event.turn !== state.turn) return state
      if (state.secondsLeft > 1) return { ...state, secondsLeft: state.secondsLeft - 1 }
      return { ...state, phase: 'awaiting', secondsLeft: 0 }
    }
    case 'responded':
    case 'answer-failed':
      return state.phase === 'awaiting' && event.turn === state.turn ? settle(state) : state
    case 'speech-blocked':
      return { ...state, notice: 'speech-blocked' }
    case 'ack-notice':
      return state.notice ? { ...state, notice: null } : state
  }
}

/**
 * Qué hacer cuando termina el reconocimiento (con el modo activo): `finish` si el turno esperaba el texto; `discard` si el turno
 * se canceló o se abandonó mientras se grababa (el texto que llegue tarde no debe quedar); `ignore` en cualquier otro caso,
 * p. ej. un aviso repetido: NUNCA se borra un borrador que el usuario puede estar editando.
 */
export function finishDisposition(phase: ConversationPhase, discardPending: boolean): 'finish' | 'discard' | 'ignore' {
  if (phase === 'finishing') return 'finish'
  return discardPending ? 'discard' : 'ignore'
}

/** Mensajes visibles de cada aviso. «speech-blocked» no afirma que el audio funcionara. */
export const NOTICE_TEXT: Record<ConversationNotice, string> = {
  'no-speech': 'No he oído nada. Pulsa Hablar para intentarlo de nuevo.',
  empty: 'No he reconocido ninguna frase. Pulsa Hablar para repetir.',
  incomplete: 'Revisa el texto antes de enviarlo: puede estar incompleto o ser demasiado largo.',
  unavailable: 'El modo conversación necesita la transcripción local, que no está disponible.',
  mic: 'Se perdió el micrófono. Puedes volver a pulsar Hablar.',
  timeout: 'La transcripción tardó demasiado en cerrarse: revisa el texto antes de enviar.',
  'speech-blocked': 'No se pudo leer la respuesta en voz alta. Pulsa «Escuchar» en la respuesta.',
}
