// Utilidades puras del editor TO-BE (sin DOM): del orden de la lista a una operación de reordenación, textos de intervalos y adaptación
// de una propuesta al diseño por capas ya existente (`clinicalPathway.layoutGraph`). Las reglas de reconexión son del servidor.
import type { ReferenceGraph } from './clinicalPathway.ts'
import { UNIT_LABEL } from './pathwaysApi.ts'
import type { Interval, Operation, Proposal, Unit } from './pathwaysApi.ts'

/** Operación `move_activity` al arrastrar el elemento `from` de la lista `order` a la posición `to` (índices del orden mostrado). */
export function dropToOperation(order: readonly string[], from: number, to: number): Operation | null {
  if (from === to || from < 0 || to < 0 || from >= order.length || to >= order.length) return null
  const id = order[from]
  return from < to ? { op: 'move_activity', id, after: order[to] } : { op: 'move_activity', id, before: order[to] }
}

/** Mover una posición (accesibilidad por teclado: botones «Subir» y «Bajar»). */
export const stepToOperation = (order: readonly string[], index: number, delta: -1 | 1): Operation | null => dropToOperation(order, index, index + delta)

export function intervalText(interval: Interval | null): string {
  if (!interval) return 'Sin intervalo planificado'
  const n = interval.value
  const unit = n === 1 ? UNIT_SINGULAR[interval.unit] : UNIT_LABEL[interval.unit]
  return `${new Intl.NumberFormat('es-ES').format(n)} ${unit}`
}

const UNIT_SINGULAR: Record<Unit, string> = { minutes: 'minuto', hours: 'hora', days: 'día', weeks: 'semana' }
const DAYS: Record<Unit, number> = { minutes: 1 / 1440, hours: 1 / 24, days: 1, weeks: 7 }
export const intervalDays = (interval: Interval | null): number | null => (interval ? interval.value * DAYS[interval.unit] : null)

/** Interpreta el texto de un campo numérico: vacío = sin intervalo; inválido = `undefined` (no se envía). */
export function parseIntervalValue(text: string): number | null | undefined {
  const t = text.trim().replace(',', '.')
  if (t === '') return null
  if (!/^\d+(\.\d+)?$/.test(t)) return undefined
  const n = Number(t)
  return Number.isFinite(n) && n <= 100_000 ? n : undefined
}

/** Propuesta -> forma del grafo de referencia que dibuja `layoutGraph` (solo lectura). */
export function toLayoutGraph(proposal: Proposal): ReferenceGraph {
  return {
    scenarios: [],
    nodes: proposal.activities.map((a) => ({ id: a.id, label: a.label, role: a.kind === 'decision' ? 'decision' : 'activity', activity_type: a.activity_type, phase: null, scenarios: null })),
    edges: proposal.transitions.map((t, i) => ({ id: `e${i}`, source: t.source, target: t.target, label: t.condition })),
  }
}

/** Identificador técnico a partir del nombre (la persona edita nombres, no ids); único respecto a los existentes. */
export function makeId(label: string, taken: ReadonlySet<string>): string {
  const slug = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  const base = `p-${slug || 'prestacion'}`
  let candidate = base
  for (let n = 2; taken.has(candidate); n += 1) candidate = `${base}-${n}`
  return candidate
}
