import type { Activity, PatientQuery } from './patientsApi.ts'

/**
 * Lógica pura del explorador de pacientes y del recorrido (sin React ni DOM): estado en la URL, formato de intervalos y colores
 * por tipo de prestación. Se prueba con `node --test tests/web/`.
 */

export const PATIENT_PAGE_SIZES = [25, 50, 100] as const
export const DEFAULT_PATIENT_PAGE_SIZE = 25
export const PATIENT_SORTS = ['nhc', 'n_activities', 'n_episodes', 'n_types', 'first_at', 'last_at', 'duration_days', 'main_diagnosis'] as const
export type PatientSort = (typeof PATIENT_SORTS)[number]

/** Estado del explorador. Vive en la URL: volver del recorrido (o recargar) conserva búsqueda, filtros, orden y página. */
export type ExplorerState = {
  search: string
  type: string
  service: string
  diagnosis: string
  from: string
  to: string
  min: number | null
  sort: PatientSort | null
  dir: 'asc' | 'desc'
  page: number
  size: number
  /** Paciente abierto (vista de recorrido). */
  nhc: string | null
}

export const INITIAL_EXPLORER: ExplorerState = {
  search: '',
  type: '',
  service: '',
  diagnosis: '',
  from: '',
  to: '',
  min: null,
  sort: null,
  dir: 'asc',
  page: 0,
  size: DEFAULT_PATIENT_PAGE_SIZE,
  nhc: null,
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const NHC_RE = /^[0-9A-Fa-f]{1,128}$/

const int = (raw: string | null, min: number, max: number): number | null => {
  if (raw === null || !/^\d{1,9}$/.test(raw)) return null
  const n = Number(raw)
  return n >= min && n <= max ? n : null
}

/** Lee el estado desde `location.search`. Lo que no es válido se ignora (vuelve al valor por defecto). */
export function parseExplorerState(search: string): ExplorerState {
  const p = new URLSearchParams(search)
  const text = (key: string, max = 200) => (p.get(key) ?? '').slice(0, max)
  const sort = p.get('sort')
  const size = int(p.get('size'), 1, 200)
  const nhc = p.get('nhc')
  const from = text('from', 10)
  const to = text('to', 10)
  return {
    search: text('q', 140),
    type: text('type'),
    service: text('service'),
    diagnosis: text('dx', 12),
    from: DATE_RE.test(from) ? from : '',
    to: DATE_RE.test(to) ? to : '',
    min: int(p.get('min'), 1, 100_000),
    sort: (PATIENT_SORTS as readonly string[]).includes(sort ?? '') ? (sort as PatientSort) : null,
    dir: p.get('dir') === 'desc' ? 'desc' : 'asc',
    page: int(p.get('page'), 0, 1_000_000) ?? 0,
    size: size && (PATIENT_PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_PATIENT_PAGE_SIZE,
    nhc: nhc && NHC_RE.test(nhc) ? nhc.toUpperCase() : null,
  }
}

/** Serializa solo lo que difiere del estado inicial: URLs cortas y estables. */
export function explorerSearch(state: ExplorerState): string {
  const p = new URLSearchParams()
  if (state.search.trim()) p.set('q', state.search.trim())
  if (state.type) p.set('type', state.type)
  if (state.service) p.set('service', state.service)
  if (state.diagnosis) p.set('dx', state.diagnosis)
  if (state.from) p.set('from', state.from)
  if (state.to) p.set('to', state.to)
  if (state.min) p.set('min', String(state.min))
  if (state.sort) {
    p.set('sort', state.sort)
    p.set('dir', state.dir)
  }
  if (state.page > 0) p.set('page', String(state.page))
  if (state.size !== DEFAULT_PATIENT_PAGE_SIZE) p.set('size', String(state.size))
  if (state.nhc) p.set('nhc', state.nhc)
  const text = p.toString()
  return text ? `?${text}` : ''
}

export function toPatientQuery(state: ExplorerState): PatientQuery {
  return {
    search: state.search.trim() ? state.search.replace(/\s+/g, '') : undefined,
    activity_type: state.type || undefined,
    service: state.service || undefined,
    diagnosis: state.diagnosis || undefined,
    date_from: state.from || undefined,
    date_to: state.to || undefined,
    min_activities: state.min ?? undefined,
    sort: state.sort ?? undefined,
    sort_dir: state.sort ? state.dir : undefined,
    offset: state.page * state.size,
    limit: state.size,
  }
}

/** Ciclo del encabezado: sin orden → ascendente → descendente → sin orden. */
export function nextPatientSort(state: ExplorerState, column: PatientSort): Pick<ExplorerState, 'sort' | 'dir'> {
  if (state.sort !== column) return { sort: column, dir: 'asc' }
  return state.dir === 'asc' ? { sort: column, dir: 'desc' } : { sort: null, dir: 'asc' }
}

export const activeFilterCount = (s: ExplorerState): number =>
  [s.search.trim(), s.type, s.service, s.diagnosis, s.from, s.to, s.min ? 'x' : ''].filter(Boolean).length

// ------------------------------------------------------------------ formato

const MIN = 60
const HOUR = 3600
const DAY = 86_400

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Intervalo entre dos actividades consecutivas: «+6 días», «+3 h», «+20 min» o «mismo momento». */
export function formatGap(seconds: number | null, exact = true): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—'
  // Sin hora en alguna de las dos prestaciones el intervalo solo vale a nivel de día: no se fabrican horas ni minutos.
  if (!exact) {
    const d = Math.round(Math.abs(seconds) / DAY)
    return d === 0 ? 'mismo día (solo fecha)' : `≈ ${seconds < 0 ? '−' : '+'}${plural(d, 'día', 'días')} (solo fecha)`
  }
  const s = Math.abs(seconds)
  const sign = seconds < 0 ? '−' : '+'
  if (s < 30) return 'mismo momento'
  if (s < HOUR) return `${sign}${Math.max(1, Math.round(s / MIN))} min`
  if (s < DAY) return `${sign}${Math.round(s / HOUR)} h`
  const days = Math.round(s / DAY)
  return `${sign}${plural(days, 'día', 'días')}`
}

/** Duración larga (recorrido completo o espera): días y, a partir de 60, meses aproximados. */
export function formatDays(days: number | null): string {
  if (days === null || !Number.isFinite(days)) return '—'
  if (days < 1) return days === 0 ? '0 días' : '< 1 día'
  const d = Math.round(days)
  if (d < 60) return plural(d, 'día', 'días')
  const months = Math.round((d / 30.44) * 10) / 10
  return `${plural(d, 'día', 'días')} (≈ ${months.toLocaleString('es-ES')} meses)`
}

export const formatSecondsAsDays = (seconds: number | null): string => (seconds === null ? '—' : formatDays(seconds / DAY))

/** Nivel visual de un intervalo: sirve para resaltar esperas largas sin juzgarlas clínicamente. */
export function gapLevel(seconds: number | null): 'none' | 'short' | 'medium' | 'long' {
  if (seconds === null || seconds < 30) return 'none'
  if (seconds < 7 * DAY) return 'short'
  if (seconds < 30 * DAY) return 'medium'
  return 'long'
}

const dateFmt = new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' })

/** El backend envía `YYYY-MM-DDTHH:MM:SS` sin zona (hora local del hospital): se muestra tal cual, sin convertir zonas. */
export function parseLocal(iso: string | null): Date | null {
  if (!iso) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(iso)
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0))
}

export const formatDate = (iso: string | null): string => {
  const d = parseLocal(iso)
  return d ? dateFmt.format(d) : '—'
}

/** Fecha y hora; con `timeKnown === false` solo la fecha y «hora no disponible» (nunca se inventa 00:00). */
export const formatDateTime = (iso: string | null, timeKnown = true): string => {
  const d = parseLocal(iso)
  if (!d) return '—'
  return timeKnown ? `${dateFmt.format(d)} · ${timeFmt.format(d)}` : `${dateFmt.format(d)} · hora no disponible`
}

/** Código seudonimizado abreviado para tablas; el completo se muestra en el detalle y se puede copiar. */
export const shortCode = (code: string | null, size = 10): string => (!code ? '—' : code.length <= size + 1 ? code : `${code.slice(0, size)}…`)

// ------------------------------------------------------------------ colores por tipo

/** Paleta legible en tema claro y oscuro. El color identifica el tipo (`TIPUS_PRESTACIO`); no tiene significado clínico. */
export const TYPE_PALETTE = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#14b8a6', '#a855f7', '#64748b'] as const

/** Color estable por tipo: mismo tipo, mismo color en todas las pantallas. Si se pasa el orden de la cohorte, se usa ese. */
export function typeColor(type: string | null, order?: readonly string[]): string {
  if (!type) return '#94a3b8'
  const i = order?.indexOf(type) ?? -1
  if (i >= 0) return TYPE_PALETTE[i % TYPE_PALETTE.length]
  let h = 0
  for (const ch of type) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return TYPE_PALETTE[h % TYPE_PALETTE.length]
}

// ------------------------------------------------------------------ línea temporal visible

export type TimelineItem = { activity: Activity; visibleGap: number | null; visibleGapExact: boolean; episodeChanged: boolean }

/**
 * Actividades a dibujar. Si se ocultan tipos, el intervalo mostrado es entre actividades VISIBLES consecutivas (se avisa en la
 * interfaz); el intervalo real desde la actividad anterior del fichero sigue en el detalle.
 */
export function visibleTimeline(activities: readonly Activity[], hiddenTypes: ReadonlySet<string>): TimelineItem[] {
  const out: TimelineItem[] = []
  let prevTime: number | null = null
  let prevKnown = true
  let prevEpisode: string | null | undefined
  for (const activity of activities) {
    if (activity.type !== null && hiddenTypes.has(activity.type)) continue
    const t = activity.since_start_seconds
    out.push({
      activity,
      visibleGap: t === null || prevTime === null ? null : t - prevTime,
      visibleGapExact: activity.time_known !== false && prevKnown,
      episodeChanged: prevEpisode !== undefined && activity.episode !== prevEpisode,
    })
    if (t !== null) {
      prevTime = t
      prevKnown = activity.time_known !== false
    }
    prevEpisode = activity.episode
  }
  return out
}
