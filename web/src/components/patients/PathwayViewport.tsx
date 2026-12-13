import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent, ReactNode } from 'react'
import { Maximize2, Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { clampZoom, fitScale } from '@/lib/clinicalPathway'

const STEP = 1.25
/** Al abrir no se reduce por debajo de esto (el texto dejaría de leerse); «Ajustar» sí muestra el grafo entero. */
const READABLE = 0.5
const maxHeight = () => Math.min(window.innerHeight * 0.6, 512)

/** Ventana de altura acotada para un dibujo grande: zoom, ajuste a pantalla y desplazamiento (rueda, tacto, teclado o arrastre). */
export function PathwayViewport({ width, height, label, children }: { width: number; height: number; label: string; children: (scale: number) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)

  const fit = useCallback(() => {
    const el = box.current
    return el ? fitScale({ width, height }, { width: el.clientWidth - 16, height: maxHeight() - 16 }) : 1
  }, [width, height])

  // Encuadre inicial en cuanto la ventana es visible (en una pestaña oculta mide 0).
  useEffect(() => {
    const el = box.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === 0) return
      observer.disconnect()
      setScale(Math.max(fit(), READABLE))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [fit])

  // Ctrl/⌘ + rueda = zoom (también el gesto de pellizco del panel táctil). Sin esas teclas la rueda desplaza.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      setScale((s) => clampZoom(event.deltaY < 0 ? s * STEP : s / STEP))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const el = box.current
    if (!el || event.pointerType !== 'mouse' || event.button !== 0) return // el tacto ya desplaza de forma nativa
    drag.current = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop }
    el.setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const el = box.current
    if (!el || !drag.current) return
    el.scrollLeft = drag.current.left - (event.clientX - drag.current.x)
    el.scrollTop = drag.current.top - (event.clientY - drag.current.y)
  }
  const stop = () => { drag.current = null }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Zoom del grafo">
        <Button size="icon-sm" variant="outline" aria-label="Alejar" onClick={() => setScale((s) => clampZoom(s / STEP))}><Minus aria-hidden="true" /></Button>
        <span className="w-14 text-center text-xs tabular-nums" aria-live="polite">{Math.round(scale * 100)} %</span>
        <Button size="icon-sm" variant="outline" aria-label="Acercar" onClick={() => setScale((s) => clampZoom(s * STEP))}><Plus aria-hidden="true" /></Button>
        <Button size="sm" variant="outline" onClick={() => { setScale(fit()); box.current?.scrollTo({ left: 0, top: 0 }) }}><Maximize2 aria-hidden="true" /> Ajustar a pantalla</Button>
        <Button size="sm" variant="ghost" onClick={() => setScale(1)}>Tamaño real</Button>
      </div>
      <div
        ref={box}
        tabIndex={0}
        role="region"
        aria-label={`${label} (desplazable)`}
        data-pathway-viewport
        className="max-h-[min(60vh,32rem)] min-h-40 cursor-grab overflow-auto rounded-xl border bg-card/40 p-2 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
      >
        {children(scale)}
      </div>
    </div>
  )
}
