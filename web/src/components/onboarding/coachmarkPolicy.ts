// Política de aparición de los coachmarks (bocadillos de descubrimiento). Lógica pura (sin React ni DOM): se prueba con
// `node --test tests/web/`. Determinista y limitada: primera oportunidad adecuada y, como máximo, UN recordatorio posterior.

export type CoachmarkRecord = {
  /** El usuario lo cerró expresamente (X/Escape): no se insiste. */
  dismissed: boolean
  /** El usuario ya usó la función: el consejo no hace falta. */
  used: boolean
  /** Veces que llegó a mostrarse. */
  shownCount: number
  /** Epoch ms de la última vez que se mostró. */
  lastShownAt: number | null
}

export const EMPTY_RECORD: CoachmarkRecord = { dismissed: false, used: false, shownCount: 0, lastShownAt: null }
/** Primera aparición + un recordatorio. */
export const MAX_SHOWS = 2
/** Tiempo mínimo antes del recordatorio (evita repetirlo al recargar o volver al rato). */
export const DEFAULT_REMINDER_AFTER_MS = 6 * 60 * 60 * 1000

export type PolicyInput = {
  record: CoachmarkRecord
  /** Las condiciones de la interfaz lo permiten ahora (orbe visible, reposo, sin editor, sin error, sin drawer…). */
  eligible: boolean
  /** Ya se mostró (o se descartó por las condiciones) en esta sesión de la página: no se repite al navegar ni alternar el sidebar. */
  shownThisSession: boolean
  now: number
  reminderAfterMs?: number
}

export function shouldShow({ record, eligible, shownThisSession, now, reminderAfterMs = DEFAULT_REMINDER_AFTER_MS }: PolicyInput): boolean {
  if (!eligible || shownThisSession) return false
  if (record.dismissed || record.used) return false
  if (record.shownCount >= MAX_SHOWS) return false
  if (record.shownCount === 0) return true
  // Recordatorio: solo tras `reminderAfterMs` desde la última vez (y con fecha válida; sin ella no se insiste).
  return record.lastShownAt !== null && now >= record.lastShownAt && now - record.lastShownAt >= reminderAfterMs
}

export const recordShown = (record: CoachmarkRecord, now: number): CoachmarkRecord => ({ ...record, shownCount: record.shownCount + 1, lastShownAt: now })
export const recordDismissed = (record: CoachmarkRecord): CoachmarkRecord => ({ ...record, dismissed: true })
export const recordUsed = (record: CoachmarkRecord): CoachmarkRecord => ({ ...record, used: true })

// ---- persistencia tolerante (almacenamiento bloqueado, JSON corrupto o versión desconocida = estado inicial)

export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>
const VERSION = 1
export const storageKey = (id: string) => `coachmark:${id}`

export function parseRecord(raw: string | null): CoachmarkRecord {
  if (!raw) return EMPTY_RECORD
  try {
    const v = JSON.parse(raw) as Partial<CoachmarkRecord> & { v?: number }
    if (v === null || typeof v !== 'object' || v.v !== VERSION) return EMPTY_RECORD
    const count = typeof v.shownCount === 'number' && Number.isFinite(v.shownCount) && v.shownCount >= 0 ? Math.floor(v.shownCount) : 0
    return {
      dismissed: v.dismissed === true,
      used: v.used === true,
      shownCount: count,
      lastShownAt: typeof v.lastShownAt === 'number' && Number.isFinite(v.lastShownAt) ? v.lastShownAt : null,
    }
  } catch {
    return EMPTY_RECORD
  }
}

/** Memoria de respaldo por sesión: si el almacenamiento está bloqueado, al menos no se repite dentro de la sesión. */
const memory = new Map<string, CoachmarkRecord>()

export function loadRecord(id: string, storage?: KeyValueStorage | null): CoachmarkRecord {
  try {
    const raw = storage?.getItem(storageKey(id)) ?? null
    if (raw !== null) return parseRecord(raw)
  } catch {
    /* bloqueado: se usa la memoria */
  }
  return memory.get(id) ?? EMPTY_RECORD
}

export function saveRecord(id: string, record: CoachmarkRecord, storage?: KeyValueStorage | null): void {
  memory.set(id, record)
  try {
    storage?.setItem(storageKey(id), JSON.stringify({ v: VERSION, ...record }))
  } catch {
    /* sin persistencia: queda la memoria de la sesión */
  }
}

/** Solo para pruebas. */
export const resetMemory = () => memory.clear()
