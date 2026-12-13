import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { DEMO_VIEW_ORDER, viewForPath } from './demoView'
import type { DemoView } from './demoView'
import { routes } from './routes'

const VIEW_KEY = 'shell:demo-view'

const DemoViewContext = createContext<{ view: DemoView; setView: (view: DemoView) => void } | null>(null)

function initialView(): DemoView {
  try {
    const stored = window.sessionStorage.getItem(VIEW_KEY)
    const known = DEMO_VIEW_ORDER.find((view) => view === stored)
    if (known) return known
  } catch {
    /* almacenamiento bloqueado: se deduce de la URL */
  }
  return viewForPath(routes, window.location.pathname)
}

/** Estado de la «Vista» de demostración. Se recuerda solo en la pestaña; NO es sesión ni permiso (ver `demoView.ts`). */
export function DemoViewProvider({ children }: { children: ReactNode }) {
  const [view, setViewState] = useState<DemoView>(initialView)
  const setView = useCallback((next: DemoView) => {
    try {
      window.sessionStorage.setItem(VIEW_KEY, next)
    } catch {
      /* sin persistencia: solo afecta a la recarga */
    }
    setViewState(next)
  }, [])
  const value = useMemo(() => ({ view, setView }), [view, setView])
  return <DemoViewContext.Provider value={value}>{children}</DemoViewContext.Provider>
}

export function useDemoView() {
  const ctx = useContext(DemoViewContext)
  if (!ctx) throw new Error('useDemoView debe usarse dentro de <DemoViewProvider>')
  return ctx
}
