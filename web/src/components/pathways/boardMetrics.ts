import type { OncoPathExplore } from '@/lib/oncopathApi'

/** Lógica pura del tablero de vías (sin React ni DOM): umbral de columna, intervalo a mostrar y anchura de barra.
 * Recuentos, porcentajes y medianas vienen siempre de la API; aquí no se agrega ni se estima nada. */

export type NextStep = OncoPathExplore['next_steps'][number]
export type MeasuredGap = NextStep['times_by_variant'][number]
export type Split = { visible: NextStep[]; hidden: number; hiddenPatients: number }

/**
 * Tarjetas de una columna. Se dejan fuera las continuaciones con menos de `minPatients` pacientes, salvo la ya
 * elegida, y se devuelve cuántas y cuántos pacientes quedan fuera para poder decirlo en pantalla.
 */
export function splitByThreshold(steps: readonly NextStep[], minPatients: number, selected: string | null): Split {
  const visible: NextStep[] = []
  let hidden = 0
  let hiddenPatients = 0
  for (const step of steps) {
    if (step.patients >= minPatients || step.label === selected) visible.push(step)
    else {
      hidden += 1
      hiddenPatients += step.patients
    }
  }
  return { visible, hidden, hiddenPatients }
}

/** Intervalo observado con más pacientes medidos entre las vías que continúan por este paso. No promedia medianas. */
export function bestMeasuredGap(step: NextStep): MeasuredGap | null {
  let best: MeasuredGap | null = null
  for (const entry of step.times_by_variant) {
    if (entry.days.median === null) continue
    if (!best || entry.days.n > best.days.n || (entry.days.n === best.days.n && entry.variant_rank < best.variant_rank)) best = entry
  }
  return best
}

/** Anchura (0–100) de la barra de proporción de una tarjeta. */
export const barWidth = (pct: number | null): number => (pct === null ? 0 : Math.max(0, Math.min(100, pct * 100)))
