import { apiUrl, unreachableMessage } from './apiBase'
import type {
  ClinicalAnomalyCombinations,
  ClinicalAnomalyList,
  ClinicalAnomalyReviewEvent,
  ClinicalAnomalyReviewInput,
  ClinicalAnomalyReviews,
  ClinicalAnomalyRule,
  ClinicalAnomalyRuleInput,
  ClinicalAnomalyRules,
  ClinicalAnomalyStatus,
} from './contracts'

const base = '/api/admin/clinical-anomalies'

export interface ClinicalAnomalyResponses {
  status: ClinicalAnomalyStatus
  alerts: ClinicalAnomalyList
  reviews: ClinicalAnomalyReviews
  rules: ClinicalAnomalyRules
  combinations: ClinicalAnomalyCombinations
}

async function request(path: string, options: RequestInit): Promise<Record<string, unknown>> {
  let response: Response
  try {
    response = await fetch(apiUrl(base + path), { ...options, cache: 'no-store' })
  } catch (error) {
    throw new Error(unreachableMessage(error, 'Comprueba la conexión con la API local.'))
  }
  if (!response.ok) {
    if (response.status === 404) throw new Error('La demo o el elemento seleccionado ya no está disponible.')
    if (response.status === 422) throw new Error('Revisa los campos y vuelve a intentarlo.')
    throw new Error('La API de anomalías no ha podido completar la operación.')
  }
  const data: unknown = await response.json().catch(() => null)
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error('La API de anomalías devolvió una respuesta inválida.')
  }
  return data as Record<string, unknown>
}

function requireSynthetic(data: Record<string, unknown>) {
  if (data.contract_version !== 1 || data.mode !== 'synthetic_demo' || data.synthetic !== true) {
    throw new Error('La respuesta no corresponde a la demo sintética.')
  }
}

export async function loadClinicalAnomalies<K extends keyof ClinicalAnomalyResponses>(
  resource: K, query: string, signal: AbortSignal,
): Promise<ClinicalAnomalyResponses[K]> {
  const path = resource === 'alerts' ? '' : '/' + resource
  const data = await request(path + (query ? '?' + query : ''), { signal })
  if (resource === 'status') {
    const valid = data.enabled === true && data.synthetic === true && data.mode === 'synthetic_demo'
      || data.enabled === false && data.synthetic === false && data.mode === 'disabled'
    if (!valid) throw new Error('No se pudo verificar el modo de la demo.')
  } else {
    requireSynthetic(data)
    const array = resource === 'reviews' ? 'events' : resource
    if (!Array.isArray(data[array])) throw new Error('La API devolvió una lista inválida.')
  }
  return data as unknown as ClinicalAnomalyResponses[K]
}

function post(path: string, body: ClinicalAnomalyReviewInput | ClinicalAnomalyRuleInput) {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((data) => {
    requireSynthetic(data)
    return data
  })
}

export async function saveClinicalAnomalyReview(body: ClinicalAnomalyReviewInput) {
  return await post('/reviews', body) as unknown as ClinicalAnomalyReviewEvent
}

export async function saveClinicalAnomalyRule(body: ClinicalAnomalyRuleInput) {
  return await post('/rules', body) as unknown as ClinicalAnomalyRule
}
