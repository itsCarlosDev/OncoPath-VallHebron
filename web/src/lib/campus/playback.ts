/**
 * Línea de tiempo de «Play» (pura). Paso 0: aparece la primera etapa. Paso k (k ≥ 1): se dibuja el tramo hacia la etapa k y
 * se mantiene un momento. Con `prefers-reduced-motion` no hay dibujo progresivo: cada tramo aparece entero de golpe, en el
 * mismo orden y con la misma pausa, para conservar la cronología sin movimiento.
 */

export type Timing = { firstMs: number; drawMs: number; dwellMs: number }

export const TIMING: Timing = { firstMs: 700, drawMs: 1200, dwellMs: 500 }
export const REDUCED_TIMING: Timing = { firstMs: 900, drawMs: 0, dwellMs: 900 }

export type Frame = {
  /** Índice de la etapa activa (0..n-1). */
  active: number
  /** Fracción dibujada (0..1) del tramo que llega a la etapa activa. */
  progress: number
  done: boolean
}

export const totalMs = (n: number, t: Timing): number => (n <= 0 ? 0 : t.firstMs + (n - 1) * (t.drawMs + t.dwellMs))

export function frameAt(elapsed: number, n: number, t: Timing): Frame {
  if (n <= 0) return { active: 0, progress: 1, done: true }
  if (elapsed >= totalMs(n, t)) return { active: n - 1, progress: 1, done: true }
  if (elapsed < t.firstMs) return { active: 0, progress: 1, done: false }
  const step = t.drawMs + t.dwellMs
  const k = Math.min(n - 1, 1 + Math.floor((elapsed - t.firstMs) / step))
  const local = elapsed - t.firstMs - (k - 1) * step
  const progress = t.drawMs <= 0 ? 1 : Math.min(1, local / t.drawMs)
  return { active: k, progress, done: false }
}

/** Duración máxima de una reproducción: con cientos de etapas cada paso se acorta (manteniendo el orden). */
export const MAX_TOTAL_MS = 60_000

export function timingFor(n: number, reduced: boolean): Timing {
  const base = reduced ? REDUCED_TIMING : TIMING
  const total = totalMs(n, base)
  if (total <= MAX_TOTAL_MS) return base
  const k = (MAX_TOTAL_MS - base.firstMs) / (total - base.firstMs)
  return { firstMs: base.firstMs, drawMs: base.drawMs * k, dwellMs: base.dwellMs * k }
}
