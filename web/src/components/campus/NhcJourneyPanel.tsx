import { useEffect, useRef } from 'react'
import { Pause, Play, RotateCcw, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { BUILDING_BY_NUMBER } from '@/lib/campusBuildings'
import type { ControllerState, JourneyController } from '@/lib/campus/journeyController'
import type { Leg } from '@/lib/campus/campusRouting'
import type { Stage } from '@/lib/campus/journeyStages'
import { formatDate } from '@/lib/patientJourney'
import { cn } from '@/lib/utils'

const nf = new Intl.NumberFormat('es-ES')
const PANEL = 'pointer-events-auto flex w-[min(23rem,calc(100vw-1rem))] flex-col gap-2 rounded-xl border border-border bg-card/95 p-2 text-card-foreground backdrop-blur-md'

function legNote(leg: Leg | null): string | null {
  if (!leg) return null
  if (leg.status === 'no-access') return `Tramo sin camino verificable: ${leg.missing.join(' y ')} no tiene acceso cartografiado.`
  if (leg.status === 'no-path') return 'Tramo sin camino verificable en la red peatonal.'
  if (leg.status === 'ok' && leg.accessMeters > 0) return `${nf.format(Math.round(leg.meters))} m · incluye ${nf.format(Math.round(leg.accessMeters))} m de acceso no cartografiado (discontinuo).`
  if (leg.status === 'ok') return `${nf.format(Math.round(leg.meters))} m por caminos de OpenStreetMap.`
  return 'Mismo edificio que la etapa anterior.'
}

function StageItem({ stage, leg, active, selected, onSelect }: { stage: Stage; leg: Leg | null; active: boolean; selected: boolean; onSelect: () => void }) {
  const building = stage.building ? BUILDING_BY_NUMBER.get(stage.building) : null
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={active ? 'step' : undefined}
        aria-pressed={selected}
        className={cn(
          'flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-xs outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring',
          (active || selected) && 'bg-primary/10 ring-1 ring-primary/40',
        )}
      >
        <span className={cn('mt-0.5 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[10px] font-bold text-primary-foreground tabular-nums', stage.building ? 'bg-primary' : 'bg-muted-foreground')}>{stage.order}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">
            {stage.building ? (building?.label ?? stage.building) : 'Ubicación no determinada'}
          </span>
          <span className="block text-muted-foreground">
            {stage.label} · {formatDate(stage.day)}
            {stage.time ? ` · ${stage.time}` : ''}
            {stage.count > 1 ? ` · ${stage.count} prestaciones` : ''}
          </span>
          {stage.orderUncertain && <span className="block text-warning">Orden respecto a la anterior no determinable (misma hora o sin hora).</span>}
          {stage.tentative && <span className="block text-warning">Asignación de edificio dudosa, pendiente de verificar.</span>}
          {selected && (
            <span className="mt-1 block text-muted-foreground">
              {stage.reason ?? legNote(leg) ?? 'Primera etapa con ubicación.'}
            </span>
          )}
          {!selected && leg && (leg.status === 'no-access' || leg.status === 'no-path') && <span className="block text-destructive">Tramo sin camino verificable.</span>}
        </span>
      </button>
    </li>
  )
}

/** Buscador NHC y reproducción del recorrido. El NHC no se escribe en la URL ni en logs; solo va a `/api/patients/{nhc}`. */
export function NhcJourneyPanel({ state, controller }: { state: ControllerState; controller: JourneyController }) {
  const { search, play, frame, selected } = state
  const activeRef = useRef<HTMLDivElement>(null)
  const active = frame ? frame.active : null

  useEffect(() => {
    if (active === null) return
    activeRef.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const ready = search.status === 'ready' ? search : null
  const located = ready ? ready.info.stages.filter((s) => s.building !== null).length : 0
  const broken = ready ? ready.legs.filter((l) => l && (l.status === 'no-access' || l.status === 'no-path')).length : 0
  const canPlay = Boolean(ready) && located > 0

  return (
    <div className={cn(PANEL, 'max-h-[calc(100%-1rem)]')}>
      <form
        role="search"
        aria-label="Buscar paciente por NHC"
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          void controller.search()
        }}
      >
        <label htmlFor="nhc-search-input" className="sr-only">NHC del paciente</label>
        <Input
          id="nhc-search-input"
          value={state.query}
          onChange={(e) => controller.setQuery(e.target.value)}
          placeholder="NHC del paciente"
          autoComplete="off"
          spellCheck={false}
          aria-describedby="nhc-search-status"
          aria-invalid={search.status === 'invalid' || undefined}
        />
        <Button type="submit" size="lg" disabled={search.status === 'loading'}>
          <Search aria-hidden="true" />
          Buscar
        </Button>
        {(state.query || search.status !== 'idle') && (
          <Button type="button" variant="ghost" size="icon-lg" aria-label="Limpiar búsqueda y quitar la ruta" onClick={() => controller.clear()}>
            <X aria-hidden="true" />
          </Button>
        )}
      </form>

      <div id="nhc-search-status" role="status" aria-live="polite" className="px-1 text-xs">
        {search.status === 'idle' && <span className="text-muted-foreground">Busca un NHC para ver su recorrido por el campus.</span>}
        {search.status === 'loading' && <span className="text-muted-foreground">Cargando recorrido…</span>}
        {(search.status === 'invalid' || search.status === 'not_found' || search.status === 'empty') && <span className="text-warning">{search.message}</span>}
        {search.status === 'error' && <span className="text-destructive">No se pudo cargar el recorrido: {search.message}</span>}
        {ready && (
          <span className="text-muted-foreground">
            {nf.format(ready.info.stages.length)} etapas · {nf.format(located)} en el mapa
            {ready.info.stages.length - located > 0 && ` · ${nf.format(ready.info.stages.length - located)} sin ubicación determinada`}
            {broken > 0 && ` · ${nf.format(broken)} tramos sin camino verificable`}
            {ready.info.undated > 0 && ` · ${nf.format(ready.info.undated)} prestaciones sin fecha (fuera del recorrido)`}
            {ready.info.cancelled > 0 && ` · ${nf.format(ready.info.cancelled)} anuladas (no se dibujan)`}
            {ready.info.truncated && ' · lista recortada por el servidor'}
            {ready.synthetic && ' · datos sintéticos'}
          </span>
        )}
      </div>

      {ready && (
        <>
          <div className="flex flex-wrap items-center gap-1">
            {play === 'playing' ? (
              <Button type="button" size="sm" variant="outline" onClick={() => controller.pause()}>
                <Pause aria-hidden="true" />
                Pausa
              </Button>
            ) : play === 'paused' ? (
              <Button type="button" size="sm" variant="outline" onClick={() => controller.resume()}>
                <Play aria-hidden="true" />
                Reanudar
              </Button>
            ) : (
              <Button type="button" size="sm" disabled={!canPlay} onClick={() => controller.play()}>
                <Play aria-hidden="true" />
                Play
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" disabled={play === 'idle'} onClick={() => controller.reset()}>
              <RotateCcw aria-hidden="true" />
              Reiniciar
            </Button>
            <span className="text-[11px] text-muted-foreground">
              {!canPlay
                ? 'Ninguna etapa tiene ubicación: no hay recorrido que reproducir.'
                : frame
                  ? `Etapa ${frame.active + 1} de ${ready.info.stages.length}${state.reducedMotion ? ' · sin animación (movimiento reducido)' : ''}`
                  : 'Recorrido completo'}
            </span>
          </div>
          <p className="px-1 text-[11px] text-muted-foreground">
            Ruta calculada en el navegador sobre caminos de OpenStreetMap (© colaboradores, ODbL), de entrada a entrada. Discontinuo: acceso sin cartografiar u orden incierto.
          </p>
          <div ref={activeRef} className="min-h-0 overflow-y-auto overscroll-contain">
            <ol aria-label="Etapas del recorrido en orden cronológico" className="flex flex-col gap-0.5">
              {ready.info.stages.map((stage, i) => (
                <StageItem
                  key={stage.order}
                  stage={stage}
                  leg={ready.legs[i]}
                  active={active === i}
                  selected={selected === i && active === null}
                  onSelect={() => controller.select(selected === i ? null : i)}
                />
              ))}
            </ol>
          </div>
        </>
      )}
    </div>
  )
}
