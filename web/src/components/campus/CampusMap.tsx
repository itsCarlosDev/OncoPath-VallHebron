import GeoMap from '@/components/GeoMap'
import type { ComponentProps } from 'react'
import CampusJourneyLayer from './CampusJourneyLayer'
import type { ControllerState } from '@/lib/campus/journeyController'

type Props = ComponentProps<typeof GeoMap> & { journey: ControllerState; onSelectStage: (index: number) => void }

/** Mapa del campus con la ruta del paciente. Se carga con `LazyCampusMap` (mismo chunk diferido que MapLibre). */
export default function CampusMap({ journey, onSelectStage, ...props }: Props) {
  return (
    <GeoMap {...props}>
      <CampusJourneyLayer state={journey} onSelect={onSelectStage} />
    </GeoMap>
  )
}
