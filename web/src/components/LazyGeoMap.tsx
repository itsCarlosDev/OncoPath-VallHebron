import { Suspense, lazy } from 'react'
import type { ComponentProps } from 'react'
import { Skeleton } from '@/components/ui/skeleton'

// MapLibre pesa ~450 kB gzip (con su worker): se carga solo cuando se muestra un mapa.
// Usa siempre este componente desde la app; no importes GeoMap directamente.
const GeoMap = lazy(() => import('./GeoMap'))

export default function LazyGeoMap(props: ComponentProps<typeof GeoMap>) {
  const height = props.height ?? 420

  return (
    <Suspense
      fallback={
        <div
          role="status"
          aria-live="polite"
          aria-busy="true"
          className={props.bare ? 'relative w-full overflow-hidden' : 'relative w-full overflow-hidden rounded-xl border'}
          style={{ height }}
        >
          <span className="sr-only">Cargando mapa…</span>
          <Skeleton className="h-full w-full rounded-none" />
        </div>
      }
    >
      <GeoMap {...props} />
    </Suspense>
  )
}
