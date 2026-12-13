import { PatientsApiError } from '../patientsApi.ts'
import type { PatientJourney } from '../patientsApi.ts'
import { journeyToStages } from './journeyStages.ts'
import type { JourneyStages, Stage } from './journeyStages.ts'
import { legFeatures, emptyRoute } from './campusRouting.ts'
import type { CampusGraph, Leg, RouteProps } from './campusRouting.ts'
import { frameAt, timingFor } from './playback.ts'
import type { Frame } from './playback.ts'
import type { FeatureCollection, LineString } from 'geojson'

/**
 * Estado del buscador NHC y de la reproducción del recorrido en el mapa, sin React (se prueba con `node --test`). La vista se
 * suscribe con `useSyncExternalStore`. Dependencias inyectadas: la petición (solo `/api/patients/{nhc}`), el reloj y la
 * preferencia de movimiento reducido.
 *
 * Privacidad: el NHC solo vive en el campo de búsqueda y en la petición a la API propia. No se escribe en la URL, ni en logs,
 * ni se pasa a la red de rutas (que solo recibe números de edificio).
 */

export type SearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'invalid'; message: string }
  | { status: 'not_found'; message: string }
  | { status: 'error'; message: string }
  | { status: 'empty'; message: string; info: JourneyStages }
  | { status: 'ready'; info: JourneyStages; legs: (Leg | null)[]; synthetic: boolean }

export type PlayStatus = 'idle' | 'playing' | 'paused' | 'done'

export type ControllerState = {
  query: string
  search: SearchState
  play: PlayStatus
  /** Etapa activa durante la reproducción, o `null` (sin reproducción). */
  frame: Frame | null
  selected: number | null
  reducedMotion: boolean
}

export type Clock = { now: () => number; request: (cb: () => void) => number; cancel: (id: number) => void }

export type Deps = {
  fetchJourney: (nhc: string, signal: AbortSignal) => Promise<PatientJourney>
  /** Red peatonal (se carga bajo demanda: es un JSON de ~150 kB). */
  graph: () => Promise<CampusGraph>
  clock: Clock
  reducedMotion: () => boolean
}

export const NHC_INPUT_RE = /^[0-9A-Fa-f]{1,128}$/

const INITIAL: ControllerState = { query: '', search: { status: 'idle' }, play: 'idle', frame: null, selected: null, reducedMotion: false }

/** Tramo que llega a cada etapa: desde la etapa anterior CON ubicación. `null` si la etapa no tiene ubicación o es la primera. */
export function stageLegs(stages: readonly Stage[], graph: CampusGraph): (Leg | null)[] {
  let prev: string | null = null
  return stages.map((s) => {
    if (s.building === null) return null
    const leg = prev === null ? null : graph.route(prev, s.building)
    prev = s.building
    return leg
  })
}

export class JourneyController {
  private state: ControllerState = INITIAL
  private readonly listeners = new Set<() => void>()
  private readonly deps: Deps
  private abort: AbortController | null = null
  private request = 0
  private frameId: number | null = null
  /** Tiempo reproducido acumulado antes de la última reanudación y momento de esa reanudación. */
  private elapsedBefore = 0
  private resumedAt = 0
  private attached = true

  constructor(deps: Deps) {
    this.deps = deps
    this.state = { ...INITIAL, reducedMotion: deps.reducedMotion() }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getState = (): ControllerState => this.state

  private set(patch: Partial<ControllerState>) {
    if (!this.attached) return
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l()
  }

  /** La vista se monta: vuelve a aceptar cambios (React StrictMode monta, desmonta y vuelve a montar). */
  attach() {
    this.attached = true
  }

  /** La vista se desmonta: cancela petición y animación y no vuelve a notificar. */
  detach() {
    this.cancelRun()
    this.abort?.abort()
    this.abort = null
    this.request++
    this.attached = false
  }

  setQuery(query: string) {
    this.set({ query })
  }

  /** Quita ruta, selección y animación (al limpiar o antes de una búsqueda nueva). */
  private dropJourney(search: SearchState) {
    this.cancelRun()
    this.abort?.abort()
    this.abort = null
    this.request++
    this.elapsedBefore = 0
    this.set({ search, play: 'idle', frame: null, selected: null })
  }

  clear() {
    this.dropJourney({ status: 'idle' })
    this.set({ query: '' })
  }

  async search(): Promise<void> {
    const key = this.state.query.trim()
    if (!key) return this.dropJourney({ status: 'invalid', message: 'Introduce un NHC para buscar.' })
    if (!NHC_INPUT_RE.test(key)) return this.dropJourney({ status: 'invalid', message: 'El NHC solo admite dígitos y letras A–F.' })
    this.dropJourney({ status: 'loading' })
    const id = this.request
    const controller = new AbortController()
    this.abort = controller
    try {
      const journey = await this.deps.fetchJourney(key, controller.signal)
      if (id !== this.request) return
      const info = journeyToStages(journey)
      if (info.stages.length === 0) {
        this.set({ search: { status: 'empty', message: 'Este paciente no tiene prestaciones con fecha que se puedan situar en el recorrido.', info } })
        return
      }
      let graph: CampusGraph
      try {
        graph = await this.deps.graph()
      } catch {
        if (id === this.request) this.set({ search: { status: 'error', message: 'No se pudo cargar la red de caminos del campus (recarga la página).' } })
        return
      }
      if (id !== this.request) return
      const legs = stageLegs(info.stages, graph)
      this.set({ search: { status: 'ready', info, legs, synthetic: journey.synthetic } })
    } catch (error) {
      if (id !== this.request || controller.signal.aborted) return
      if (error instanceof PatientsApiError && error.status === 404) this.set({ search: { status: 'not_found', message: 'No hay ningún paciente con ese NHC.' } })
      else if (error instanceof PatientsApiError && error.status === 422) this.set({ search: { status: 'invalid', message: 'El NHC no es válido.' } })
      else this.set({ search: { status: 'error', message: error instanceof PatientsApiError ? error.message : 'No se pudo cargar el recorrido.' } })
    } finally {
      if (this.abort === controller) this.abort = null
    }
  }

  private stageCount(): number {
    return this.state.search.status === 'ready' ? this.state.search.info.stages.length : 0
  }

  private cancelRun() {
    if (this.frameId !== null) this.deps.clock.cancel(this.frameId)
    this.frameId = null
  }

  private tick = () => {
    this.frameId = null
    if (this.state.play !== 'playing') return
    const elapsed = this.elapsedBefore + (this.deps.clock.now() - this.resumedAt)
    const frame = frameAt(elapsed, this.stageCount(), timingFor(this.stageCount(), this.state.reducedMotion))
    if (frame.done) {
      this.elapsedBefore = 0
      this.set({ play: 'done', frame: null, selected: null })
      return
    }
    this.set({ frame })
    this.frameId = this.deps.clock.request(this.tick)
  }

  /** Empieza desde el principio (también tras terminar). */
  play() {
    if (this.stageCount() === 0) return
    this.cancelRun()
    this.elapsedBefore = 0
    this.resumedAt = this.deps.clock.now()
    const reducedMotion = this.deps.reducedMotion()
    this.set({ play: 'playing', selected: null, reducedMotion, frame: frameAt(0, this.stageCount(), timingFor(this.stageCount(), reducedMotion)) })
    this.frameId = this.deps.clock.request(this.tick)
  }

  pause() {
    if (this.state.play !== 'playing') return
    this.cancelRun()
    this.elapsedBefore += this.deps.clock.now() - this.resumedAt
    this.set({ play: 'paused' })
  }

  resume() {
    if (this.state.play !== 'paused') return
    this.resumedAt = this.deps.clock.now()
    this.set({ play: 'playing' })
    this.frameId = this.deps.clock.request(this.tick)
  }

  /** Vuelve al recorrido completo, sin reproducción. */
  reset() {
    this.cancelRun()
    this.elapsedBefore = 0
    this.set({ play: 'idle', frame: null })
  }

  select(index: number | null) {
    if (index !== null && (index < 0 || index >= this.stageCount())) return
    if (this.state.play === 'playing' || this.state.play === 'paused') return
    this.set({ selected: index })
  }
}

/**
 * Tramos visibles: sin reproducción, el recorrido completo; durante la reproducción, los tramos hasta la etapa activa (el
 * último a medio dibujar). Los tramos con orden incierto se marcan para dibujarlos discontinuos.
 */
export function visibleRoute(state: ControllerState): FeatureCollection<LineString, RouteProps> {
  const out = emptyRoute()
  if (state.search.status !== 'ready') return out
  const { info, legs } = state.search
  const frame = state.frame
  const highlight = frame ? frame.active : state.selected
  legs.forEach((leg, i) => {
    if (!leg) return
    if (frame && i > frame.active) return
    const f = frame && i === frame.active ? frame.progress : 1
    out.features.push(...legFeatures(leg, f, { leg: i, uncertain: info.stages[i].orderUncertain, active: highlight === i }))
  })
  return out
}
