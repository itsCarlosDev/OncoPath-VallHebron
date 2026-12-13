// Formato de la ficha del paciente (sin React ni DOM): fechas, intervalos, identificadores y familia de prestación.
// Solo da formato a lo que publica `patient_journey`: no suma, no promedia y no deriva intervalos nuevos.

/** Fecha y hora separadas para poder alinear la fecha y atenuar la hora. `time` es `null` si el fichero no trae hora. */
export type Stamp = { date: string; time: string | null; iso: string }

const DATE_OPTS: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric' }
const TIME_OPTS: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }

/**
 * Marca temporal publicada (`performed_at`) en formato español. `timeKnown === false` significa que el fichero
 * solo tiene el día: entonces no se muestra hora en lugar de inventar «00:00».
 */
export function formatStamp(iso: string | null | undefined, timeKnown?: boolean): Stamp | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return {
    date: date.toLocaleDateString('es-ES', DATE_OPTS),
    time: timeKnown === false ? null : date.toLocaleTimeString('es-ES', TIME_OPTS),
    iso,
  }
}

/** Rango del recorrido: «02/01/2024 – 19/01/2024». Devuelve `null` si falta cualquiera de los dos extremos. */
export function formatRange(from: string | null | undefined, to: string | null | undefined): string | null {
  const a = formatStamp(from, false)
  const b = formatStamp(to, false)
  return a && b ? (a.date === b.date ? a.date : `${a.date} – ${b.date}`) : null
}

/**
 * Intervalo publicado en segundos, con dos unidades como máximo: «6 d 23 h», «2 h 30 min», «45 min».
 * `0` se nombra en palabras porque un «0 min» se confunde con un dato que falta. `null` se propaga como `null`.
 */
export function formatGap(seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return null
  const total = Math.max(0, Math.round(seconds))
  if (total === 0) return 'mismo instante'
  const days = Math.floor(total / 86_400)
  const hours = Math.floor((total % 86_400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`
  if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`
  return `${minutes} min`
}

/** Días publicados (`duration_days`), sin decimales cuando son enteros: «17 días», «1 día», «0,5 días». */
export function formatDays(days: number | null | undefined): string | null {
  if (days === null || days === undefined || !Number.isFinite(days)) return null
  const text = Number.isInteger(days) ? String(days) : days.toLocaleString('es-ES', { maximumFractionDigits: 1 })
  return `${text} ${days === 1 ? 'día' : 'días'}`
}

/** Identificador largo (hash) acortado para leerlo de un vistazo; el valor completo se ofrece aparte. */
export const shortId = (value: string, visible = 12): string => (value.length > visible ? `${value.slice(0, visible)}…` : value)

/** Familia de la prestación, para icono y color. Desconocida u ausente: `other`, sin color propio. */
export type TypeTone = 'admin' | 'lab' | 'imaging' | 'test' | 'nursing' | 'other'

export function typeTone(type: string | null | undefined): TypeTone {
  const value = (type ?? '').trim().toUpperCase()
  if (value.startsWith('ADMINIST')) return 'admin'
  if (value.startsWith('LABORATOR')) return 'lab'
  if (value.startsWith('RADIOLOG')) return 'imaging'
  if (value.startsWith('PROVES')) return 'test'
  if (value.startsWith('INFERMERI')) return 'nursing'
  return 'other'
}
