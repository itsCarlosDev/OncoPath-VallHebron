// Mensajes de los coachmarks, configurables y reutilizables (futuros consejos de Dashboard, Datos y Mapa: una entrada nueva).
// Honestidad: nada de prometer respuestas de IA ni una transcripción que puede no estar instalada.

export type CoachmarkContext = {
  /** Se sabe que el motor de transcripción local NO está disponible (solo se conoce tras intentar usar el micrófono). */
  sttUnavailable?: boolean
}

export type CoachmarkConfig = {
  id: string
  title: string
  body: (ctx: CoachmarkContext) => string
  actionLabel: string
  /** Etiqueta accesible de la X. */
  closeLabel: string
}

export const AI_DOCK_COACHMARK: CoachmarkConfig = {
  id: 'ai-dock-orb',
  title: '¿Sabías que puedes hablarme?',
  body: ({ sttUnavailable }) =>
    sttUnavailable
      ? 'Pulsa aquí para abrir las herramientas de voz. La transcripción local no está disponible ahora (ver docs/STT.md). Todavía no hay respuestas de IA.'
      : 'Pulsa aquí para dictar una pregunta. El dictado usa Whisper en este equipo cuando está instalado. Todavía no hay respuestas de IA.',
  actionLabel: 'Abrir asistente',
  closeLabel: 'Cerrar consejo',
}
