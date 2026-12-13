import { BUILDING_BY_NUMBER } from '@/lib/campusBuildings'
import type { ControllerState } from '@/lib/campus/journeyController'
import { formatDate } from '@/lib/patientJourney'
import { journeyProgress } from './journey3d'

/** Ficha discreta de la etapa en curso en el 3D. Solo muestra etapa, prestación, fecha y edificio inferido. */
export function JourneyStatusCard({ state }: { state: ControllerState }) {
  if (state.search.status !== 'ready') return null
  const { stages } = state.search.info
  const index = state.frame?.active ?? state.selected ?? null
  const stage = index === null ? null : stages[index]
  const leg = index === null ? null : state.search.legs[index]
  const building = stage?.building ? BUILDING_BY_NUMBER.get(stage.building) : null
  const progress = journeyProgress(state)
  const noPath = leg && (leg.status === 'no-path' || leg.status === 'no-access')

  return (
    <section
      aria-label="Etapa actual del recorrido 3D"
      className="pointer-events-auto absolute right-2 bottom-2 z-10 w-[min(17rem,calc(100%-1rem))] rounded-xl border border-border bg-white/92 p-2 text-xs text-foreground shadow-sm backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[#005eb8]">
          {stage ? `Etapa ${index! + 1} de ${stages.length}` : `${stages.length} etapas`}
        </span>
        <span className="text-muted-foreground tabular-nums">{Math.round(progress * 100)} %</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label="Progreso del recorrido">
        <div className="h-full bg-[#005eb8]" style={{ width: `${progress * 100}%` }} />
      </div>
      {stage ? (
        <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
          <dt className="text-muted-foreground">Prestación</dt>
          <dd className="font-medium">{stage.label}{stage.count > 1 ? ` (${stage.count})` : ''}</dd>
          <dt className="text-muted-foreground">Fecha</dt>
          <dd>{formatDate(stage.day)}{stage.time ? ` · ${stage.time}` : ' · hora no registrada'}</dd>
          <dt className="text-muted-foreground">Edificio</dt>
          <dd>
            {stage.building ? (building?.label ?? stage.building) : 'No determinado'}
            {stage.tentative && <span className="block text-warning">Asignación dudosa</span>}
          </dd>
        </dl>
      ) : (
        <p className="mt-1.5 text-muted-foreground">Pulsa Play para seguir al paciente (azul) por el campus.</p>
      )}
      {noPath && <p className="mt-1 text-destructive">Tramo sin camino verificable: no se anima el trayecto.</p>}
      {stage && !stage.building && <p className="mt-1 text-warning">{stage.reason ?? 'Ubicación no determinada'}: el personaje espera en la última ubicación conocida.</p>}
      <p className="mt-1.5 border-t pt-1 text-[10px] leading-snug text-muted-foreground">
        Reconstrucción espacial inferida (prestación → edificio → camino peatonal), no GPS. Velocidad y tamaño del personaje no son reales.
      </p>
    </section>
  )
}
