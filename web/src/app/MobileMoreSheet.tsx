import { useState } from 'react'
import { Building2, CircleHelp, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { openOnboarding } from '@/components/onboarding/onboardingStore'
import { cn } from '@/lib/utils'
import { secondaryRoutes } from './mobileNav'
import { Link } from './router'
import { SidebarProfile } from './SidebarProfile'
import type { AppRoute } from './routes'
import { HAS_BRAND } from '@/lib/localAssets'

const ROW =
  'flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium outline-none transition-colors motion-reduce:transition-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring'

type Props = {
  open: boolean
  pathname: string
  onOpenChange: (open: boolean) => void
  /** El menú de perfil abierto dentro del panel pide espacio al AI Dock (mismo canal que el sidebar de escritorio). */
  onProfileOpenChange: (open: boolean) => void
  /** Devuelve el foco al botón «Más» al cerrar. */
  returnFocusRef: React.RefObject<HTMLElement | null>
  visibleRoutes: AppRoute[]
}

/**
 * Panel «Más» (móvil): rutas que no caben en la barra, ayuda y vista demo. Modal accesible con Radix Dialog (ya instalado):
 * foco atrapado y restaurado, Escape, clic exterior y bloqueo del scroll del fondo. Se cierra al navegar. No añade opciones nuevas:
 * la ayuda abre el tutorial existente y el perfil es el mismo selector de vista demostrativa del sidebar.
 */
export function MobileMoreSheet({ open, pathname, onOpenChange, onProfileOpenChange, returnFocusRef, visibleRoutes }: Props) {
  const extra = secondaryRoutes(visibleRoutes)
  const close = () => onOpenChange(false)
  const [logoFailed, setLogoFailed] = useState(!HAS_BRAND)

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="animate-in fade-in fixed inset-0 z-[45] bg-slate-900/40 backdrop-blur-sm duration-200 motion-reduce:animate-none md:hidden" />
        <Dialog.Content
          data-more-sheet
          onEscapeKeyDown={(event) => {
            // Con el menú de perfil abierto, Escape cierra solo ese menú (lo gestiona SidebarProfile).
            if (document.querySelector('[data-more-sheet] [role="menu"]')) event.preventDefault()
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            returnFocusRef.current?.focus()
          }}
          className="animate-in slide-in-from-bottom-8 fade-in glass-popover fixed inset-x-0 bottom-0 z-[46] flex max-h-[min(85dvh,36rem)] flex-col gap-1 overflow-y-auto overscroll-contain rounded-t-[1.75rem] px-3 pt-3 pb-[max(0.75rem,var(--safe-bottom))] pl-[max(0.75rem,var(--safe-left))] pr-[max(0.75rem,var(--safe-right))] duration-200 outline-none motion-reduce:animate-none md:hidden"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-1 pb-2">
            <div className="flex min-w-0 items-center gap-2.5">
              {logoFailed ? (
                <Building2 aria-hidden="true" data-brand-fallback className="size-5 shrink-0 text-muted-foreground" />
              ) : (
                <img
                  src="/branding/vall-hebron-logo.svg"
                  alt="Vall d'Hebron"
                  className="h-6 w-auto max-w-[9rem] shrink-0 object-contain object-left"
                  onError={() => setLogoFailed(true)}
                />
              )}
              <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
              <Dialog.Title className="text-sm font-semibold text-foreground">Más</Dialog.Title>
            </div>
            <Dialog.Close
              aria-label="Cerrar panel"
              className="inline-flex size-11 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden="true" className="size-5" />
            </Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">Otras secciones, el tutorial y la vista de demostración.</Dialog.Description>

          {extra.length > 0 && (
            <nav aria-label="Más secciones" className="pt-1">
              <ul className="flex flex-col gap-0.5">
                {extra.map((route) => {
                  const Icon = route.icon
                  const active = route.path === pathname
                  return (
                    <li key={route.id}>
                      <Link
                        to={route.path}
                        onClick={close}
                        aria-current={active ? 'page' : undefined}
                        className={cn(ROW, active && 'bg-primary/10 text-primary-strong font-semibold ring-1 ring-primary/15')}
                      >
                        <Icon aria-hidden="true" className={cn('size-5 shrink-0', active ? 'text-primary-strong' : 'text-muted-foreground')} />
                        <span className="min-w-0 flex-1 truncate">{route.title}</span>
                        {route.devOnly && <span className="shrink-0 rounded border border-border px-1.5 text-[10px] tracking-wide text-muted-foreground uppercase">dev</span>}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </nav>
          )}

          <div className="mt-1 border-t border-border pt-1">
            <button
              type="button"
              className={ROW}
              onClick={() => {
                close()
                openOnboarding('manual')
              }}
            >
              <CircleHelp aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
              Ver tutorial de OncoPath
            </button>
          </div>

          <SidebarProfile placement="up" className="mt-1" onOpenChange={onProfileOpenChange} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
