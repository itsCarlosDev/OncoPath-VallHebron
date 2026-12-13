import { apiUrl, unreachableMessage } from './apiBase.ts'
import { ASSISTANT_VERSION } from './contracts.ts'
import type {
  AssistantAction,
  AssistantContext,
  AssistantKpiBlock,
  AssistantLang,
  AssistantResponse,
  AssistantTableBlock,
  GroupStat,
  SttStatusResult,
  TtsStatusResult,
  SummaryResult,
} from './contracts.ts'

export class ApiError extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

function isGroupStat(v: unknown): v is GroupStat {
  return (
    isRecord(v) &&
    typeof v.group === 'string' &&
    typeof v.count === 'number' &&
    typeof v.total === 'number' &&
    typeof v.mean === 'number'
  )
}

// Comprobación mínima en tiempo de ejecución: el cast de TypeScript no valida nada.
export function isSummaryResult(v: unknown): v is SummaryResult {
  return (
    isRecord(v) &&
    typeof v.mode === 'string' &&
    typeof v.source === 'string' &&
    typeof v.row_count === 'number' &&
    Array.isArray(v.groups) &&
    v.groups.every(isGroupStat)
  )
}

async function errorDetail(response: Response): Promise<string> {
  const fallback = `Error ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`
  try {
    const body: unknown = await response.json()
    if (isRecord(body) && typeof body.detail === 'string') return body.detail
  } catch {
    // cuerpo vacío o no JSON (p. ej. el proxy de Vite sin API detrás)
  }
  return fallback
}

export async function fetchSummary(signal?: AbortSignal): Promise<SummaryResult> {
  let response: Response
  try {
    response = await fetch(apiUrl('/api/summary'), { signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ApiError(unreachableMessage(error, 'No se pudo conectar con la API. ¿Está arrancada (puerto 8000)?'))
  }
  if (!response.ok) throw new ApiError(await errorDetail(response))
  const body: unknown = await response.json().catch(() => null)
  if (!isSummaryResult(body)) throw new ApiError('La API devolvió una respuesta inesperada.')
  return body
}

const STT_REASONS = ['ok', 'missing-package', 'missing-model']

export function isSttStatusResult(v: unknown): v is SttStatusResult {
  return (
    isRecord(v) &&
    typeof v.available === 'boolean' &&
    typeof v.reason === 'string' &&
    STT_REASONS.includes(v.reason) &&
    typeof v.engine === 'string' &&
    (v.model === null || typeof v.model === 'string') &&
    typeof v.detail === 'string'
  )
}

/** Estado del motor de transcripción local (opcional). Un fallo de red se trata como «no disponible». */
export async function fetchSttStatus(signal?: AbortSignal): Promise<SttStatusResult> {
  let response: Response
  try {
    response = await fetch(apiUrl('/api/stt/status'), { signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ApiError(unreachableMessage(error, 'No se pudo conectar con la API. ¿Está arrancada (puerto 8000)?'))
  }
  if (!response.ok) throw new ApiError(await errorDetail(response))
  const body: unknown = await response.json().catch(() => null)
  if (!isSttStatusResult(body)) throw new ApiError('La API devolvió una respuesta inesperada.')
  return body
}

const TTS_REASONS = ['ok', 'missing-package', 'missing-voice']

export function isTtsStatusResult(v: unknown): v is TtsStatusResult {
  return (
    isRecord(v) &&
    typeof v.available === 'boolean' &&
    typeof v.reason === 'string' &&
    TTS_REASONS.includes(v.reason) &&
    typeof v.engine === 'string' &&
    typeof v.detail === 'string' &&
    Array.isArray(v.voices) &&
    v.voices.length <= 32 &&
    v.voices.every(
      (x) =>
        isRecord(x) &&
        typeof x.id === 'string' &&
        typeof x.name === 'string' &&
        (x.lang === 'es' || x.lang === 'ca') &&
        typeof x.installed === 'boolean' &&
        typeof x.license === 'string' &&
        typeof x.attribution === 'string',
    )
  )
}

/** Estado de la voz neuronal local (opcional). Un fallo de red lanza `ApiError`: el llamante lo trata como «no disponible». */
export async function fetchTtsStatus(signal?: AbortSignal): Promise<TtsStatusResult> {
  let response: Response
  try {
    response = await fetch(apiUrl('/api/tts/status'), { signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ApiError(unreachableMessage(error, 'No se pudo conectar con la API. ¿Está arrancada (puerto 8000)?'))
  }
  if (!response.ok) throw new ApiError(await errorDetail(response))
  const body: unknown = await response.json().catch(() => null)
  if (!isTtsStatusResult(body)) throw new ApiError('La API devolvió una respuesta inesperada.')
  return body
}

// --- Asistente (docs/AI_ASSISTANT_PLAN.md) -------------------------------------------------------

// Límites de lo que la interfaz acepta pintar. Holgados frente al servidor (tabla ≤ 50 filas, pregunta ≤ 2000, voz ≤ 500
// caracteres) pero finitos: una respuesta con millones de filas o textos gigantes se rechaza en lugar de congelar la página.
export const RESPONSE_LIMITS = { text: 5000, cell: 500, blocks: 20, columns: 12, rows: 100, actions: 5 } as const

const isString = (v: unknown, max: number = RESPONSE_LIMITS.text): v is string => typeof v === 'string' && v.length <= max
const isNullableString = (v: unknown): v is string | null => v === null || isString(v)
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const ASSISTANT_STATUSES = ['ok', 'empty', 'no_match', 'error']
const ASSISTANT_LANGS = ['es', 'ca', 'en']

function isKpiBlock(v: unknown): v is AssistantKpiBlock {
  return isRecord(v) && v.type === 'kpi' && isString(v.label, RESPONSE_LIMITS.cell) && isString(v.value, RESPONSE_LIMITS.cell) && (v.hint === null || isString(v.hint, RESPONSE_LIMITS.cell))
}

function isTableBlock(v: unknown): v is AssistantTableBlock {
  return (
    isRecord(v) &&
    v.type === 'table' &&
    isString(v.caption, RESPONSE_LIMITS.cell) &&
    typeof v.truncated === 'boolean' &&
    Array.isArray(v.columns) &&
    v.columns.length <= RESPONSE_LIMITS.columns &&
    v.columns.every((c) => isRecord(c) && isString(c.key, RESPONSE_LIMITS.cell) && isString(c.header, RESPONSE_LIMITS.cell)) &&
    Array.isArray(v.rows) &&
    v.rows.length <= RESPONSE_LIMITS.rows &&
    v.rows.every((row) => isRecord(row) && Object.keys(row).length <= RESPONSE_LIMITS.columns && Object.values(row).every((cell) => isString(cell, RESPONSE_LIMITS.cell)))
  )
}

function isAction(v: unknown): v is AssistantAction {
  return isRecord(v) && v.type === 'navigate' && isString(v.route_id, 64) &&
    isString(v.label, RESPONSE_LIMITS.cell) &&
    (v.route_id === 'patients'
      ? typeof v.nhc === 'string' && /^[0-9A-F]{1,128}$/i.test(v.nhc)
      : v.nhc == null)
}

/** Comprobación en ejecución de `AssistantResponse`: una forma inesperada se rechaza, no se pinta a medias. */
export function isAssistantResponse(v: unknown): v is AssistantResponse {
  if (!isRecord(v)) return false
  const tool = v.tool
  const error = v.error
  return (
    v.version === ASSISTANT_VERSION &&
    isFiniteNumber(v.elapsed_ms) &&
    isString(v.status) &&
    ASSISTANT_STATUSES.includes(v.status) &&
    isString(v.lang) &&
    ASSISTANT_LANGS.includes(v.lang) &&
    isString(v.question, 2000) &&
    isString(v.answer) &&
    (v.routed_by === 'rules' || v.routed_by === 'llm') &&
    isNullableString(v.provider) &&
    (tool === null || (isRecord(tool) && isString(tool.name, 64) && isRecord(tool.params))) &&
    Array.isArray(v.blocks) &&
    v.blocks.length <= RESPONSE_LIMITS.blocks &&
    v.blocks.every((b) => isKpiBlock(b) || isTableBlock(b)) &&
    Array.isArray(v.actions) &&
    v.actions.length <= RESPONSE_LIMITS.actions &&
    v.actions.every(isAction) &&
    isString(v.tts_text, 2000) &&
    isString(v.mode, 64) &&
    isString(v.source, 260) &&
    isNullableString(v.notice) &&
    (v.remote_available === undefined || typeof v.remote_available === 'boolean') && // ausente = backend anterior
    (error === null ||
      (isRecord(error) && (error.code === 'tool_failed' || error.code === 'config') && isString(error.message) && typeof error.retryable === 'boolean'))
  )
}

/**
 * Tiempo máximo que la INTERFAZ espera una respuesta del asistente. Justificación: el proveedor remoto (opcional) está acotado
 * en el servidor por `AI_TIMEOUT_S` (máx. 30 s en TOTAL por petición, ver `hackcore/ai/gemini.py`) y el cálculo local tarda
 * milisegundos; 45 s = ese máximo + 15 s de margen para consultas locales pesadas y la red. Pasado ese tiempo la petición se
 * aborta y se muestra un error con «Reintentar». Aborta la ESPERA del navegador: el servidor puede seguir trabajando hasta su
 * propio límite (no hay forma de cancelar al proveedor remoto desde aquí).
 */
export const ASSISTANT_CLIENT_TIMEOUT_MS = 45_000

/**
 * Envía una pregunta al asistente. Los errores de red/HTTP/forma/tiempo son `ApiError`; la cancelación del usuario relanza el
 * AbortError original (quien llama la distingue de un fallo).
 */
export async function postAssistantQuery(
  question: string,
  lang: AssistantLang | undefined,
  signal?: AbortSignal,
  timeoutMs: number = ASSISTANT_CLIENT_TIMEOUT_MS,
  /** Autorización explícita para ESTA pregunta (consulta remota opcional). Por defecto NO: solo sale del equipo si es true. */
  allowRemote: boolean = false,
  context?: AssistantContext,
): Promise<AssistantResponse> {
  const inner = new AbortController()
  let timedOut = false
  const forward = () => inner.abort()
  if (signal?.aborted) inner.abort()
  else signal?.addEventListener('abort', forward, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    inner.abort()
  }, timeoutMs)
  const timeoutError = () => new ApiError(`La consulta tardó más de ${Math.round(timeoutMs / 1000)} s sin respuesta. Puedes reintentarla.`)
  try {
    let response: Response
    try {
      response = await fetch(apiUrl('/api/assistant/query'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question,
          ...(lang ? { lang } : {}),
          ...(allowRemote ? { allow_remote: true } : {}),
          ...(context && !allowRemote ? { context } : {}),
        }),
        signal: inner.signal,
      })
    } catch (error) {
      if (signal?.aborted) throw error // cancelación del usuario
      if (timedOut) throw timeoutError()
      throw new ApiError(unreachableMessage(error, 'No se pudo conectar con la API. ¿Está arrancada (puerto 8000)?'))
    }
    if (response.status === 422) throw new ApiError('La pregunta no es válida: debe tener entre 1 y 2000 caracteres.')
    if (!response.ok) throw new ApiError(await errorDetail(response))
    const body: unknown = await response.json().catch(() => null)
    if (signal?.aborted) throw new DOMException('Cancelada', 'AbortError')
    if (timedOut) throw timeoutError()
    if (!isAssistantResponse(body)) throw new ApiError('La API devolvió una respuesta inesperada.')
    return { ...body, remote_available: body.remote_available === true }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', forward)
  }
}
