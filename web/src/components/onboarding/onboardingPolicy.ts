// Política y persistencia de la bienvenida y el tutorial de primera visita (T-036). Lógica pura (sin React ni DOM): se prueba con
// `node --test tests/web/`. Es independiente del arranque técnico (`bootGate`) y de los coachmarks: no depende de que la API responda.

/** Clave versionada del registro local. Solo guarda el resultado del tutorial; nunca datos personales ni de la hackathon. */
export const ONBOARDING_KEY = 'crowdflow:onboarding:v1'
/** Versión del CONTENIDO del tutorial: subirla vuelve a ofrecerlo una vez a quien ya lo vio con una versión anterior. */
export const TUTORIAL_VERSION = 1

export type OnboardingStatus = 'completed' | 'skipped'
export type OnboardingRecord = { version: number; status: OnboardingStatus; at: number }

export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>

/** Registro leído del almacenamiento. Cualquier valor ausente, corrupto, de otra forma o de versión inválida cuenta como «no visto». */
export function parseOnboarding(raw: string | null): OnboardingRecord | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<OnboardingRecord> | null
    if (v === null || typeof v !== 'object') return null
    if (v.status !== 'completed' && v.status !== 'skipped') return null
    if (typeof v.version !== 'number' || !Number.isInteger(v.version) || v.version < 1) return null
    return { version: v.version, status: v.status, at: typeof v.at === 'number' && Number.isFinite(v.at) ? v.at : 0 }
  } catch {
    return null
  }
}

/** Se ofrece automáticamente si nunca se vio o si se vio una versión anterior del tutorial. */
export function shouldAutoStart(record: OnboardingRecord | null, version = TUTORIAL_VERSION): boolean {
  return record === null || record.version < version
}

/** Respaldo en memoria: con el almacenamiento bloqueado, al menos no se repite dentro de la misma sesión de la página. */
let memory: OnboardingRecord | null = null

export function loadOnboarding(storage?: KeyValueStorage | null): OnboardingRecord | null {
  try {
    const raw = storage?.getItem(ONBOARDING_KEY) ?? null
    if (raw !== null) return parseOnboarding(raw)
  } catch {
    /* bloqueado: se usa la memoria */
  }
  return memory
}

export function saveOnboarding(status: OnboardingStatus, storage?: KeyValueStorage | null, now = Date.now()): OnboardingRecord {
  const record: OnboardingRecord = { version: TUTORIAL_VERSION, status, at: now }
  memory = record
  try {
    storage?.setItem(ONBOARDING_KEY, JSON.stringify(record))
  } catch {
    /* sin persistencia: queda la memoria de la sesión */
  }
  return record
}

/** Solo para pruebas. */
export const resetOnboardingMemory = () => {
  memory = null
}

// ---- Pasos del tutorial (contenido; sin promesas que la aplicación no cumpla)

export type TourStep = { id: 'dashboard' | 'datos' | 'asistente'; title: string; body: string }

export const WELCOME = {
  title: 'Bienvenido a Crowdflow',
  subtitle: 'Explora tus datos, visualiza información y descubre lo que puedes construir.',
  intro: 'Soy Nodi. Te enseño lo básico en tres pasos.',
} as const

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'dashboard',
    title: 'Conoce Crowdflow',
    body: 'El Dashboard resume los indicadores y la información general de los datos disponibles. Si ves «sample» junto al origen, son datos de ejemplo, no resultados reales.',
  },
  {
    id: 'datos',
    title: 'Explora tus datos',
    body: 'En Datos puedes buscar, ordenar y exportar cualquier dataset autorizado. Si contiene coordenadas válidas, «Ver en mapa» dibuja sus puntos.',
  },
  {
    id: 'asistente',
    title: 'Conoce a Nodi',
    body: 'El botón de Nodi, en la parte inferior de la pantalla, abre el asistente: escribe tu pregunta o díctala. El dictado local usa Whisper solo si está instalado y das permiso al micrófono. Las respuestas se calculan en local sobre tus datos; un proveedor de IA solo se usa si está configurado.',
  },
]

// ---- Máquina de pasos: 0 = bienvenida, 1..N = pasos del tutorial

export const LAST_STEP = TOUR_STEPS.length
export const clampStep = (step: number) => Math.min(LAST_STEP, Math.max(0, Math.trunc(Number.isFinite(step) ? step : 0)))
export const nextStep = (step: number) => clampStep(step + 1)
export const prevStep = (step: number) => clampStep(step - 1)
export const isLastStep = (step: number) => step >= LAST_STEP

/**
 * Qué se guarda al cerrar. Solo la PRIMERA visita escribe el registro: reabrir el tutorial a mano nunca lo toca. Cerrar con Escape o con
 * la X en la primera visita cuenta como «omitido» (no se insiste); terminar el último paso, como «completado».
 */
export type CloseReason = 'completed' | 'skipped' | 'dismissed'
export function statusToSave(mode: 'first' | 'manual', reason: CloseReason): OnboardingStatus | null {
  if (mode !== 'first') return null
  return reason === 'completed' ? 'completed' : 'skipped'
}
