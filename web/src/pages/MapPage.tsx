import { useState } from 'react'
import { MapOverlayControls } from '@/components/MapOverlayControls'
import type { GeoLayerKey, GeoLayerVisibility, GeoTheme } from '@/components/geoPalette'
import LazyCampusMap from '@/components/campus/LazyCampusMap'
import { NhcJourneyPanel } from '@/components/campus/NhcJourneyPanel'
import { useCampusJourney } from '@/components/campus/useCampusJourney'
import { DEFAULT_STYLE_BY_THEME, styleById } from '@/lib/mapStyles'
import { CAMPUS_BUILDINGS, CAMPUS_GEOJSON } from '@/lib/campusBuildings'

// Solo marcadores de edificio: sin polígonos, líneas ni puntos de datos. La ruta del paciente es una capa aparte.
const MAP_LAYERS: GeoLayerVisibility = { areas: false, lines: false, points: false, markers: true }
const LAYER_KEYS: GeoLayerKey[] = ['markers']

/**
 * Vista inmersiva (ruta `immersive`): el mapa llena la región principal; el título lo da la cabecera del shell. Tema, calles
 * y capas son controles flotantes independientes. La atribución del proveedor es la del propio mapa (arriba a la izquierda,
 * siempre visible y lejos del AI Dock); sin calles no hay atribución de proveedor porque no se usa ninguno.
 * El buscador NHC carga el recorrido desde la API propia y lo dibuja sobre la red peatonal local (sin servicios externos).
 */
export default function MapPage() {
  const [theme, setTheme] = useState<GeoTheme>('light')
  const [streets, setStreets] = useState(true)
  const [layers, setLayers] = useState<GeoLayerVisibility>(MAP_LAYERS)
  const { controller, state } = useCampusJourney()

  return (
    <div className="relative h-full">
      <LazyCampusMap
        bare
        data={CAMPUS_GEOJSON}
        markers={CAMPUS_BUILDINGS}
        reveal={false}
        maxFitZoom={17}
        theme={theme}
        layers={layers}
        styleUrl={streets ? styleById(DEFAULT_STYLE_BY_THEME[theme]).url : undefined}
        attributionPosition="top-left"
        height="100%"
        journey={state}
        onSelectStage={(i) => controller.select(i)}
      />
      <MapOverlayControls
        layers={layers}
        layerKeys={LAYER_KEYS}
        onLayers={setLayers}
        theme={theme}
        onTheme={setTheme}
        streets={streets}
        onStreets={setStreets}
        badge="Campus Vall d'Hebron"
      />
      <div className="pointer-events-none absolute top-12 bottom-2 left-2 z-10 flex flex-col sm:top-10">
        <NhcJourneyPanel state={state} controller={controller} />
      </div>
    </div>
  )
}
