import { apiUrl, unreachableMessage } from './apiBase.ts'
import { isPatientComparison } from './clinicalPathway.ts'
import type { PatientComparison } from './clinicalPathway.ts'

const NHC_RE = /^[0-9A-F]{1,128}$/

export class ComparisonApiError extends Error {
  readonly status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

async function detail(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json()
    if (typeof body === 'object' && body !== null && typeof (body as { detail?: unknown }).detail === 'string') return (body as { detail: string }).detail
  } catch {
    // cuerpo vacío o no JSON
  }
  return `Error ${response.status}`
}

/** Comparación con la vía de referencia. El escenario solo lo aporta la persona: nunca se infiere. */
export async function fetchPatientComparison(nhc: string, scenario: number | null, signal?: AbortSignal): Promise<PatientComparison> {
  const key = nhc.trim().toUpperCase()
  if (!NHC_RE.test(key)) throw new ComparisonApiError('Código de paciente no válido.', 422)
  const query = scenario === null ? '' : `?scenario=${scenario}`
  let response: Response
  try {
    response = await fetch(apiUrl(`/api/patients/${key}/comparison${query}`), { signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ComparisonApiError(unreachableMessage(error, 'No se pudo conectar con la API.'))
  }
  if (!response.ok) throw new ComparisonApiError(await detail(response), response.status)
  const body: unknown = await response.json().catch(() => null)
  if (!isPatientComparison(body)) throw new ComparisonApiError('La API devolvió una respuesta inesperada.')
  return body
}
