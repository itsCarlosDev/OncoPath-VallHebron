import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react'
import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from 'react'
import { isInternalHref, normalizePath, shouldHandleClick } from './routing'

// Router mínimo con la History API: sin dependencias, solo rutas planas (sin params anidados ni loaders).
// Si el reto necesitara rutas con parámetros o anidadas, pedir aprobación para React Router en lugar de ampliar esto.

const NAV_EVENT = 'app:navigate'

function subscribe(callback: () => void) {
  window.addEventListener('popstate', callback) // atrás/adelante del navegador
  window.addEventListener(NAV_EVENT, callback)
  return () => {
    window.removeEventListener('popstate', callback)
    window.removeEventListener(NAV_EVENT, callback)
  }
}

const getPathname = () => normalizePath(window.location.pathname)
const getServerPathname = () => '/'

export function navigate(to: string, options: { replace?: boolean } = {}) {
  if (!isInternalHref(to)) {
    window.location.assign(to)
    return
  }
  const current = window.location.pathname + window.location.search + window.location.hash
  if (to !== current) {
    if (options.replace) window.history.replaceState(null, '', to)
    else window.history.pushState(null, '', to)
  }
  window.dispatchEvent(new Event(NAV_EVENT))
}

const PathContext = createContext<string>('/')

/** Suscribe la app a la URL. Poner una sola vez, por encima de todo lo que lea la ruta. */
export function Router({ children }: { children: ReactNode }) {
  const pathname = useSyncExternalStore(subscribe, getPathname, getServerPathname)
  return <PathContext.Provider value={pathname}>{children}</PathContext.Provider>
}

export const usePathname = () => useContext(PathContext)

export function useNavigate() {
  return useCallback((to: string, options?: { replace?: boolean }) => navigate(to, options), [])
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string }

/** `<a href>` real (rastreable, abrir en pestaña nueva) que navega sin recargar con un clic simple. */
export function Link({ to, onClick, target, ...rest }: LinkProps) {
  const handle = useMemo(
    () => (event: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event)
      if (!isInternalHref(to) || !shouldHandleClick(event, target)) return
      event.preventDefault()
      navigate(to)
    },
    [onClick, target, to],
  )
  return <a href={to} target={target} onClick={handle} {...rest} />
}
