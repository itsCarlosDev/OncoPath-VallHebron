import { apiUrl } from './apiBase.ts'
import type { PatientJourney } from './patientsApi.ts'

/**
 * El endpoint médico devuelve el recorrido completo de `patient_journey`, igual que `/api/patients/{nhc}/journey`.
 * Se tipa parcial a propósito: esta respuesta no se valida campo a campo, así que la ficha dibuja solo lo que llega.
 */
export type AssignedJourney = Partial<PatientJourney>

export type DoctorPatient = {
  nhc: string
  n_activities: number
  n_episodes: number
  last_at: string | null
  main_diagnosis: string | null
  journey?: { activities?: Array<{ performed_at?: string | null; description?: string | null }> }
}
export type DoctorPatientsResult = { synthetic: true; authorization: string; patients: DoctorPatient[] }

export async function fetchDoctorPatients(doctorId: string, search = '', signal?: AbortSignal): Promise<DoctorPatientsResult> {
  const query = new URLSearchParams({ doctor_id: doctorId, mode: 'sample' })
  if (search) query.set('search', search)
  const response = await fetch(apiUrl(`/api/doctors/me/patients?${query}`), { signal })
  if (!response.ok) throw new Error(`No se pudieron cargar los pacientes (${response.status})`)
  const value: unknown = await response.json()
  if (!value || typeof value !== 'object' || !('synthetic' in value) || value.synthetic !== true || !('patients' in value) || !Array.isArray(value.patients)) throw new Error('Respuesta de pacientes no válida')
  return value as DoctorPatientsResult
}

export async function fetchAssignedPatient(doctorId: string, nhc: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ doctor_id: doctorId, mode: 'sample' })
  const response = await fetch(apiUrl(`/api/doctors/me/patients/${encodeURIComponent(nhc)}?${query}`), { signal })
  if (!response.ok) throw new Error(`No se pudo cargar el paciente asignado (${response.status})`)
  const result: unknown = await response.json()
  if (!result || typeof result !== 'object' || !('synthetic' in result) || result.synthetic !== true || !('patient' in result)) throw new Error('Respuesta de paciente no válida')
  return result.patient as AssignedJourney
}
