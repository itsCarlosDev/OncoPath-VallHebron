import { GEO_PALETTE, MARKER_COLORS } from './geoPalette'
import type { GeoLayerKey, GeoLayerVisibility, GeoTheme } from './geoPalette'
import { cn } from '@/lib/utils'

type Item = { key: GeoLayerKey; label: string }
const DEFAULT_ITEMS: Item[] = [
  { key: 'areas', label: 'Polígonos (áreas)' },
  { key: 'lines', label: 'Línea (ruta)' },
  { key: 'points', label: 'Puntos' },
  { key: 'markers', label: 'Marcadores' },
]

function Swatch({ layer, theme }: { layer: GeoLayerKey; theme: GeoTheme }) {
  const c = GEO_PALETTE[theme]
  if (layer === 'areas')
    return <span aria-hidden="true" className="inline-block h-3 w-5 rounded-sm border" style={{ background: c.area + '55', borderColor: c.area }} />
  if (layer === 'lines') return <span aria-hidden="true" className="inline-block h-1 w-5 rounded-full" style={{ background: c.line }} />
  if (layer === 'markers')
    return (
      <span aria-hidden="true" className="inline-flex gap-0.5">
        {Object.values(MARKER_COLORS).map((color) => (
          <span key={color} className="inline-block size-3 rounded-full border bg-white" style={{ borderColor: color, boxShadow: `0 0 5px ${color}` }} />
        ))}
      </span>
    )
  return (
    <span aria-hidden="true" className="inline-flex gap-0.5">
      <span className="inline-block size-3 rounded-full border" style={{ background: c.point, borderColor: c.stroke }} />
      <span className="inline-block size-3 rounded-full border" style={{ background: c.pointNew, borderColor: c.stroke }} />
    </span>
  )
}

/** Leyenda de las capas de datos. Cada entrada es un interruptor: oculta o recupera ese tipo de capa. */
export function MapLegend({ theme, layers, onChange, items = DEFAULT_ITEMS, className }: { theme: GeoTheme; layers: GeoLayerVisibility; onChange: (next: GeoLayerVisibility) => void; items?: Item[]; className?: string }) {
  return (
    <ul aria-label="Leyenda de capas de datos" className={cn('flex flex-wrap gap-2', className)}>
      {items.map(({ key, label }) => (
        <li key={key}>
          <button
            type="button"
            aria-pressed={layers[key]}
            onClick={() => onChange({ ...layers, [key]: !layers[key] })}
            className={cn(
              'inline-flex h-8 items-center gap-2 rounded-lg border px-2.5 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
              layers[key] ? 'bg-accent/50 text-foreground' : 'text-muted-foreground line-through opacity-70 hover:opacity-100',
            )}
          >
            <Swatch layer={key} theme={theme} />
            {label}
            <span className="sr-only">{layers[key] ? ' (visible, pulsa para ocultar)' : ' (oculta, pulsa para mostrar)'}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
