// «Vista» de demostración del selector del sidebar. NO es un rol, una sesión ni un permiso.
// Aquí está la ÚNICA política de navegación: sidebar, cabecera, barra móvil, panel «Más» y 404 salen de `routesForView`.
import { matchRoute, normalizePath } from './routing.ts'

export type DemoView = 'admin' | 'client' | 'developer'

export const DEMO_VIEWS: Record<DemoView, { label: string; menuLabel: string; initials: string }> = {
  admin: { label: 'Jefe de servicio', menuLabel: 'Vista jefe de servicio', initials: 'JS' },
  client: { label: 'Médico', menuLabel: 'Vista médico', initials: 'MD' },
  developer: { label: 'Desarrollador', menuLabel: 'Vista desarrollador', initials: 'DEV' },
}

export const DEMO_VIEW_ORDER: readonly DemoView[] = ['admin', 'client', 'developer']
export const DEMO_DISCLAIMER = 'Demostración visual: no hay sesión, credenciales ni permisos.'

/** Rutas (por `id` de `routes.tsx`) de cada vista, en orden de menú. La primera es su página inicial. */
const VIEW_ROUTES: Record<DemoView, readonly string[]> = {
  admin: ['patients', 'variants', 'cohort-paths', 'oncopath', 'pathway-editor', 'data-admin', 'clinical-anomalies', 'map', 'map-3d'],
  client: ['doctor-patients', 'map', 'map-3d'],
  developer: ['dashboard', 'data', 'map', 'map-3d'],
}

type ViewRoute = { id: string; devOnly?: boolean }

/** Las rutas `devOnly` son exclusivas de la vista desarrollador y van detrás de las de su lista. */
export function routesForView<T extends ViewRoute>(routes: readonly T[], view: DemoView): T[] {
  const listed = VIEW_ROUTES[view].flatMap((id) => routes.filter((route) => route.id === id && !route.devOnly))
  return view === 'developer' ? [...listed, ...routes.filter((route) => route.devOnly)] : listed
}

/**
 * Vista inicial cuando no hay ninguna recordada: la primera que contiene la URL, para no romper enlaces directos. La
 * entrada por `/` es clínica (jefe de servicio), no el Dashboard técnico.
 */
export function viewForPath<T extends ViewRoute & { path: string }>(routes: readonly T[], pathname: string): DemoView {
  if (normalizePath(pathname) === '/') return 'admin'
  return DEMO_VIEW_ORDER.find((view) => matchRoute(routesForView(routes, view), pathname)) ?? 'admin'
}

/**
 * Destino al que redirigir: la página inicial de la vista si la URL es `/` o una página de otra vista. `null` si la página
 * pertenece a la vista o no existe (en ese caso se muestra el 404).
 */
export function redirectFor<T extends ViewRoute & { path: string }>(routes: readonly T[], view: DemoView, pathname: string): string | null {
  const visible = routesForView(routes, view)
  if (matchRoute(visible, pathname)) return null
  const foreign = normalizePath(pathname) === '/' || matchRoute(routes, pathname) !== undefined
  return foreign ? (visible[0]?.path ?? null) : null
}

/** El registro antepone «Administrador: » a algunas descripciones; esa etiqueta ya no existe en la interfaz. */
export const routeHint = (description: string) =>
  description.replace(/^Administrador: (.)/, (_, first: string) => first.toUpperCase())
