// Lógica PURA (sin React ni DOM) de la visibilidad del texto y del skeleton del AI Dock. Se prueba con `node --test`
// (tests/web/ y tests/test_web_logic.py), así que solo usa sintaxis de TypeScript borrable: nada de enums ni de
// propiedades de parámetro.

import type { Caption } from './useTranscription'

/** Voz continua mínima antes de dar por «pendiente» un reconocimiento: es lo que el servidor ignora como golpe/clic. */
export const PENDING_ARM_MS = 350
/** Huecos de voz más cortos que esto (valles entre sílabas) no cortan la racha de voz continua. */
export const PENDING_GAP_MS = 300
/** Tras acabar la voz, cuánto se espera al texto antes de abandonar el skeleton (el final suele llegar en ~1,1–1,4 s). */
export const PENDING_GRACE_MS = 1600

/** Fundido de salida del texto antes de retirarlo. Corto: no retrasa ni pierde nada, solo suaviza el cambio. */
export const TRANSCRIPT_FADE_MS = 220
/** Un hueco de voz más corto que esto (valle entre sílabas o palabras) no apaga los tres puntos de escucha. */
export const SPEAKING_HOLD_MS = 450

/** Línea que muestra el dock: la frase en curso si la hay; si no, la última confirmada. Una sola, para no crecer. */
export function currentLine(finals: Caption[], partial: Caption | null): { text: string; inProgress: boolean } | null {
  if (partial) return { text: partial.text, inProgress: true }
  const last = finals.at(-1)
  return last ? { text: last.text, inProgress: false } : null
}

/** Firma del contenido visible: cambia con cualquier frase nueva o corrección. */
export function contentKey(finals: Caption[], partial: Caption | null): string {
  return `${finals.length}:${finals.at(-1)?.seq ?? -1}:${finals.at(-1)?.text.length ?? 0}:${partial?.seq ?? -1}:${partial?.text.length ?? 0}`
}

/**
 * ¿Está el texto en fundido de salida? Solo si el temporizador de retirada sigue activo Y el fundido se marcó para
 * ESTE contenido: si llega voz o texto nuevo, deja de ser cierto y el texto vuelve a verse, sin quedarse a medias.
 */
export function fadeActive(input: { lingerRun: boolean; fadingKey: string | null; contentKey: string }): boolean {
  return input.lingerRun && input.fadingKey === input.contentKey
}

/** Marca de descarte: la `seq` más alta que el usuario ha visto/cerrado. Las frases con `seq` mayor son «nuevas». */
export function dismissMark(finals: Caption[], partial: Caption | null): number {
  return Math.max(-1, partial ? partial.seq : -1, ...finals.map((c) => c.seq))
}

/** Aplica el descarte: una actualización tardía de una frase cerrada (mismo `seq`) NO la reabre; una frase nueva sí. */
export function applyDismissal(
  finals: Caption[],
  partial: Caption | null,
  dismissedUpTo: number,
): { finals: Caption[]; partial: Caption | null } {
  return {
    finals: finals.filter((c) => c.seq > dismissedUpTo),
    partial: partial && partial.seq > dismissedUpTo ? partial : null,
  }
}

/** La frase en curso fue descartada por el usuario y sigue llegando: no hay que mostrar ni skeleton ni texto. */
export function isSuppressed(rawPartial: Caption | null, visiblePartial: Caption | null): boolean {
  return rawPartial !== null && visiblePartial === null
}

/** ¿Debe correr el temporizador de retirada automática? No mientras hay una frase en curso ni voz pendiente. */
export function lingerShouldRun(input: { hasText: boolean; inProgress: boolean; pending: boolean }): boolean {
  return input.hasText && !input.inProgress && !input.pending
}

export type SkeletonInput = {
  /** El micrófono captura de verdad (no en solicitud de permiso, no con error). */
  capturing: boolean
  noSignal: boolean
  /** Fase de la transcripción: solo `listening`/`transcribing` implican un motor listo que puede entregar texto. */
  sttPhase: 'off' | 'preparing' | 'listening' | 'transcribing' | 'unavailable' | 'error'
  /** Voz real detectada y todavía sin texto (ver `stepPending`). */
  pending: boolean
  hasText: boolean
  suppressed: boolean
}

/** Skeleton = voz detectada, motor listo y aún ningún texto visible. Nunca en silencio, sin motor ni con error. */
export function showSkeleton(i: SkeletonInput): boolean {
  const engineReady = i.sttPhase === 'listening' || i.sttPhase === 'transcribing'
  return i.capturing && !i.noSignal && engineReady && i.pending && !i.hasText && !i.suppressed
}

export type PendingState = {
  pending: boolean
  /** Hay voz ahora mismo, tolerando los valles entre sílabas (`SPEAKING_HOLD_MS`): alimenta los tres puntos de escucha. */
  speaking: boolean
  /** Voz continua acumulada (ms) en la racha actual. */
  activeMs: number
  /** Última marca de tiempo (ms) con voz. */
  lastActiveAt: number
  /** Clave del último evento de texto visto: si cambia, ha llegado texto y el «pendiente» se cumple. */
  lastKey: string
}

export const initialPending = (key = ''): PendingState => ({
  pending: false,
  speaking: false,
  activeMs: 0,
  lastActiveAt: -Infinity,
  lastKey: key,
})

/**
 * Un paso (cada ~100 ms) del indicador «hay voz que Whisper aún no ha convertido en texto»:
 *  - se arma con ≥ `PENDING_ARM_MS` de voz, tolerando huecos de hasta `PENDING_GAP_MS` (un golpe o clic breve no cuenta);
 *  - se cumple (desaparece) en cuanto llega cualquier evento de texto (`key` distinto);
 *  - si el texto no llega, se abandona `PENDING_GRACE_MS` después de que acabe la voz: nunca queda perpetuo.
 */
export function stepPending(prev: PendingState, input: { active: boolean; now: number; dtMs: number; key: string }): PendingState {
  if (input.key !== prev.lastKey) {
    const lastActiveAt = input.active ? input.now : prev.lastActiveAt
    return {
      pending: false,
      speaking: input.now - lastActiveAt <= SPEAKING_HOLD_MS,
      activeMs: input.active ? input.dtMs : 0,
      lastActiveAt,
      lastKey: input.key,
    }
  }
  if (input.active) {
    const activeMs = prev.activeMs + input.dtMs
    return { pending: prev.pending || activeMs >= PENDING_ARM_MS, speaking: true, activeMs, lastActiveAt: input.now, lastKey: prev.lastKey }
  }
  const sinceVoice = input.now - prev.lastActiveAt
  return {
    ...prev,
    speaking: sinceVoice <= SPEAKING_HOLD_MS,
    activeMs: sinceVoice > PENDING_GAP_MS ? 0 : prev.activeMs, // un hueco corto no reinicia la racha
    pending: prev.pending && sinceVoice <= PENDING_GRACE_MS,
  }
}
