// Agrupación de PRESENTACIÓN de la línea temporal (sin DOM). No elimina, reordena ni recalcula nada: cada grupo conserva sus
// actividades, fechas e intervalos tal como los entrega `visibleTimeline`.
import type { TimelineItem } from './patientJourney.ts'

export type TimelineGroup = {
  /** `row` de la primera actividad: identifica el grupo. */
  key: number
  items: TimelineItem[]
}

const same = (a: TimelineItem, b: TimelineItem) => a.activity.description === b.activity.description && a.activity.type === b.activity.type

/**
 * Une solo repeticiones CONSECUTIVAS de la misma prestación (misma descripción y tipo) dentro del mismo episodio: agrupar las
 * no consecutivas rompería el orden y los intervalos entre prestaciones.
 */
export function groupRepeats(items: readonly TimelineItem[]): TimelineGroup[] {
  const groups: TimelineGroup[] = []
  for (const item of items) {
    const last = groups.at(-1)
    const previous = last?.items.at(-1)
    // `index` es la posición en la cronología completa: un hueco significa que hay actividades ocultas en medio.
    const adjacent = previous?.activity.index != null && item.activity.index === previous.activity.index + 1
    if (last && adjacent && !item.episodeChanged && same(last.items[0], item)) last.items.push(item)
    else groups.push({ key: item.activity.row, items: [item] })
  }
  return groups
}

/** Intervalos entre las repeticiones de un grupo (sin el que lo precede). `exact` es falso si alguno solo tiene fecha. */
export function internalGaps(group: TimelineGroup): { min: number; max: number; exact: boolean; known: number } | null {
  const inner = group.items.slice(1).filter((i) => i.visibleGap !== null)
  if (inner.length === 0) return null
  const values = inner.map((i) => i.visibleGap as number)
  return { min: Math.min(...values), max: Math.max(...values), exact: inner.every((i) => i.visibleGapExact), known: inner.length }
}

/** Entradas a mostrar: las pedidas o, si hace falta, las páginas necesarias para que se vea la actividad seleccionada. */
export function limitIncluding(groups: readonly TimelineGroup[], row: number | null, limit: number, page: number): number {
  const index = row === null ? -1 : groups.findIndex((g) => g.items.some((i) => i.activity.row === row))
  return index < limit ? limit : Math.ceil((index + 1) / page) * page
}
