import type { Activity, PatientJourney } from '../patientsApi.ts'
import { CATEGORY_LABEL, norm, placeActivity } from './stageMapping.ts'
import type { StageCategory } from './stageMapping.ts'

/**
 * Recorrido del paciente -> etapas visuales del mapa (lógica pura). Una etapa agrupa prestaciones CONSECUTIVAS del mismo día
 * en el mismo edificio (o, si no tienen ubicación, de la misma categoría). Solo lleva lo necesario para entender el recorrido:
 * edificio, categoría, día y cuántas prestaciones; nunca descripción, diagnóstico, profesional ni códigos.
 */

export type Stage = {
  /** Posición 1..n en el orden cronológico que da el fichero. */
  order: number
  building: string | null
  categories: StageCategory[]
  label: string
  /** Asignación de edificio marcada como dudosa (p. ej. 2A). */
  tentative: boolean
  /** Motivo de «ubicación no determinada» (si `building === null`). */
  reason: string | null
  /** Día (AAAA-MM-DD) de la primera prestación de la etapa. */
  day: string
  /** Hora local HH:MM si consta en todas las prestaciones de la etapa. */
  time: string | null
  count: number
  /** El orden respecto a la etapa anterior no se puede establecer (misma hora exacta, o mismo día sin hora). */
  orderUncertain: boolean
}

export type JourneyStages = {
  stages: Stage[]
  /** Prestaciones sin fecha: no entran en la cronología ni en el mapa. */
  undated: number
  /** Prestaciones anuladas/canceladas: no se dibujan. */
  cancelled: number
  /** El servidor recortó la lista. */
  truncated: boolean
}

const CANCELLED = /anul|cancel/

type Timed = { a: Activity; t: number; day: string; time: string | null }

function timed(a: Activity): Timed | null {
  if (!a.performed_at || a.since_start_seconds === null) return null
  const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(a.performed_at)
  if (!m) return null
  return { a, t: a.since_start_seconds, day: m[1], time: a.time_known === false ? null : (m[2] ?? null) }
}

/** ¿Se puede ordenar `b` después de `a`? No, si comparten instante exacto o el mismo día sin hora en alguna de las dos. */
export function orderUncertain(a: Timed, b: Timed): boolean {
  if (a.t === b.t) return true
  return a.day === b.day && (a.time === null || b.time === null)
}

export function journeyToStages(journey: Pick<PatientJourney, 'activities' | 'undated' | 'truncated'>): JourneyStages {
  let cancelled = 0
  let undated = journey.undated.length
  const items: Timed[] = []
  for (const a of journey.activities) {
    if (CANCELLED.test(norm(a.status))) {
      cancelled++
      continue
    }
    const t = timed(a)
    if (t) items.push(t)
    else undated++
  }
  // Orden estable: instante y, a igualdad, el índice del fichero (no se inventa un orden; la igualdad se marca abajo).
  items.sort((x, y) => x.t - y.t || (x.a.index ?? x.a.row) - (y.a.index ?? y.a.row))

  const stages: Stage[] = []
  let last: { key: string; day: string; tail: Timed } | null = null
  for (const item of items) {
    const p = placeActivity(item.a)
    const key = p.building ?? `none:${p.category}`
    const current = stages[stages.length - 1]
    if (last && current && last.key === key && last.day === item.day) {
      current.count++
      if (!current.categories.includes(p.category)) current.categories.push(p.category)
      current.label = current.categories.map((c) => CATEGORY_LABEL[c]).join(' · ')
      if (item.time === null) current.time = null
      current.tentative ||= Boolean(p.tentative)
      last.tail = item
      continue
    }
    stages.push({
      order: stages.length + 1,
      building: p.building,
      categories: [p.category],
      label: CATEGORY_LABEL[p.category],
      tentative: Boolean(p.tentative),
      reason: p.building === null ? (p.reason ?? 'Ubicación no determinada.') : null,
      day: item.day,
      time: item.time,
      count: 1,
      orderUncertain: last !== null && orderUncertain(last.tail, item),
    })
    last = { key, day: item.day, tail: item }
  }
  return { stages, undated, cancelled, truncated: journey.truncated }
}
