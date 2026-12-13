// Presentación del AI Dock respecto al sidebar. Lógica pura (sin React): se prueba con `node --test tests/web/`.
// El dock es UNA sola instancia: esto solo decide si se ve completo o minimizado a su orbe.

/** `auto`: lo decide el sidebar; `open`/`minimized`: elección explícita del usuario. */
export type DockPreference = 'auto' | 'open' | 'minimized'

export type DockActivity = {
  /** Micrófono pidiendo permiso o capturando. */
  micOn: boolean
  /** «Terminando transcripción…» tras Detener. */
  finishing: boolean
  /** Editor de la pregunta abierto. */
  composerOpen: boolean
  /** Hay subtítulos en pantalla. */
  hasLive: boolean
  /** Voz detectada pendiente de reconocimiento. */
  pending: boolean
  /** Error de micrófono visible: el usuario debe poder verlo. */
  micError: boolean
  /** Panel de respuesta del asistente visible (o petición en curso). */
  answerOpen?: boolean
}

/** Hay una interacción en curso: el dock nunca se minimiza solo (ni se ofrece minimizar) para no perder «Detener» ni el editor. */
export function isDockBusy(a: DockActivity): boolean {
  return a.micOn || a.finishing || a.composerOpen || a.hasLive || a.pending || a.micError || Boolean(a.answerOpen)
}

/**
 * `overlayOpen`: otro overlay (menú de perfil…) necesita el espacio inferior. Con el dock en reposo se minimiza TEMPORALMENTE
 * (no cambia la preferencia: al cerrarse el overlay vuelve el estado previo). Con actividad nunca se minimiza.
 */
export function resolveDockMinimized(input: {
  sidebarExpanded: boolean
  preference: DockPreference
  busy: boolean
  overlayOpen?: boolean
  /** Móvil (< md): en reposo el asistente es una barra inferior compacta y se abre al pulsarla; `open` lo abre. */
  compact?: boolean
}): boolean {
  if (input.busy) return false
  if (input.overlayOpen) return true
  if (input.preference === 'minimized') return true
  if (input.preference === 'open') return false
  return input.compact === true || input.sidebarExpanded
}
