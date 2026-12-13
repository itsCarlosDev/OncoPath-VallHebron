// Lógica PURA del asistente en la interfaz (sin React ni DOM): estado de la petición, acciones permitidas y
// selección de voz. Se prueba con `node --test tests/web/` (imports relativos con extensión para Node).
import { ASSISTANT_MAX_QUESTION, ASSISTANT_ROUTE_IDS, CLINICAL_ASSISTANT_ROUTE_IDS } from '../../lib/contracts.ts'
import type { AssistantAction, AssistantContext, AssistantLang, AssistantResponse, AssistantScreen } from '../../lib/contracts.ts'

/** ¿Se puede enviar? Pregunta no vacía y dentro del límite, y nada que lo impida (dictado en curso, petición en vuelo). */
export function canSend(text: string, blocked: boolean): boolean {
  const trimmed = text.trim()
  return !blocked && trimmed.length > 0 && trimmed.length <= ASSISTANT_MAX_QUESTION
}

/** La petición del asistente comparte el idioma efectivo de transcripción: español por defecto o catalán explícito. */
export function languageForRequest(selected: 'es' | 'ca'): AssistantLang {
  return selected
}

/**
 * Ruta a la que puede navegar una acción, o null. Doble comprobación: el id debe estar en la lista permitida del contrato
 * Y existir en las rutas reales de la app (no `devOnly`, que ya no están en `routes`). Nunca se navega a una URL libre.
 */
export function resolveAction(action: AssistantAction, routes: readonly { id: string; path: string }[]): string | null {
  if (action.type !== 'navigate') return null
  if (!ASSISTANT_ROUTE_IDS.includes(action.route_id) && !CLINICAL_ASSISTANT_ROUTE_IDS.includes(action.route_id)) return null
  const route = routes.find((r) => r.id === action.route_id)
  if (!route) return null
  if (action.nhc == null) return action.route_id === 'patients' ? null : route.path
  if (action.route_id !== 'patients' || !isPatientCode(action.nhc)) return null
  return route.path + '?' + new URLSearchParams({ nhc: action.nhc }).toString()
}

export function isPatientCode(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9A-F]{1,128}$/i.test(value)
}

const CLINICAL_SCREENS = new Set(['oncopath', ...CLINICAL_ASSISTANT_ROUTE_IDS])

export function clinicalViewContext(
  location: Pick<Location, 'pathname' | 'search'>,
  routes: readonly { id: string; path: string }[],
): AssistantContext {
  const pathname = location.pathname.replace(/\/$/, '')
  const id = routes.find((route) => route.path === pathname)?.id
  if (!id || !CLINICAL_SCREENS.has(id)) return {}
  const screen = id as AssistantScreen
  const nhc = screen === 'patients' ? new URLSearchParams(location.search).get('nhc') : null
  return isPatientCode(nhc) ? { screen, selected_nhc: nhc.toUpperCase() } : { screen }
}

/** Máximo de botones de acción que se pintan: el servidor ya limita a 5; aquí se evita una fila interminable. */
const MAX_VISIBLE_ACTIONS = 3

/**
 * Acciones que se pueden MOSTRAR: solo `navigate` permitidas y existentes (ver `resolveAction`), una por destino (una respuesta
 * manipulada con `map` repetido no duplica botones ni claves de React) y con tope. Nada que no pase el filtro llega a pintarse.
 */
export function visibleActions(actions: readonly AssistantAction[], routes: readonly { id: string; path: string }[]): { action: AssistantAction; path: string }[] {
  const seen = new Set<string>()
  const out: { action: AssistantAction; path: string }[] = []
  for (const action of actions) {
    const path = resolveAction(action, routes)
    if (path === null || seen.has(action.route_id)) continue
    seen.add(action.route_id)
    out.push({ action, path })
    if (out.length >= MAX_VISIBLE_ACTIONS) break
  }
  return out
}

// --- Estado de la petición -----------------------------------------------------------------------

export type AssistantState =
  | { phase: 'idle' }
  | { phase: 'loading'; question: string; requestId: number; remote: boolean }
  | { phase: 'done'; question: string; response: AssistantResponse }
  | { phase: 'failed'; question: string; message: string }

export type AssistantEvent =
  | { type: 'send'; question: string; requestId: number; remote?: boolean }
  | { type: 'resolve'; requestId: number; response: AssistantResponse }
  | { type: 'fail'; requestId: number; message: string }
  | { type: 'cancel' }
  | { type: 'reset' }

export const ASSISTANT_IDLE: AssistantState = { phase: 'idle' }

/** Una respuesta tardía de una petición anterior (otro `requestId`) o ya cancelada se ignora. */
export function assistantReducer(state: AssistantState, event: AssistantEvent): AssistantState {
  switch (event.type) {
    case 'send':
      return { phase: 'loading', question: event.question, requestId: event.requestId, remote: event.remote === true }
    case 'resolve':
      return state.phase === 'loading' && state.requestId === event.requestId
        ? { phase: 'done', question: state.question, response: event.response }
        : state
    case 'fail':
      return state.phase === 'loading' && state.requestId === event.requestId
        ? { phase: 'failed', question: state.question, message: event.message }
        : state
    case 'cancel':
      return state.phase === 'loading' ? ASSISTANT_IDLE : state
    case 'reset':
      return ASSISTANT_IDLE
  }
}

export type AssistantView = 'idle' | 'loading' | 'success' | 'empty' | 'no_match' | 'needs_remote' | 'error' | 'failed'

/** Vista que debe pintar la interfaz. Loading, vacío, sin coincidencia y error son estados distintos. */
export function viewOf(state: AssistantState): AssistantView {
  switch (state.phase) {
    case 'idle':
      return 'idle'
    case 'loading':
      return 'loading'
    case 'failed':
      return 'failed'
    case 'done':
      if (state.response.status === 'no_match' && state.response.remote_available === true) return 'needs_remote' // se ofrece, no se envía
      return state.response.status === 'ok' ? 'success' : state.response.status
  }
}

// --- Voz (Web Speech) ----------------------------------------------------------------------------

export type VoiceLike = { lang: string; localService: boolean; default?: boolean; name?: string }
export type VoiceAvailability = 'local' | 'remote-only' | 'none'

export const primaryTag = (lang: string) => lang.replace('_', '-').split('-')[0].toLowerCase()

function candidates<T extends VoiceLike>(voices: readonly T[], lang: AssistantLang): T[] {
  return voices.filter((v) => primaryTag(v.lang) === lang)
}

/** Hay voz local, solo voces en línea (el navegador podría enviar el texto fuera) o ninguna para ese idioma. */
export function voiceAvailability(voices: readonly VoiceLike[], lang: AssistantLang): VoiceAvailability {
  const list = candidates(voices, lang)
  if (list.some((v) => v.localService)) return 'local'
  return list.length > 0 ? 'remote-only' : 'none'
}

/** Voz a usar. Las locales siempre primero; una voz en línea SOLO con consentimiento explícito (`allowRemote`). */
export function pickVoice<T extends VoiceLike>(voices: readonly T[], lang: AssistantLang, allowRemote: boolean): T | null {
  const list = candidates(voices, lang)
  const pool = list.some((v) => v.localService) ? list.filter((v) => v.localService) : allowRemote ? list : []
  return pool.find((v) => v.default) ?? pool[0] ?? null
}

export const LANG_NAMES: Record<AssistantLang, string> = { es: 'español', ca: 'catalán', en: 'inglés' }
