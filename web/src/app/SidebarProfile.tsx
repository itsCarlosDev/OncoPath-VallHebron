import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useDemoView } from './DemoViewProvider'
import { DEMO_DISCLAIMER, DEMO_VIEWS, DEMO_VIEW_ORDER } from './demoView'

/**
 * Pie del sidebar: avatar, vista actual y menú para cambiarla. La vista es SOLO una demostración visual (sin sesión, sin
 * credenciales, sin permisos): el aviso lo dice en el propio menú. Se usa igual en el sidebar expandido, contraído y el drawer
 * móvil (`placement`: `side` abre hacia la derecha —sidebar contraído—, `up` abre hacia arriba a ancho completo).
 */
export function SidebarProfile({ collapsed = false, placement = 'up', className, onOpenChange }: { collapsed?: boolean; placement?: 'up' | 'side'; className?: string; onOpenChange?: (open: boolean) => void }) {
  const { view, setView } = useDemoView()
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const current = DEMO_VIEWS[view]

  // Avisa a AppShell (y por él al AI Dock) de que hay un menú abierto; al desmontarse se libera siempre.
  const notify = useRef(onOpenChange)
  useEffect(() => {
    notify.current = onOpenChange
  })
  useEffect(() => {
    notify.current?.(open)
  }, [open])
  useEffect(() => () => notify.current?.(false), [])

  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    const onDown = (event: PointerEvent) => {
      const t = event.target as Node
      if (!menuRef.current?.contains(t) && !buttonRef.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!open) return
    if (event.key === 'Escape') {
      event.stopPropagation()
      setOpen(false)
      buttonRef.current?.focus()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
      const i = items.indexOf(document.activeElement as HTMLElement)
      items[(i + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
    }
  }

  return (
    <div className={cn('relative border-t border-sidebar-border pt-2', className)} onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Vista de demostración: ${current.label}. Cambiar vista`}
        title={collapsed ? `Vista demo: ${current.label}` : undefined}
        onClick={() => setOpen((v) => !v)}
        className={cn('flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left outline-none transition-colors motion-reduce:transition-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring', collapsed && 'justify-center')}
      >
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-foreground ring-1 ring-border">
          {current.initials}
        </span>
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-sm font-medium">
                <span className="truncate">{current.label}</span>
                <span className="shrink-0 rounded border border-warning-border px-1 text-[9px] tracking-wide text-warning uppercase">demo</span>
              </span>
              <span className="block truncate text-xs text-muted-foreground">Vista de demostración</span>
            </span>
            <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </>
        )}
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Vista de demostración"
          // Con el dock EXPANDIDO y ocupado (no se puede minimizar) el menú sube por encima de él: `--dock-clearance` lo publica AiDock.
          style={placement === 'side' ? { bottom: 'var(--dock-clearance, 0px)' } : undefined}
          className={cn(
            'glass-popover animate-in fade-in absolute z-40 w-64 rounded-xl p-1.5 duration-150 motion-reduce:animate-none',
            placement === 'side' ? 'left-full ml-2' : 'right-0 bottom-full left-0 mb-2 w-auto',
          )}
        >
          {DEMO_VIEW_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              role="menuitemradio"
              aria-checked={view === id}
              tabIndex={view === id ? 0 : -1}
              onClick={() => {
                setView(id)
                setOpen(false)
                buttonRef.current?.focus()
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="grid size-4 place-items-center">{view === id && <Check aria-hidden="true" className="size-4" />}</span>
              {DEMO_VIEWS[id].menuLabel}
            </button>
          ))}
          <p className="mt-1 border-t border-border px-2 pt-1.5 pb-0.5 text-[11px] text-muted-foreground">{DEMO_DISCLAIMER}</p>
        </div>
      )}
    </div>
  )
}
