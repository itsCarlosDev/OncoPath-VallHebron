import { useEffect, useId, useRef } from 'react'
import type { RefObject } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Props = {
  visible: boolean
  title: string
  body: string
  /** Texto de la acción principal (omitir = solo informa). */
  actionLabel?: string
  onAction?: () => void
  onClose: () => void
  closeLabel?: string
  /** Elemento al que señala: recibe `aria-describedby` mientras el bocadillo está visible y recupera el foco si este estaba dentro. */
  targetRef?: RefObject<HTMLElement | null>
  /** Posición. Va dentro de un contenedor posicionado (`relative`/`fixed`): `className` lo ancla junto al objetivo. */
  className?: string
  /** Dónde cae la flecha respecto al bocadillo (por defecto: bajo el borde derecho, hacia abajo). */
  arrow?: 'start' | 'center' | 'end'
}

const ARROW: Record<NonNullable<Props['arrow']>, string> = { start: 'left-5', center: 'left-1/2 -translate-x-1/2', end: 'right-5' }

/**
 * Bocadillo de descubrimiento (coachmark) reutilizable. NO roba el foco al aparecer, no intercepta clics fuera de sí mismo
 * (el contenedor es transparente a punteros) y se anima una sola vez, brevemente (nada con `prefers-reduced-motion`).
 * La política de cuándo mostrarlo vive en `useCoachmark`/`coachmarkPolicy`; el texto, en `coachmarks.ts`.
 */
export function FeatureCoachmark({ visible, title, body, actionLabel, onAction, onClose, closeLabel = 'Cerrar consejo', targetRef, className, arrow = 'end' }: Props) {
  const id = useId()
  const ref = useRef<HTMLElement>(null)

  useEffect(() => {
    const target = targetRef?.current
    if (!visible || !target) return
    target.setAttribute('aria-describedby', id)
    return () => target.removeAttribute('aria-describedby')
  }, [visible, targetRef, id])

  if (!visible) return null

  // Si el foco estaba dentro del bocadillo (X o acción), al cerrarlo vuelve al objetivo: sin foco perdido.
  const close = () => {
    const hadFocus = ref.current?.contains(document.activeElement)
    onClose()
    if (hadFocus) requestAnimationFrame(() => targetRef?.current?.focus())
  }

  return (
    <aside
      ref={ref}
      id={id}
      role="note"
      aria-label="Consejo"
      data-coachmark
      className={cn('pointer-events-none absolute z-10 w-[min(17rem,calc(100vw-1.5rem))]', className)}
    >
      <div className="animate-in fade-in slide-in-from-bottom-2 pointer-events-auto relative rounded-2xl border border-primary/30 bg-card/95 p-3 pr-9 text-foreground shadow-[0_8px_40px_-12px_rgba(15,23,42,0.25)] backdrop-blur-xl duration-200 motion-reduce:animate-none">
        <p className="text-sm font-semibold">{title}</p>
        <p className="mt-1 text-xs leading-snug text-muted-foreground">{body}</p>
        {actionLabel && onAction && (
          <Button size="sm" variant="outline" className="mt-2.5 border-primary/40 bg-primary/10 text-primary-strong hover:bg-primary/20" onClick={onAction}>
            {actionLabel}
          </Button>
        )}
        <button
          type="button"
          onClick={close}
          aria-label={closeLabel}
          className="absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
        <span aria-hidden="true" className={cn('absolute -bottom-1.5 size-3 rotate-45 border-r border-b border-primary/30 bg-card', ARROW[arrow])} />
      </div>
    </aside>
  )
}
