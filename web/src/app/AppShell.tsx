import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties } from 'react'
import { Building2, PanelLeftClose } from 'lucide-react'
import { NotificationsProvider, useNotifications } from '@/components/notifications/NotificationsProvider'
import { ToastViewport } from '@/components/notifications/ToastViewport'
import { Skeleton } from '@/components/ui/skeleton'
import { DockLayoutContext } from '@/components/voice/DockLayoutContext'
import { OnboardingHost } from '@/components/onboarding/OnboardingHost'
import { VoiceDemo } from '@/components/voice/VoiceDemo'
import { cn } from '@/lib/utils'
import { AppHeader } from './AppHeader'
import { DemoViewProvider } from './DemoViewProvider'
import { HeaderSlotProvider } from './headerSlot'
import { MobileBottomNav } from './MobileBottomNav'
import { MobileMoreSheet } from './MobileMoreSheet'
import { SidebarProfile } from './SidebarProfile'
import { useDemoView } from './DemoViewProvider'
import { redirectFor, routeHint, routesForView } from './demoView'
import { focusContext, shouldMoveFocusToMain } from './routeFocus'
import { useSummary } from './summary'
import { Link, navigate, usePathname } from './router'
import { findRoute, routes } from './routes'
import type { AppRoute } from './routes'
import NotFoundPage from '@/pages/NotFoundPage'
import { HAS_BRAND } from '@/lib/localAssets'

const COLLAPSE_KEY = 'shell:sidebar-collapsed'
const APP_NAME = "Vall d'Hebron"
const DESKTOP_QUERY = '(min-width: 768px)'
const SYMBOL_SRC = '/branding/vall-hebron-symbol.svg'
const LOGO_SRC = '/branding/vall-hebron-logo.svg'

/** Escritorio (sidebar fijo) frente a móvil (barra inferior). Misma consulta que `md:` de Tailwind. */
function useIsDesktop() {
  return useSyncExternalStore(
    (callback) => {
      const query = window.matchMedia(DESKTOP_QUERY)
      query.addEventListener('change', callback)
      return () => query.removeEventListener('change', callback)
    },
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => true,
  )
}

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === '1'
  } catch {
    return false // modo privado o almacenamiento bloqueado: la app funciona igual
  }
}

function NavList({ pathname, collapsed, visibleRoutes }: { pathname: string; collapsed: boolean; visibleRoutes: AppRoute[] }) {
  return (
    <nav aria-label="Principal" className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pr-0.5">
      <ul className="flex flex-col gap-1">
        {visibleRoutes.map((route: AppRoute) => {
          const active = route.path === pathname
          const Icon = route.icon
          return (
            <li key={route.id}>
              <Link
                to={route.path}
                aria-current={active ? 'page' : undefined}
                title={collapsed ? `${route.title} — ${routeHint(route.description)}` : undefined}
                className={cn(
                  'group relative flex h-10 items-center gap-3 overflow-hidden rounded-lg px-2.5 text-sm font-medium whitespace-nowrap outline-none transition-colors duration-200 motion-reduce:transition-none',
                  'focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'bg-primary/10 text-primary-strong font-semibold ring-1 ring-primary/15'
                    : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                )}
              >
                <Icon aria-hidden="true" className="size-5 shrink-0" />
                <span className={cn('truncate transition-opacity duration-200 motion-reduce:transition-none', collapsed ? 'sr-only opacity-0' : 'opacity-100')}>
                  {route.title}
                </span>
                {route.devOnly && !collapsed && (
                  <span className="ml-auto shrink-0 rounded border border-border px-1.5 text-[10px] tracking-wide text-muted-foreground uppercase">dev</span>
                )}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

function PageSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-4">
      <span className="sr-only">Cargando página…</span>
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-4 w-80 max-w-full" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  )
}

/**
 * Estructura común: cabecera, sidebar plegable (≥md), barra inferior + panel «Más» (móvil), contenido y AI Dock. El dock (`VoiceDemo`) cuelga de aquí,
 * fuera del contenido enrutado: una sola instancia, así que navegar no reinicia el micrófono ni pierde el borrador.
 * El espacio inferior tiene UNA fuente: las variables `--bottom-nav-space` y `--dock-bottom` de `index.css` (la barra móvil y el dock
 * las leen). La reserva del contenido (`--dock-reserve`) evita que el dock tape datos; las páginas inmersivas (mapa) llegan hasta
 * el borde y la barra flota sobre ellas.
 */
function ShellInner() {
  const pathname = usePathname()
  const { view } = useDemoView()
  const visibleRoutes = routesForView(routes, view)
  const route = findRoute(pathname, visibleRoutes)
  // Al cambiar de vista (o al seguir un enlace a otra vista) se va a la página inicial de la vista, sin pasar por el 404.
  const redirect = redirectFor(routes, view, pathname)
  useEffect(() => {
    if (redirect) navigate(redirect, { replace: true })
  }, [redirect])
  useSummaryNotices()
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [failedBrandSrc, setFailedBrandSrc] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const moreButtonRef = useRef<HTMLButtonElement>(null)
  const expandButtonRef = useRef<HTMLButtonElement>(null)
  const collapseButtonRef = useRef<HTMLButtonElement>(null)
  const pendingToggleFocusRef = useRef<'expand' | 'collapse' | null>(null)
  // Menú de perfil abierto: pide espacio al AI Dock (que se minimiza si está en reposo). Mismo canal que el resto de overlays.
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const mainRef = useRef<HTMLElement>(null)
  const toggleMore = useCallback(() => setMoreOpen((value) => !value), [])

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      const next = !value
      pendingToggleFocusRef.current = next ? 'expand' : 'collapse'
      try {
        window.localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0')
      } catch {
        /* sin persistencia: solo afecta a esta sesión */
      }
      return next
    })
  }

  useEffect(() => {
    const target = pendingToggleFocusRef.current
    if (!target) return
    pendingToggleFocusRef.current = null
    if (target === 'expand' && collapsed) {
      expandButtonRef.current?.focus()
    } else if (target === 'collapse' && !collapsed) {
      collapseButtonRef.current?.focus()
    }
  }, [collapsed])

  // Al cambiar de página: título del documento, scroll arriba y foco al contenido (lectores de pantalla/teclado).
  // El foco solo se mueve si cambió la ruta (no en la carga inicial ni en la doble ejecución de StrictMode) y si no está en un
  // diálogo, un campo o un menú en uso (ver routeFocus.ts). `preventScroll`: el scroll ya se restablece arriba justo antes.
  const initialRoute = useRef(true)
  const lastPathname = useRef(pathname)
  useEffect(() => {
    document.title = route ? `${route.title} · ${APP_NAME}` : `No encontrada · ${APP_NAME}`
    const main = mainRef.current
    main?.scrollTo({ top: 0 })
    const initialRender = initialRoute.current
    const routeChanged = lastPathname.current !== pathname
    initialRoute.current = false
    lastPathname.current = pathname
    if (shouldMoveFocusToMain({ initialRender, routeChanged, context: focusContext(document.activeElement, document.body, main) })) {
      main?.focus({ preventScroll: true })
    }
  }, [route, pathname])

  // El panel «Más» se cierra al cambiar de ruta (también con atrás/adelante del navegador) y al pasar a escritorio.
  // Se ajusta durante el render (patrón de React para derivar estado de un cambio de props): sin efecto ni render extra con el panel abierto.
  const isDesktop = useIsDesktop()
  const navKey = `${pathname}|${isDesktop}`
  const [lastNavKey, setLastNavKey] = useState(navKey)
  if (lastNavKey !== navKey) {
    setLastNavKey(navKey)
    setMoreOpen(false)
  }

  // «Más» abierto = panel modal encima: el dock queda inerte y, en reposo, se minimiza (mismo canal que el menú de perfil).
  const dockLayout = useMemo(
    () => ({ sidebarExpanded: isDesktop && !collapsed, inert: moreOpen, overlayOpen: profileMenuOpen || moreOpen, compact: !isDesktop }),
    [isDesktop, collapsed, moreOpen, profileMenuOpen],
  )

  const Page = redirect ? PageSkeleton : (route?.component ?? NotFoundPage)
  const brandSrc = collapsed ? SYMBOL_SRC : LOGO_SRC
  const brandFailed = !HAS_BRAND || failedBrandSrc === brandSrc

  return (
    // `relative`: los `sr-only` (position: absolute) se contienen y recortan aquí. Sin él escapaban del overflow-hidden,
    // estiraban el documento y aparecía un segundo scroll hacia una zona vacía.
    // `--sidebar-w` es la ÚNICA fuente del ancho del sidebar: lo usan el aside y el AI Dock (`--dock-left`).
    <div
      className={cn(
        // Áreas seguras laterales (notch en horizontal, `viewport-fit=cover`): el shell las respeta una sola vez con este padding. Lo que va
        // `fixed` (dock, barra inferior, panel «Más», toasts) las suma por su cuenta; `--dock-left` ya incluye el margen izquierdo.
        'relative flex h-dvh overflow-hidden pr-[var(--safe-right)] pl-[var(--safe-left)] md:pb-[var(--safe-bottom)] [--dock-left:var(--safe-left)] md:[--dock-left:calc(var(--safe-left)+var(--sidebar-w))]',
        collapsed ? '[--sidebar-w:4rem]' : '[--sidebar-w:15rem]',
      )}
    >
      <a
        href="#contenido"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Saltar al contenido
      </a>

      <aside
        aria-label="Barra lateral"
        className="hidden w-[var(--sidebar-w)] shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar/95 backdrop-blur-sm transition-[width] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none md:flex"
      >
        <div
          className={cn(
            'flex h-[calc(3.5rem+var(--safe-top))] shrink-0 items-center border-b border-sidebar-border pt-[var(--safe-top)]',
            collapsed ? 'justify-center px-2' : 'justify-between gap-2 px-3',
          )}
        >
          {collapsed ? (
            <button
              ref={expandButtonRef}
              type="button"
              onClick={toggleCollapsed}
              aria-label="Expandir menú, Vall d'Hebron"
              aria-expanded={false}
              aria-controls="sidebar-nav"
              title="Expandir menú, Vall d'Hebron"
              className="inline-flex size-10 items-center justify-center rounded-lg outline-none transition-colors duration-200 hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              {brandFailed ? (
                <Building2 aria-hidden="true" data-brand-fallback className="size-5 shrink-0 text-muted-foreground" />
              ) : (
                <img
                  src={SYMBOL_SRC}
                  alt=""
                  data-brand-anchor
                  data-brand-variant="symbol"
                  className="size-8 shrink-0 object-contain"
                  onError={() => setFailedBrandSrc(SYMBOL_SRC)}
                />
              )}
            </button>
          ) : (
            <>
              <Link
                to="/"
                aria-label="Vall d'Hebron — Inicio"
                className="flex h-10 min-w-0 items-center overflow-hidden rounded-lg px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {brandFailed ? (
                  <span data-brand-fallback className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
                    <Building2 aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                    <span className="truncate">Vall d&apos;Hebron</span>
                  </span>
                ) : (
                  <img
                    src={LOGO_SRC}
                    alt="Vall d'Hebron"
                    data-brand-anchor
                    data-brand-variant="logo"
                    className="h-8 w-auto max-w-[10.5rem] shrink-0 object-contain object-left"
                    onError={() => setFailedBrandSrc(LOGO_SRC)}
                  />
                )}
              </Link>
              <button
                ref={collapseButtonRef}
                type="button"
                onClick={toggleCollapsed}
                aria-label="Contraer barra lateral"
                aria-expanded={true}
                aria-controls="sidebar-nav"
                title="Contraer barra lateral"
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors duration-200 hover:bg-accent/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
              >
                <PanelLeftClose aria-hidden="true" className="size-5" />
              </button>
            </>
          )}
        </div>

        <div id="sidebar-nav" className="flex min-h-0 flex-1 flex-col gap-3 p-3">
          <NavList pathname={pathname} collapsed={collapsed} visibleRoutes={visibleRoutes} />
          <SidebarProfile collapsed={collapsed} placement="side" className="mt-auto shrink-0" onOpenChange={setProfileMenuOpen} />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader route={route} />

        <main
          id="contenido"
          ref={mainRef}
          tabIndex={-1}
          // `--dock-reserve-live` lo publica AiDock en móvil con el alto REAL del asistente + el espacio de la barra inferior; sin él
          // (escritorio, o antes de montar el dock) valen 7,5 rem más el espacio de la barra, que es 0 en escritorio.
          style={{ '--dock-reserve': 'var(--dock-reserve-live, calc(7.5rem + var(--bottom-nav-space, 0px)))' } as CSSProperties}
          className={cn(
            'relative min-w-0 flex-1 overflow-x-hidden outline-none',
            // Inmersiva: el contenido llena la región y gestiona su propio espacio; sin scroll de <main>.
            route?.immersive ? 'overflow-y-hidden' : 'overflow-y-auto px-4 pt-5 pb-[var(--dock-reserve)] md:px-6',
          )}
        >
          <div className={cn('w-full', route?.immersive ? 'h-full' : 'mx-auto', !route?.immersive && (route?.wide ? 'max-w-none' : 'max-w-5xl'))}>
            <Suspense fallback={route?.immersive ? <div className="p-4"><PageSkeleton /></div> : <PageSkeleton />}>
              <Page />
            </Suspense>
          </div>
        </main>
      </div>

      <MobileBottomNav ref={moreButtonRef} pathname={pathname} moreOpen={moreOpen} onToggleMore={toggleMore} visibleRoutes={visibleRoutes} />
      <MobileMoreSheet open={moreOpen} pathname={pathname} onOpenChange={setMoreOpen} onProfileOpenChange={setProfileMenuOpen} returnFocusRef={moreButtonRef} visibleRoutes={visibleRoutes} />

      <DockLayoutContext.Provider value={dockLayout}>
        <VoiceDemo />
      </DockLayoutContext.Provider>
      <OnboardingHost />
    </div>
  )
}

/** Eventos REALES del resumen de datos como avisos persistentes: si `/api/summary` falla, hay un aviso; al recuperarse, se retira. */
function useSummaryNotices() {
  const { state } = useSummary()
  const { publish, dismiss } = useNotifications()
  const message = state.status === 'error' ? state.message : null
  const ready = state.status === 'ready'
  // Solo reacciona a cambios de estado del resumen (error nuevo / recuperación), no a cambios de los avisos.
  useEffect(() => {
    if (message !== null) publish({ id: 'summary-error', title: 'No se pudo cargar el resumen de datos', message, severity: 'error', createdAt: Date.now() })
    else if (ready) dismiss('summary-error')
  }, [message, ready, publish, dismiss])
}

export function AppShell() {
  return (
    <NotificationsProvider>
      <DemoViewProvider>
        <HeaderSlotProvider>
          <ShellInner />
          <ToastViewport />
        </HeaderSlotProvider>
      </DemoViewProvider>
    </NotificationsProvider>
  )
}
