import { lazy } from 'react'
import type { ComponentType, LazyExoticComponent } from 'react'
import { Building2, Database, GitCompareArrows, HeartPulse, ListOrdered, LayoutDashboard, Map as MapIcon, PencilRuler, Route, Table2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { matchRoute } from './routing'
import DashboardPage from '@/pages/DashboardPage'

/**
 * ÚNICA fuente de rutas y menú. Para añadir una página: crear `web/src/pages/XPage.tsx` (export default) y añadir UNA entrada
 * aquí. El sidebar, el drawer móvil, el título del documento y el 404 se derivan de esta lista.
 */
export type AppRoute = {
  id: string
  path: string
  title: string
  /** Frase corta bajo el título en la cabecera y tooltip en el menú contraído. */
  description: string
  icon: LucideIcon
  component: ComponentType | LazyExoticComponent<ComponentType>
  /** Solo en desarrollo: no aparece en el menú ni se sirve en el build de producción (da 404). */
  devOnly?: boolean
  /** Contenido a todo el ancho (mapas, tablas anchas) en lugar del ancho de lectura de 64 rem. */
  wide?: boolean
  /** Vista a pantalla completa: sin márgenes, sin ancho máximo, sin reserva del dock y sin scroll de `<main>` (mapas). El título lo da la cabecera del shell. */
  immersive?: boolean
}

const DatasetExplorerPage = lazy(() => import('@/pages/DatasetExplorerPage'))
const MapPage = lazy(() => import('@/pages/MapPage'))
// oxlint-disable-next-line react/only-export-components
const ClinicalAnomaliesPage = lazy(() => import('@/pages/ClinicalAnomaliesPage'))
const PatientsPage = lazy(() => import('@/pages/PatientsPage'))
const DoctorPatientsPage = lazy(() => import('@/pages/DoctorPatientsPage'))
const DataAdminPage = lazy(() => import('@/pages/DataAdminPage'))
const HospitalMap3DPage = lazy(() => import('@/pages/HospitalMap3DPage'))
const VariantsPage = lazy(() => import('@/pages/VariantsPage'))
// El editor TO-BE clásico (PathwayEditorPage) sigue en la pestaña «Diseño» de OncoPath.
const PathwayExplorerPage = lazy(() => import('@/pages/PathwayExplorerPage'))
const CohortPathwaysPage = lazy(() => import('@/pages/CohortPathwaysPage'))
const OncoPathPage = lazy(() => import('@/pages/OncoPathPage'))

const ALL_ROUTES: AppRoute[] = [
  { id: 'dashboard', path: '/', title: 'Dashboard', description: 'Resumen real del backend', icon: LayoutDashboard, component: DashboardPage },
  { id: 'data', path: '/datos', title: 'Datos', description: 'Explora, filtra y exporta cualquier dataset autorizado', icon: Table2, component: DatasetExplorerPage, wide: true },
  { id: 'patients', path: '/pacientes', title: 'Pacientes', description: 'Administrador: explorador de pacientes, recorrido clínico y vía de referencia', icon: Route, component: PatientsPage, wide: true },
  { id: 'doctor-patients', path: '/mis-pacientes', title: 'Mis pacientes', description: 'Pacientes asignados a la identidad de demostración sintética', icon: Route, component: DoctorPatientsPage, wide: true },
  { id: 'variants', path: '/variantes', title: 'Variantes frecuentes', description: 'Secuencias completas de prestaciones, con frecuencia, porcentaje, denominador y tiempos', icon: ListOrdered, component: VariantsPage, wide: true },
  { id: 'oncopath', path: '/oncopath', title: 'OncoPath CCR', description: 'Explorador de secuencias clínicas observado en la cohorte', icon: Route, component: OncoPathPage, wide: true },
  { id: 'cohort-paths', path: '/recorrido-medio', title: 'Colon vs Recto', description: 'Administrador: recorrido medio por localización con estadística', icon: GitCompareArrows, component: CohortPathwaysPage, wide: true },
  { id: 'pathway-editor', path: '/admin/editor-vias', title: 'Editor de vías', description: 'Administrador: explorador visual de vías y diseñador de protocolos frente a la guía', icon: PencilRuler, component: PathwayExplorerPage, immersive: true },
  { id: 'data-admin', path: '/admin/datos', title: 'Administración de datos', description: 'Importar Excel de decisiones médicas, reglas versionadas y cargas de prestaciones', icon: Database, component: DataAdminPage, wide: true },
  { id: 'map-3d', path: '/mapa-3d', title: 'Mapa 3D', description: "Edificios del entorno del Hospital Vall d'Hebron (OpenStreetMap)", icon: Building2, component: HospitalMap3DPage, wide: true },
  { id: 'map', path: '/mapa', title: 'Mapa', description: 'MapLibre claro/oscuro con GeoJSON sintético', icon: MapIcon, component: MapPage, immersive: true },
  { id: 'clinical-anomalies', path: '/admin/anomalias-clinicas', title: 'Anomalías clínicas', description: 'Revisión de alertas agrupadas en una demo sintética', icon: HeartPulse, component: ClinicalAnomaliesPage },
]

export const routes: AppRoute[] = ALL_ROUTES.filter((route) => !route.devOnly || import.meta.env.DEV)

export const findRoute = (pathname: string, routeList: readonly AppRoute[] = routes) =>
  matchRoute(routeList, pathname)
