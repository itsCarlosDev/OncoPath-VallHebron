import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Layers, Play, Route } from 'lucide-react'
import { MapLegend } from './MapLegend'
import { NO_LAYERS } from './geoPalette'
import type { GeoLayerKey, GeoLayerVisibility, GeoTheme } from './geoPalette'
import { cn } from '@/lib/utils'

const BAR = 'border border-border bg-white/85 text-foreground backdrop-blur-md'
const BTN =
  'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-foreground/10'

type Props = {
  layers: GeoLayerVisibility
  onLayers: (next: GeoLayerVisibility) => void
  /** Qué capas ofrece el selector. */
  layerKeys?: GeoLayerKey[]
  theme?: GeoTheme
  onTheme?: (theme: GeoTheme) => void
  streets?: boolean
  onStreets?: (next: boolean) => void
  /** Etiqueta pequeña (p. ej. «Datos sintéticos»). */
  badge?: string
  /** Si se indica, añade «Reproducir animación» (vuelve a ejecutar la aparición de los datos). */
  onReplay?: () => void
  /** Fila extra bajo la barra (p. ej. selector de conjunto de datos de una demo). */
  extra?: ReactNode
  className?: string
}

/**
 * Controles flotantes y compactos para superponer a un mapa (esquina superior derecha): tema, calles y capas. Las capas se
 * despliegan bajo demanda (leyenda con interruptores). El contenedor no captura clics fuera de sus controles. En pantallas
 * estrechas la barra baja para no tapar la atribución del mapa, arriba a la izquierda.
 */
export function MapOverlayControls({ layers, onLayers, layerKeys, theme, onTheme, streets, onStreets, badge, onReplay, extra, className }: Props) {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation() // el Escape del dock no debe actuar a la vez
      setOpen(false)
      buttonRef.current?.focus()
    }
    const onDown = (event: PointerEvent) => {
      const t = event.target as Node
      if (!panelRef.current?.contains(t) && !buttonRef.current?.contains(t)) setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  const keys = layerKeys ?? (Object.keys(layers) as GeoLayerKey[])
  const allHidden = keys.every((k) => !layers[k])
  const items = [
    { key: 'areas', label: 'Polígonos' },
    { key: 'lines', label: 'Líneas' },
    { key: 'points', label: 'Puntos' },
    { key: 'markers', label: 'Marcadores' },
  ].filter((i) => keys.includes(i.key as GeoLayerKey)) as { key: GeoLayerKey; label: string }[]

  const toggleAll = () => {
    if (allHidden) onLayers({ ...layers, ...Object.fromEntries(keys.map((k) => [k, true])) })
    else onLayers({ ...layers, ...Object.fromEntries(keys.map((k) => [k, NO_LAYERS[k]])) })
  }

  return (
    <div className={cn('pointer-events-none absolute top-9 right-2 z-10 flex max-w-[calc(100%-1rem)] sm:top-2 flex-col items-end gap-2', className)}>
      <div className={cn('pointer-events-auto flex flex-wrap items-center justify-end gap-0.5 rounded-xl p-1', BAR)}>
        {badge && <span className="px-2 text-[10px] tracking-wide text-warning uppercase">{badge}</span>}
        {theme && onTheme && (
          <div role="group" aria-label="Base del mapa" className="flex">
            <button type="button" className={BTN} aria-pressed={theme === 'light'} onClick={() => onTheme('light')}>
              Base clara
            </button>
            <button type="button" className={BTN} aria-pressed={theme === 'dark'} onClick={() => onTheme('dark')}>
              Base oscura
            </button>
          </div>
        )}
        {onStreets && (
          <button type="button" className={BTN} aria-pressed={streets} onClick={() => onStreets(!streets)} title="Mostrar calles (necesita conexión)">
            <Route aria-hidden="true" className="size-3.5" />
            Calles
          </button>
        )}
        {onReplay && (
          <button type="button" className={BTN} onClick={onReplay}>
            <Play aria-hidden="true" className="size-3.5" />
            Reproducir animación
          </button>
        )}
        <button ref={buttonRef} type="button" className={BTN} aria-expanded={open} aria-controls="map-layers-panel" onClick={() => setOpen((v) => !v)}>
          <Layers aria-hidden="true" className="size-3.5" />
          Capas
        </button>
      </div>
      {extra && <div className={cn('pointer-events-auto flex flex-wrap items-center justify-end gap-0.5 rounded-xl p-1', BAR)}>{extra}</div>}
      {onStreets && !streets && (
        <p role="status" className={cn('pointer-events-auto rounded-lg px-2.5 py-1 text-[11px] text-muted-foreground', BAR)}>
          Sin calles: solo datos de demostración
        </p>
      )}
      {open && (
        <div id="map-layers-panel" ref={panelRef} role="group" aria-label="Capas de demostración" className={cn('pointer-events-auto flex flex-col gap-2 rounded-xl p-2', BAR)}>
          <p className="px-1 text-[11px] text-muted-foreground">Datos sintéticos de demostración</p>
          <MapLegend theme={theme ?? 'light'} layers={layers} onChange={onLayers} items={items} className="flex-col" />
          <button type="button" className={cn(BTN, 'justify-center border border-border')} onClick={toggleAll}>
            {allHidden ? 'Mostrar todas' : 'Ocultar todas (mapa limpio)'}
          </button>
        </div>
      )}
    </div>
  )
}
