// Borrador de la pregunta dictada: lógica PURA, sin React ni DOM. Se prueba con `node --test` (tests/web/), así que solo usa
// sintaxis de TypeScript borrable (nada de enums ni de propiedades de parámetro).
//
// Por qué existe: los subtítulos solo enseñan lo reciente y tienen límites (3 líneas, últimas frases). El borrador es otra
// cosa: la pregunta COMPLETA, acumulada y editable, que nunca depende de esos límites. Se alimenta de los eventos de
// Whisper (no de la lista de subtítulos) y es el único sitio donde vive el texto confirmado.
//
// Modelo (una sola versión de cada frase, sin contradicciones):
//   texto = base + finales de la sesión actual, ordenados por `seq`
//   - `base`: texto confirmado antes de la sesión actual: frases de sesiones anteriores y EDICIONES MANUALES del usuario.
//   - `finals`: frases confirmadas de la sesión actual que aún no se han plegado a la base.
//   - `partial`: la frase en curso (provisional). NO forma parte del texto editable hasta que llega su final.
//   - `folded`: `seq` ya plegados o descartados. Si llegan de nuevo (duplicados o tardíos) se ignoran.
// Cada evento lleva la sesión que lo generó: los de una sesión anterior se ignoran.

export type DraftEvent = { session: number; kind: 'partial' | 'final'; seq: number; text: string }
export type DraftSegment = { seq: number; text: string }
export type DraftState = {
  session: number
  base: string
  finals: DraftSegment[]
  folded: number[]
  partial: DraftSegment | null
}

export const EMPTY_DRAFT: DraftState = { session: 0, base: '', finals: [], folded: [], partial: null }

/** Une dos trozos con un único espacio, salvo que el primero ya termine en espacio o salto de línea. */
export function joinParts(a: string, b: string): string {
  if (!a) return b
  if (!b) return a
  return /\s$/.test(a) ? a + b : `${a} ${b}`
}

/** Texto confirmado completo: la base (con las ediciones del usuario) más las frases finales de la sesión actual. */
export function draftText(state: DraftState): string {
  return state.finals.reduce((acc, segment) => joinParts(acc, segment.text), state.base)
}

export function wordCount(text: string): number {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}

export function isDraftEmpty(state: DraftState): boolean {
  return draftText(state).trim() === ''
}

/**
 * Empieza una sesión de dictado nueva y CONTINÚA el borrador: el texto actual (con sus correcciones) pasa a ser la base.
 * Para una pregunta nueva se descarta antes (`discard`). Los `seq` vuelven a 0 en cada sesión, por eso se reinicia `folded`.
 */
export function startSession(state: DraftState, session: number): DraftState {
  return { session, base: draftText(state), finals: [], folded: [], partial: null }
}

/** Aplica un evento de Whisper. Idempotente: devuelve el MISMO objeto si no hay nada que cambiar. */
export function applyEvent(state: DraftState, event: DraftEvent): DraftState {
  if (event.session !== state.session) return state // evento de una sesión anterior (o aún no iniciada)
  const text = event.text.trim()
  if (!text || state.folded.includes(event.seq)) return state

  if (event.kind === 'partial') {
    if (state.finals.some((f) => f.seq >= event.seq)) return state // parcial tardío de una frase ya confirmada
    if (state.partial && state.partial.seq === event.seq && state.partial.text === text) return state
    return { ...state, partial: { seq: event.seq, text } }
  }

  const existing = state.finals.find((f) => f.seq === event.seq)
  if (existing && existing.text === text) {
    // retransmisión duplicada: sin cambios, salvo que quedase un parcial obsoleto
    return state.partial && state.partial.seq <= event.seq ? { ...state, partial: null } : state
  }
  const finals = existing
    ? state.finals.map((f) => (f.seq === event.seq ? { seq: event.seq, text } : f))
    : [...state.finals, { seq: event.seq, text }].sort((a, b) => a.seq - b.seq)
  // El final del mismo segmento SUSTITUYE a su provisional: nunca conviven (no se duplican palabras).
  const partial = state.partial && state.partial.seq <= event.seq ? null : state.partial
  return { ...state, finals, partial }
}

/**
 * Edición manual: el texto del editor pasa a ser la base. Las frases ya incluidas se pliegan (`folded`): una
 * actualización tardía de esas mismas frases no puede sobrescribir lo que el usuario ha corregido.
 */
export function editText(state: DraftState, text: string): DraftState {
  if (text === draftText(state)) return state
  return { ...state, base: text, finals: [], folded: [...state.folded, ...state.finals.map((f) => f.seq)] }
}

/** Descarta la pregunta. Lo que aún llegue de las frases descartadas se ignora; una frase nueva sí se acepta. */
export function discard(state: DraftState): DraftState {
  const seen = [...state.finals.map((f) => f.seq), ...(state.partial ? [state.partial.seq] : [])]
  return { ...state, base: '', finals: [], folded: [...state.folded, ...seen], partial: null }
}

/** Fin de sesión incompleto (timeout o conexión perdida): lo último reconocido, aunque provisional, se conserva. */
export function promotePartial(state: DraftState): DraftState {
  const partial = state.partial
  if (!partial) return state
  const kept = state.folded.includes(partial.seq) || state.finals.some((f) => f.seq >= partial.seq)
  if (kept) return { ...state, partial: null }
  return { ...state, partial: null, finals: [...state.finals, partial].sort((a, b) => a.seq - b.seq) }
}

/** Fin de sesión normal: un provisional que no llegó a confirmarse (p. ej. filtrado como alucinación) no es texto. */
export function dropPartial(state: DraftState): DraftState {
  return state.partial ? { ...state, partial: null } : state
}

// ---------------------------------------------------------------- finalización de la sesión (al pulsar «Detener»)

export type FinishState = 'idle' | 'finishing' | 'done' | 'incomplete'
export type FinishEvent = 'begin' | 'stop-sent' | 'closed' | 'timeout' | 'lost'

/**
 *  - `begin`: empieza un dictado.
 *  - `stop-sent`: el usuario pulsó «Detener»; se espera el final pendiente de Whisper («Terminando transcripción…»).
 *  - `closed`: el servidor envió lo pendiente y cerró: la pregunta está completa.
 *  - `timeout`: el servidor no respondió a tiempo (mecanismo existente): lo recuperado puede estar incompleto.
 *  - `lost`: se perdió la conexión: lo recuperado puede estar incompleto.
 */
export function nextFinish(current: FinishState, event: FinishEvent): FinishState {
  switch (event) {
    case 'begin':
      return 'idle'
    case 'stop-sent':
      return 'finishing'
    case 'closed':
      return current === 'finishing' ? 'done' : current
    case 'timeout':
    case 'lost':
      return 'incomplete'
  }
}

/** ¿Debe abrirse solo el editor? Cuando termina el reconocimiento y hay algo que revisar. */
export function shouldOpenComposer(finish: FinishState, empty: boolean): boolean {
  return (finish === 'done' || finish === 'incomplete') && !empty
}

// ---------------------------------------------------------------- almacén (se usa con useSyncExternalStore)

export type DraftStore = {
  getState: () => DraftState
  subscribe: (listener: () => void) => () => void
  startSession: (session: number) => void
  applyEvent: (event: DraftEvent) => void
  edit: (text: string) => void
  discard: () => void
  /** Cierra la sesión: `incomplete` conserva el último provisional; si no, se descarta. */
  settle: (incomplete: boolean) => void
  /** Texto validado por el usuario, listo para usar como entrada de una futura consulta a la IA. */
  getPromptText: () => string
}

export function createDraftStore(): DraftStore {
  let state = EMPTY_DRAFT
  const listeners = new Set<() => void>()
  const set = (next: DraftState) => {
    if (next === state) return
    state = next
    listeners.forEach((listener) => listener())
  }
  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    startSession: (session) => set(startSession(state, session)),
    applyEvent: (event) => set(applyEvent(state, event)),
    edit: (text) => set(editText(state, text)),
    discard: () => set(discard(state)),
    settle: (incomplete) => set(incomplete ? promotePartial(state) : dropPartial(state)),
    getPromptText: () => draftText(state).trim(),
  }
}
