import { useEffect, useState } from 'react'
import { Marker, Popup } from 'react-map-gl/maplibre'
import { Building2, Radio, TriangleAlert, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { MARKER_COLORS } from './geoPalette'
import { staggerStep } from './geoReveal'
import type { GeoTheme } from './geoPalette'

export type GeoMarker = {
  id: string
  lng: number
  lat: number
  /** Nombre completo: es el nombre accesible del botón y el título de la tarjeta. */
  label: string
  kind: keyof typeof MARKER_COLORS
  detail?: string
  value?: string
  /** Texto corto visible en lugar del icono (p. ej. el número de edificio «10» o un código «1A»). */
  badge?: string
  /** `code`: etiqueta que no es un número oficial de edificio (se dibuja con borde discontinuo y esquinas cuadradas). */
  badgeVariant?: 'number' | 'code'
}

const ICONS: Record<GeoMarker['kind'], LucideIcon> = { hub: Building2, sensor: Radio, alert: TriangleAlert }

/**
 * Marcadores con icono, selección y tarjeta informativa (DOM, vía `Marker`/`Popup` de react-map-gl: sin dependencias nuevas).
 * Pensado para decenas de puntos; con miles usa una capa `circle`/`symbol` (ver docs/recipes/maps.md). Escape cierra la tarjeta.
 */
/** Aparición escalonada de los marcadores (la decide `useGeoReveal`); `null` = sin animación. */
export type MarkerReveal = { started: boolean; startMs: number; stepMs: number; durationMs: number }

export function GeoMarkers({ markers, theme, reveal }: { markers: readonly GeoMarker[]; theme: GeoTheme; reveal?: MarkerReveal | null }) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = markers.find((m) => m.id === selectedId) ?? null

  useEffect(() => {
    if (!selected) return
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setSelectedId(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])

  return (
    <>
      {markers.map((m, index) => {
        const Icon = ICONS[m.kind]
        const color = MARKER_COLORS[m.kind]
        const active = m.id === selectedId
        return (
          <Marker key={m.id} longitude={m.lng} latitude={m.lat} anchor="center">
            <button
              type="button"
              aria-label={m.label}
              aria-pressed={active}
              onClick={(e) => {
                e.stopPropagation()
                setSelectedId(active ? null : m.id)
              }}
              style={{
                ...(reveal && !reveal.started ? { opacity: 0 } : null),
                ...(reveal?.started ? { animationDelay: `${reveal.startMs + staggerStep(index, markers.length) * reveal.stepMs}ms`, animationDuration: `${reveal.durationMs}ms` } : null),
                color,
                boxShadow: `0 0 ${active ? 22 : 12}px ${theme === 'dark' ? color : color + '88'}`, borderColor: color,
              }}
              title={m.badge ? m.label : undefined}
              className={`${reveal?.started ? 'geo-marker-reveal ' : ''}group relative grid place-items-center border bg-white/95 outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${active ? 'scale-125' : 'hover:scale-110'} ${
                m.badge
                  ? `h-7 min-w-7 px-1.5 text-xs leading-none font-bold tabular-nums ${m.badgeVariant === 'code' ? 'rounded-md border-2 border-dashed' : 'rounded-full border-2'}`
                  : 'size-8 rounded-full'
              }`}
            >
              {m.badge ? <span aria-hidden="true">{m.badge}</span> : <Icon aria-hidden="true" className="size-4" />}
              {m.badge && (
                // Nombre completo visible también con teclado (al enfocar), no solo al pasar el ratón.
                <span aria-hidden="true" className="pointer-events-none absolute bottom-full left-1/2 mb-1.5 hidden -translate-x-1/2 rounded-md bg-foreground px-2 py-1 text-[11px] font-medium whitespace-nowrap text-background group-focus-visible:block">
                  {m.label}
                </span>
              )}
            </button>
          </Marker>
        )
      })}
      {selected && (
        <Popup
          longitude={selected.lng}
          latitude={selected.lat}
          anchor="bottom"
          offset={22}
          closeButton={false}
          closeOnClick
          onClose={() => setSelectedId(null)}
          className="geo-popup"
          maxWidth="16rem"
        >
          <div className="flex items-start gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold">{selected.label}</p>
              {selected.value && <p className="mt-0.5 text-sm" style={{ color: MARKER_COLORS[selected.kind] }}>{selected.value}</p>}
              {selected.detail && <p className="mt-1 text-xs text-muted-foreground">{selected.detail}</p>}
            </div>
            <button type="button" aria-label="Cerrar tarjeta" onClick={() => setSelectedId(null)} className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <X aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        </Popup>
      )}
    </>
  )
}
