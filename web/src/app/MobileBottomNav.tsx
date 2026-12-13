import { forwardRef } from 'react'
import { Ellipsis } from 'lucide-react'
import { cn } from '@/lib/utils'
import { activeNav, indicatorIndex, primaryNavRoutes } from './mobileNav'
import { Link } from './router'
import type { AppRoute } from './routes'

const ITEM =
  'relative z-10 flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] leading-none font-medium outline-none transition-colors duration-300 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring'

/**
 * Barra de navegación inferior flotante (solo móvil, < md). Las entradas salen del registro de rutas (`mobileNav.ts`); la pestaña
 * activa se deduce de la ruta real y las rutas secundarias activan «Más». El espacio que ocupa lo definen las variables CSS
 * `--bottom-nav-*` de `index.css`, que el AI Dock y el contenido también leen (no hay otro cálculo del espacio inferior).
 * Se oculta sola (`[data-dock-expanded]`) mientras el asistente ocupa esa zona.
 */
export const MobileBottomNav = forwardRef<HTMLButtonElement, { pathname: string; moreOpen: boolean; onToggleMore: () => void; visibleRoutes: AppRoute[] }>(function MobileBottomNav(
  { pathname, moreOpen, onToggleMore, visibleRoutes },
  moreRef,
) {
  const items = primaryNavRoutes(visibleRoutes)
  const active = activeNav(visibleRoutes, pathname)
  const index = indicatorIndex(active, moreOpen, items.map((item) => item.id))
  const moreActive = moreOpen || active === 'more'

  return (
    <nav aria-label="Navegación móvil" data-mobile-nav className="mobile-bottom-nav liquid-glass md:hidden">
      <div className="relative grid grid-cols-4 p-1">
        <span
          aria-hidden="true"
          data-nav-indicator
          className="absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/4)] rounded-full bg-primary shadow-sm transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none"
          style={{ transform: `translateX(${(index ?? 0) * 100}%)`, opacity: index === null ? 0 : 1 }}
        />
        {items.map((item) => {
          const Icon = item.icon
          const current = item.id === active && !moreOpen
          return (
            <Link key={item.id} to={item.path} aria-current={item.id === active ? 'page' : undefined} className={cn(ITEM, current ? 'text-primary-foreground' : 'text-slate-700')}>
              <Icon aria-hidden="true" className="size-5" />
              <span className="truncate">{item.label}</span>
            </Link>
          )
        })}
        <button
          ref={moreRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={onToggleMore}
          className={cn(ITEM, moreActive ? 'text-primary-foreground' : 'text-slate-700')}
        >
          <Ellipsis aria-hidden="true" className="size-5" />
          <span>Más</span>
        </button>
      </div>
    </nav>
  )
})
