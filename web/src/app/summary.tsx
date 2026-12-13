import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { fetchSummary } from '@/lib/api'
import type { SummaryResult } from '@/lib/contracts'

export type SummaryState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: SummaryResult }

type SummaryContextValue = { state: SummaryState; retry: () => void }

const SummaryContext = createContext<SummaryContextValue | null>(null)

/**
 * Resumen real del backend (`/api/summary`). Vive por encima de las rutas: lo usan la cabecera y el Dashboard (que muestra
 * skeletons mientras llega), y navegar entre páginas no repite la petición. No bloquea la interfaz.
 */
export function SummaryProvider({ children, onState }: { children: ReactNode; onState?: (state: SummaryState) => void }) {
  const [state, setState] = useState<SummaryState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchSummary(controller.signal)
      .then((data) => setState({ status: 'ready', data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState({ status: 'error', message: error instanceof Error ? error.message : String(error) })
      })
    return () => controller.abort()
  }, [attempt])

  useEffect(() => onState?.(state), [onState, state])

  const retry = useCallback(() => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }, [])

  const value = useMemo(() => ({ state, retry }), [state, retry])
  return <SummaryContext.Provider value={value}>{children}</SummaryContext.Provider>
}

export function useSummary(): SummaryContextValue {
  const ctx = useContext(SummaryContext)
  if (!ctx) throw new Error('useSummary debe usarse dentro de <SummaryProvider>')
  return ctx
}
