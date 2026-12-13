// Utilidades puras de presentación de OncoPath (sin DOM ni cálculos clínicos): marcas de prestación, paginación y límites de
// transferencia. Recuentos, porcentajes y cobertura vienen siempre de la API.

/** Prestación señalada por un hallazgo o un cuello de botella; `previous` exige además ese paso inmediatamente anterior. */
export type StepMark = { label: string; previous?: string | null }

export const matchesStep = (steps: readonly string[], index: number, mark: StepMark): boolean =>
  steps[index] === mark.label && (mark.previous == null || mark.previous === steps[index - 1])

export const containsMark = (steps: readonly string[], mark: StepMark): boolean => steps.some((_, index) => matchesStep(steps, index, mark))

export function paginate<T>(items: readonly T[], page: number, size: number): { items: T[]; page: number; pages: number; start: number } {
  const pages = Math.max(1, Math.ceil(items.length / size))
  const current = Math.min(Math.max(0, page), pages - 1)
  const start = current * size
  return { items: items.slice(start, start + size), page: current, pages, start }
}

/** Límites del borrador observado en la API (`apps/pathways_api.py`, `_Observed`, y nombre de prestación ≤ 80). */
export const TRANSFER_MAX_STEPS = 200
export const TRANSFER_MAX_LABEL = 80

/** Motivo por el que una secuencia no se puede transferir íntegra al editor, o null. Nunca se recorta ni se renombra. */
export function transferBlocker(steps: readonly string[], truncated: boolean): string | null {
  if (truncated) return 'La API ha truncado la secuencia; para conservarla íntegra no se transfiere.'
  if (steps.length === 0) return 'La secuencia no tiene prestaciones.'
  if (steps.length > TRANSFER_MAX_STEPS) return `El editor admite hasta ${TRANSFER_MAX_STEPS} prestaciones por vía observada.`
  if (steps.some((step) => step.length > TRANSFER_MAX_LABEL)) return `Hay nombres de más de ${TRANSFER_MAX_LABEL} caracteres, que el editor no admite sin alterarlos.`
  return null
}

/** `true` si `prefix` es el inicio de `path` (para desplegar en el árbol los antecesores de la selección). */
export const isPrefixOf = (prefix: readonly string[], path: readonly string[]): boolean =>
  prefix.length <= path.length && prefix.every((step, index) => path[index] === step)
