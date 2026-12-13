import type { CohortStep, Describe, GroupTest, PathKey } from './cohortApi.ts'

/** Lógica pura del panel Colon vs Recto (sin React): formato estadístico y orden del recorrido medio. Probada con node --test. */

export const GROUP_COLORS: Record<PathKey, string> = { colon: '#2563eb', recte: '#db2777', total: '#0f766e' }
export const GROUP_SHORT: Record<PathKey, string> = { colon: 'Colon', recte: 'Recto', total: 'Colon + Recto' }

const fmt1 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1, minimumFractionDigits: 0 })
const fmt2 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2, minimumFractionDigits: 2 })
const fmt3 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 3, minimumFractionDigits: 3 })

export const num = (v: number | null | undefined, digits: 1 | 2 | 3 = 1): string =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : (digits === 1 ? fmt1 : digits === 2 ? fmt2 : fmt3).format(v)

export const pct = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : `${fmt1.format(v * 100)} %`)

/** Valor central que corresponde al método elegido: media si la prueba fue paramétrica, mediana si no. */
export const centralValue = (d: Describe, central: 'mean' | 'median'): number | null => (central === 'mean' ? d.mean : d.median)

/** «12,5 ± 3» (normal) o «12,5 [3,1–40,2]» (no normal). */
export function formatStat(d: Describe, central: 'mean' | 'median'): string {
  if (d.n === 0) return '—'
  if (central === 'mean') return `${num(d.mean)} ± ${num(d.sd)}`
  return `${num(d.median)} [${num(d.q1)}–${num(d.q3)}]`
}

export function formatP(p: number | null | undefined): string {
  if (p === null || p === undefined) return '—'
  if (p < 0.001) return '< 0,001'
  return p < 0.01 ? num(p, 3) : num(p, 2)
}

export const isSignificant = (p: number | null | undefined, alpha = 0.05): boolean => p !== null && p !== undefined && p < alpha

export const methodLabel = (t: GroupTest): string =>
  t.method === 'welch_t' ? 't de Welch' : t.method === 'mann_whitney_u' ? 'U de Mann-Whitney' : 'Sin prueba'

export const statLabel = (central: 'mean' | 'median'): string => (central === 'mean' ? 'media ± DE' : 'mediana [Q1–Q3]')

/** Magnitud orientativa del efecto (Cohen para d; para la biserial de rangos, los umbrales habituales 0,1/0,3/0,5). */
export function effectSize(t: GroupTest): string {
  const v = t.effect?.value
  if (v === null || v === undefined) return '—'
  const a = Math.abs(v)
  const [small, medium, large] = t.method === 'welch_t' ? [0.2, 0.5, 0.8] : [0.1, 0.3, 0.5]
  return a < small ? 'despreciable' : a < medium ? 'pequeño' : a < large ? 'moderado' : 'grande'
}

export type PathNode = { step: CohortStep; value: number; delta: number | null; reachedPct: number }

/**
 * Recorrido medio de un grupo: pasos que alcanza al menos `minPct` de sus pacientes, ordenados por su tiempo central desde el
 * día 0. `delta` es la diferencia con el paso anterior del mismo recorrido (no un intervalo medido en cada paciente).
 */
export function meanPath(steps: readonly CohortStep[], group: PathKey, minPct: number): PathNode[] {
  const nodes = steps
    .map((step) => ({ step, value: centralValue(step[group].time, step.central), reachedPct: step[group].pct ?? 0 }))
    .filter((n): n is { step: CohortStep; value: number; reachedPct: number } => n.value !== null && n.reachedPct >= minPct)
    .sort((a, b) => a.value - b.value || b.reachedPct - a.reachedPct || a.step.step.localeCompare(b.step.step))
  return nodes.map((n, i) => ({ ...n, delta: i === 0 ? null : n.value - nodes[i - 1].value }))
}

/** Escala del gráfico comparativo: hasta el mayor Q3 (o media + DE) de los pasos visibles, redondeado. */
export function axisMax(steps: readonly CohortStep[]): number {
  let max = 1
  for (const s of steps) {
    for (const g of ['colon', 'recte', 'total'] as const) {
      const d = s[g].time
      const hi = s.central === 'mean' ? (d.mean ?? 0) + (d.sd ?? 0) : (d.q3 ?? 0)
      if (hi > max) max = hi
    }
  }
  const step = max <= 30 ? 5 : max <= 120 ? 20 : max <= 400 ? 50 : 100
  return Math.ceil(max / step) * step
}
