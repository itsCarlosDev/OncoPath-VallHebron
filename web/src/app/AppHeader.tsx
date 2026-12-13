import { useState } from 'react'
import { Building2, CircleHelp } from 'lucide-react'
import { openOnboarding } from '@/components/onboarding/onboardingStore'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { useHeaderSlotRef } from './headerSlot'
import { useDemoView } from './DemoViewProvider'
import { DEMO_VIEWS, routeHint, routesForView } from './demoView'
import { useSummary } from './summary'
import { Link, usePathname } from './router'
import { routes } from './routes'
import type { AppRoute } from './routes'
import { cn } from '@/lib/utils'
import { HAS_BRAND } from '@/lib/localAssets'

/** Menú de la barra horizontal: elige por `id` entradas del registro de `routes.tsx` (no hay una segunda lista de rutas). */
const HEADER_NAV_IDS: readonly string[] = ['patients', 'cohort-paths']
const headerRoutes = HEADER_NAV_IDS.map((id) => routes.find((r) => r.id === id)).filter((r): r is AppRoute => r !== undefined)
const MOBILE_SYMBOL_SRC = '/branding/vall-hebron-symbol.svg'

/**
 * Cabecera global institucional: identidad móvil compacta, título y contexto de la ruta, accesos rápidos, indicadores verificables,
 * acciones de la página (`PageHeaderActions`) y campana.
 * Los indicadores salen de datos reales: origen/modo SOLO si `/api/summary` respondió (no se inventa el estado del backend).
 */
export function AppHeader({ route }: { route: AppRoute | undefined }) {
  const slotRef = useHeaderSlotRef()
  const pathname = usePathname()
  const { state } = useSummary()
  const { view } = useDemoView()
  const quickRoutes = routesForView(headerRoutes, view)
  const [mobileBrandFailed, setMobileBrandFailed] = useState(!HAS_BRAND)
  const origin = state.status === 'ready' ? `${state.data.source} · ${state.data.mode}` : null

  return (
    <header className="relative z-20 flex h-[calc(3.5rem+var(--safe-top))] shrink-0 items-center gap-2 border-b border-border bg-card/85 px-3 pt-[var(--safe-top)] backdrop-blur-md md:gap-3 md:px-6">
      <Link
        to="/"
        aria-label="Vall d'Hebron — Inicio"
        title="Vall d'Hebron — Inicio"
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg outline-none hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring md:hidden"
      >
        {mobileBrandFailed ? (
          <Building2 aria-hidden="true" data-brand-fallback className="size-5 text-muted-foreground" />
        ) : (
          <img
            src={MOBILE_SYMBOL_SRC}
            alt=""
            data-brand-anchor
            data-brand-variant="symbol"
            className="size-7 object-contain"
            onError={() => setMobileBrandFailed(true)}
          />
        )}
      </Link>
      <span aria-hidden="true" className="h-5 w-px shrink-0 bg-border md:hidden" />

      <div className="min-w-0 shrink">
        <p className="truncate text-sm font-semibold tracking-tight text-foreground" title={route && routeHint(route.description)}>
          {route?.title ?? 'No encontrada'}
        </p>
      </div>

      {quickRoutes.length > 0 && (
        <nav aria-label="Accesos rápidos" className="ml-2 hidden border-l border-border pl-4 lg:block">
          <ul className="flex items-center gap-1">
            {quickRoutes.map((r) => {
              const active = r.path === pathname
              const Icon = r.icon
              return (
                <li key={r.id}>
                  <Link
                    to={r.path}
                    aria-current={active ? 'page' : undefined}
                    title={routeHint(r.description)}
                    className={cn(
                      'inline-flex h-8 items-center gap-2 rounded-lg px-2.5 text-sm font-medium whitespace-nowrap outline-none transition-colors duration-200 motion-reduce:transition-none',
                      'focus-visible:ring-2 focus-visible:ring-ring',
                      active
                        ? 'bg-primary/10 text-primary-strong font-semibold ring-1 ring-primary/15'
                        : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                    )}
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
                    {r.title}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>
      )}

      <div className="flex-1" />

      {origin && (
        <span title="Origen y modo de los datos del resumen (/api/summary)" className="hidden shrink-0 text-xs text-muted-foreground xl:inline-flex">
          {origin}
        </span>
      )}
      <span
        title="Vista de demostración (sin sesión ni permisos)"
        className="hidden shrink-0 items-center rounded-full border border-warning-border/60 bg-warning/10 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-warning sm:inline-flex"
      >
        Demo · {DEMO_VIEWS[view].label}
      </span>
      <div ref={slotRef} className="flex shrink-0 items-center gap-2" />
      <button
        type="button"
        onClick={() => openOnboarding('manual')}
        aria-label="Ver tutorial de OncoPath"
        title="Ver tutorial de OncoPath"
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
      >
        <CircleHelp aria-hidden="true" className="size-5" />
      </button>
      <NotificationBell />
    </header>
  )
}
