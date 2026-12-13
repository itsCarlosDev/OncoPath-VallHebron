// Entrada escalonada de filas (patrón «staggered reveal» de SmoothUI Animated List, hecho con CSS).
// Valores orientativos del backlog: 8 px de desplazamiento, ~240 ms por fila, 65 ms entre filas.
export const STAGGER_STEP_MS = 65
/** Las filas a partir de este índice aparecen sin animar: una tabla larga no debe tardar en mostrarse entera. */
export const STAGGER_LIMIT = 12

/** Índice de escalón (`--i` en CSS) de la fila, o `undefined` si debe aparecer sin animación. */
export function staggerIndex(index: number, limit = STAGGER_LIMIT): number | undefined {
  return index >= 0 && index < limit ? index : undefined
}

/** Duración total hasta que aparece la última fila animada (para documentar/probar el tope). */
export function staggerTotalMs(rowCount: number, durationMs = 240, step = STAGGER_STEP_MS, limit = STAGGER_LIMIT): number {
  const animated = Math.min(Math.max(rowCount, 0), limit)
  return animated === 0 ? 0 : (animated - 1) * step + durationMs
}
