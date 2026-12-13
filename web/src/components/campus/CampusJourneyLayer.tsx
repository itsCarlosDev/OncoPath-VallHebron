import { useMemo } from 'react'
import { Layer, Marker, Source } from 'react-map-gl/maplibre'
import { BUILDING_BY_NUMBER } from '@/lib/campusBuildings'
import { visibleRoute } from '@/lib/campus/journeyController'
import type { ControllerState } from '@/lib/campus/journeyController'
import { cn } from '@/lib/utils'

/** Color de la ruta: distinto de los marcadores de edificio (azul) y de la paleta de calles. */
export const ROUTE_COLOR = '#0e7490'

type Props = { state: ControllerState; onSelect: (index: number) => void }

/** Ruta del paciente y etiquetas de etapa sobre cada edificio (dentro del mapa; no cambia el encuadre). */
export default function CampusJourneyLayer({ state, onSelect }: Props) {
  const route = useMemo(() => visibleRoute(state), [state])
  const ready = state.search.status === 'ready' ? state.search : null

  // Etapas por edificio, solo las ya alcanzadas durante la reproducción.
  const byBuilding = useMemo(() => {
    const out = new Map<string, number[]>()
    if (!ready) return out
    ready.info.stages.forEach((s, i) => {
      if (s.building === null || (state.frame && i > state.frame.active)) return
      out.set(s.building, [...(out.get(s.building) ?? []), i])
    })
    return out
  }, [ready, state.frame])
  const highlight = state.frame ? state.frame.active : state.selected

  if (!ready) return null
  return (
    <>
      <Source id="campus-route" type="geojson" data={route}>
        <Layer id="campus-route-casing" type="line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': '#ffffff', 'line-width': ['case', ['to-boolean', ['get', 'active']], 10, 7], 'line-opacity': 0.9 }} />
        <Layer
          id="campus-route-path"
          type="line"
          filter={['all', ['==', ['get', 'kind'], 'path'], ['!', ['to-boolean', ['get', 'uncertain']]]]}
          layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          paint={{ 'line-color': ROUTE_COLOR, 'line-width': ['case', ['to-boolean', ['get', 'active']], 6, 4] }}
        />
        {/* Discontinuo: acceso puerta -> red no cartografiado, o tramo cuyo orden respecto al anterior es incierto. */}
        <Layer
          id="campus-route-dashed"
          type="line"
          filter={['any', ['==', ['get', 'kind'], 'access'], ['to-boolean', ['get', 'uncertain']]]}
          layout={{ 'line-cap': 'butt', 'line-join': 'round' }}
          paint={{ 'line-color': ROUTE_COLOR, 'line-width': ['case', ['to-boolean', ['get', 'active']], 5, 3], 'line-dasharray': [1.5, 1.5] }}
        />
      </Source>
      {[...byBuilding].map(([number, indices]) => {
        const building = BUILDING_BY_NUMBER.get(number)
        if (!building) return null
        const orders = indices.map((i) => ready.info.stages[i].order)
        const shown = orders.length > 4 ? `${orders.slice(0, 3).join('·')}·+${orders.length - 3}` : orders.join('·')
        const active = highlight !== null && indices.includes(highlight)
        return (
          <Marker key={number} longitude={building.lng} latitude={building.lat} anchor="bottom" offset={[0, -18]}>
            <button
              type="button"
              aria-label={`Etapas ${orders.join(', ')} en ${building.label}`}
              aria-pressed={active}
              onClick={(e) => {
                e.stopPropagation()
                onSelect(indices[indices.length - 1])
              }}
              className={cn(
                'rounded-full border-2 border-white px-1.5 py-0.5 text-[10px] leading-none font-bold text-white tabular-nums shadow outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active && 'scale-125 ring-2 ring-ring',
              )}
              style={{ background: ROUTE_COLOR }}
            >
              {shown}
            </button>
          </Marker>
        )
      })}
    </>
  )
}
