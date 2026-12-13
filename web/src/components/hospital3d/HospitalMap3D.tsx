import { Suspense, lazy, useMemo, useState } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/state-panel'
import { detectWebGL } from '@/components/world3d/webgl'
import { NhcJourneyPanel } from '@/components/campus/NhcJourneyPanel'
import { useCampusJourney } from '@/components/campus/useCampusJourney'
import { CampusModeToggle, FutureCampusCard } from './FutureCampusCard'
import type { CampusMode } from './futureCampus'
import { JourneyStatusCard } from './JourneyStatusCard'

const HospitalViewer = lazy(() => import('./HospitalViewer'))

export function HospitalMap3D() {
  const webgl = useMemo(() => detectWebGL(), [])
  // Mismo controlador que el mapa 2D: búsqueda por NHC en la API propia, etapas, tramos y reloj de reproducción.
  const { controller, state } = useCampusJourney()
  // Escenario del campus: el actual (AS-IS) por defecto; el futuro (TO-BE) añade el nuevo edificio ambulatorio como capa aparte.
  const [mode, setMode] = useState<CampusMode>('as-is')
  if (!webgl) return <EmptyState title="Vista 3D no disponible" message="Este navegador o dispositivo no tiene WebGL activado." />

  return (
    <div className="space-y-2">
      <div className="relative h-[min(75dvh,48rem)] min-h-80 overflow-hidden rounded-xl border bg-card">
        <Suspense fallback={<Skeleton className="size-full rounded-none" />}>
          <HospitalViewer journey={controller} future={mode === 'to-be'} />
        </Suspense>
        <div className="pointer-events-none absolute top-14 bottom-2 left-2 z-10 flex flex-col">
          <NhcJourneyPanel state={state} controller={controller} />
        </div>
        {/* Termina por encima de la ficha de etapa (abajo a la derecha) para no solaparse con ella. */}
        <div className="pointer-events-none absolute top-2 right-14 z-10 flex max-h-[calc(100%-16rem)] flex-col items-end gap-2 overflow-y-auto">
          <CampusModeToggle mode={mode} onMode={setMode} />
          {mode === 'to-be' && <FutureCampusCard />}
        </div>
        <JourneyStatusCard state={state} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p>Arrastra para girar; botón derecho o dos dedos para desplazar; rueda o pellizco para acercar. Relieve, suelo, vegetación y fachadas son ilustrativos.</p>
        {import.meta.env.DEV && <a className="underline" href="/dev/world-builder?preset=vall-hebron">Editar campus</a>}
      </div>
    </div>
  )
}
