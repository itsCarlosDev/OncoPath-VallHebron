// Lógica pura de la navegación inferior móvil (sin React ni DOM): se prueba con `node --test tests/web/`.
// No hay una segunda lista de rutas: la barra solo ELIGE, por id, entradas del registro de `routes.tsx` y el panel «Más» muestra el resto.
import { matchRoute } from './routing.ts'

/**
 * Candidatas a la barra por prioridad; ocupan hueco las tres primeras que la vista actual tenga (ver `demoView.ts`).
 * El `id` es el de `routes.tsx`; la etiqueta es la corta para móvil.
 */
export const PRIMARY_NAV = [
  { id: 'doctor-patients', label: 'Mis pacientes' },
  { id: 'patients', label: 'Pacientes' },
  { id: 'dashboard', label: 'Inicio' },
  { id: 'data', label: 'Datos' },
  { id: 'variants', label: 'Variantes' },
  { id: 'map', label: 'Mapa' },
  { id: 'map-3d', label: 'Mapa 3D' },
] as const

const PRIMARY_SLOTS = 3

export type PrimaryNavId = (typeof PRIMARY_NAV)[number]['id']
export type ActiveNav = PrimaryNavId | 'more' | null

/** Rutas de la barra tomadas de las rutas de la vista (si alguna no está, simplemente no se muestra). */
export function primaryNavRoutes<T extends { id: string }>(routes: readonly T[]): (T & { label: string })[] {
  return PRIMARY_NAV.flatMap(({ id, label }) => {
    const route = routes.find((r) => r.id === id)
    return route ? [{ ...route, label }] : []
  }).slice(0, PRIMARY_SLOTS)
}

/** Rutas que no caben en la barra: van al panel «Más». Las `devOnly` ya vienen filtradas por el registro en producción. */
export function secondaryRoutes<T extends { id: string }>(routes: readonly T[]): T[] {
  const primary = new Set(primaryNavRoutes(routes).map((p) => p.id))
  return routes.filter((r) => !primary.has(r.id))
}

/** Pestaña activa según la ruta real: una principal, «more» para cualquier ruta secundaria y `null` si no existe (404). */
export function activeNav(routes: readonly { id: string; path: string }[], pathname: string): ActiveNav {
  const route = matchRoute(routes, pathname)
  if (!route) return null
  return primaryNavRoutes(routes).some((p) => p.id === route.id) ? (route.id as PrimaryNavId) : 'more'
}

/** Posición (0..n) del indicador: con «Más» activa o abierto cae en la última casilla. */
export function indicatorIndex(active: ActiveNav, sheetOpen: boolean, primaryIds: readonly string[]): number | null {
  const key = sheetOpen ? 'more' : active
  if (key === null) return null
  return key === 'more' ? primaryIds.length : primaryIds.indexOf(key)
}
