import { Suspense, lazy } from 'react'
import type { ComponentProps } from 'react'
import { Skeleton } from '@/components/ui/skeleton'

// Igual que LazyGeoMap: MapLibre y la capa de la ruta solo se descargan al mostrar el mapa.
const CampusMap = lazy(() => import('./CampusMap'))

export default function LazyCampusMap(props: ComponentProps<typeof CampusMap>) {
  return (
    <Suspense
      fallback={
        <div role="status" aria-live="polite" aria-busy="true" className="relative w-full overflow-hidden" style={{ height: props.height ?? 420 }}>
          <span className="sr-only">Cargando mapa…</span>
          <Skeleton className="h-full w-full rounded-none" />
        </div>
      }
    >
      <CampusMap {...props} />
    </Suspense>
  )
}
