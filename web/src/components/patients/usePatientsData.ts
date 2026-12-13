import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { fetchPatientFacets, fetchPatientJourney, fetchPatients, patientQueryString } from '@/lib/patientsApi'
import type { PatientFacets, PatientJourney, PatientList, PatientQuery } from '@/lib/patientsApi'

/** Mismo evento que emite `navigate()` de `app/router.tsx`: la página se entera de los cambios de `?query` sin tocar el router. */
const NAV_EVENT = 'app:navigate'

function subscribe(callback: () => void) {
  window.addEventListener('popstate', callback)
  window.addEventListener(NAV_EVENT, callback)
  return () => {
    window.removeEventListener('popstate', callback)
    window.removeEventListener(NAV_EVENT, callback)
  }
}

/** `location.search` reactivo (el router mínimo solo expone el pathname). */
export const useLocationSearch = (): string => useSyncExternalStore(subscribe, () => window.location.search, () => '')

export type Remote<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T }

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Error inesperado')
const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

// Las facetas no cambian durante la sesión: una sola petición, compartida al volver del recorrido.
let facetsCache: Promise<PatientFacets> | null = null

export function usePatientFacets() {
  const [state, setState] = useState<Remote<PatientFacets>>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let alive = true
    facetsCache ??= fetchPatientFacets()
    facetsCache
      .then((data) => alive && setState({ status: 'ready', data }))
      .catch((error: unknown) => {
        facetsCache = null // permitir reintento
        if (alive) setState({ status: 'error', message: errorText(error) })
      })
    return () => {
      alive = false
    }
  }, [attempt])
  const retry = useCallback(() => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }, [])
  return { state, retry }
}

/** Listado paginado en el servidor. Conserva la página anterior mientras llega la nueva (`fetching`) y descarta respuestas tardías. */
export function usePatientList(query: PatientQuery) {
  const key = patientQueryString(query)
  const [result, setResult] = useState<{ key: string; state: Remote<PatientList> } | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    fetchPatients(Object.fromEntries(new URLSearchParams(key)) as PatientQuery, controller.signal)
      .then((data) => setResult({ key, state: { status: 'ready', data } }))
      .catch((error: unknown) => {
        if (!isAbort(error)) setResult({ key, state: { status: 'error', message: errorText(error) } })
      })
    return () => controller.abort()
  }, [key, attempt])
  const retry = useCallback(() => {
    setResult(null)
    setAttempt((n) => n + 1)
  }, [])
  // La respuesta anterior se sigue mostrando (atenuada) hasta que llega la de la consulta vigente.
  const state: Remote<PatientList> = result?.state.status === 'ready' || result?.key === key ? result.state : { status: 'loading' }
  return { state, fetching: result?.key !== key, retry }
}

export function usePatientJourney(nhc: string) {
  const [result, setResult] = useState<{ key: string; state: Remote<PatientJourney> } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const key = `${nhc}:${attempt}`
  useEffect(() => {
    const controller = new AbortController()
    fetchPatientJourney(nhc, controller.signal)
      .then((data) => setResult({ key, state: { status: 'ready', data } }))
      .catch((error: unknown) => {
        if (!isAbort(error)) setResult({ key, state: { status: 'error', message: errorText(error) } })
      })
    return () => controller.abort()
  }, [nhc, key])
  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const state: Remote<PatientJourney> = result?.key === key ? result.state : { status: 'loading' }
  return { state, retry }
}
