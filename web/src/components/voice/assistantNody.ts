import type { NodyState } from '../nody/nodyModel.ts'
import type { AssistantPhase } from './speechPrefs.ts'

/**
 * Adaptador entre el estado REAL del asistente y el estado visual de Nody. Lógica pura (se prueba con `node --test`).
 *
 * Semántica de las props del dock (no se inventa ninguna):
 * - `micOn`: el usuario está capturando voz (micrófono activo o pidiendo permiso). Manda sobre la fase de la IA, como ya hacía el orbe.
 * - `phase`: fase de la IA (`processing` = consultando; `speaking`/`paused` = reproduciendo su respuesta con Web Speech). No es la voz del usuario.
 * - `error`: error real del micrófono (`MIC_ERRORS`). Es el único error que el dock conoce.
 * - `attention`: el puntero o el teclado están sobre el botón del asistente.
 *
 * Prioridad: escucha > error > procesando > respuesta > atención > reposo. `joy` NO se usa en el dock: no existe un evento real de
 * «acción completada» que lo dispare, y no se simula uno.
 */
export type AssistantNodyInput = {
  micOn: boolean
  phase: AssistantPhase
  error?: boolean
  attention?: boolean
}

export function nodyStateFor({ micOn, phase, error = false, attention = false }: AssistantNodyInput): NodyState {
  if (micOn) return 'listening'
  if (error) return 'error'
  if (phase === 'processing') return 'thinking'
  if (phase === 'speaking' || phase === 'paused') return 'responding'
  if (attention) return 'attention'
  return 'idle'
}
