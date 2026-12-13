// Recorrido del paciente en el campus 3D (lógica pura: sin three, React ni DOM; se prueba con `node --test`).
// Reutiliza las etapas y tramos del mapa 2D (`JourneyController`, `stageLegs`): aquí solo se proyectan al marco del modelo
// `vh2.glb` y se calcula dónde está y qué hace el personaje en cada fotograma de `playback.ts`.
//
// Es una reconstrucción espacial inferida (prestación -> edificio -> camino peatonal de OSM), no GPS ni seguimiento real.
// La velocidad es la de la reproducción, no la del paciente.

import type { CampusGraph, Leg } from '../../lib/campus/campusRouting.ts'
import type { Stage } from '../../lib/campus/journeyStages.ts'
import type { Frame } from '../../lib/campus/playback.ts'
import type { ControllerState, PlayStatus } from '../../lib/campus/journeyController.ts'

/** Mismos factores equirectangulares que `campusRouting.ts` (metros por grado en el campus). */
const LAT0 = 41.4278
const LNG0 = 2.1412
const KX = 111_320 * Math.cos((LAT0 * Math.PI) / 180)
const KY = 110_540

/**
 * Semejanza lon/lat -> marco del modelo (recentrado por `loadModel`), ajustada por mínimos cuadrados con 12 edificios
 * numerados: centroide OSM (`campusBuildings.ts`) frente al centroide de los vértices del edificio con ese nombre en el GLB.
 * El GLB de Cesium tiene x ≈ norte, z ≈ este, y arriba. Error mediano ≈ 4,8 m; máximo ≈ 16 m en edificios grandes o con
 * posición aproximada (ver `GEO_ANCHORS` y tests/web/patientJourney3d.test.ts).
 */
export const GEO_FIT = { scale: 1.015347, thetaDeg: -0.864119, tx: -3.769233, tz: 90.488964 } as const

const COS = Math.cos((GEO_FIT.thetaDeg * Math.PI) / 180) * GEO_FIT.scale
const SIN = Math.sin((GEO_FIT.thetaDeg * Math.PI) / 180) * GEO_FIT.scale

export type XZ = { x: number; z: number }

export function lonLatToModel(lng: number, lat: number): XZ {
  const n = (lat - LAT0) * KY
  const e = (lng - LNG0) * KX
  return { x: COS * n - SIN * e + GEO_FIT.tx, z: SIN * n + COS * e + GEO_FIT.tz }
}

/**
 * Anclas de verificación: [número, lat, lng (OSM), x, z (centroide en vh2.glb, marco de loadModel)]. Los centroides del
 * modelo se midieron sobre el GLB versionado (`web/public/models/vall-hebron/vh2.glb`), media de vértices por nombre OSM.
 */
export const GEO_ANCHORS: readonly (readonly [string, number, number, number, number])[] = [
  ['4', 41.427361, 2.13983, -54.5, -8.8],
  ['6', 41.427859, 2.138993, 1.8, -101.4],
  ['8', 41.429244, 2.138863, 156.4, -106.4],
  ['9', 41.429102, 2.138262, 140.6, -159.2],
  ['10', 41.428696, 2.137448, 84.7, -230.2],
  ['11', 41.428666, 2.139923, 92.2, -17.8],
  ['12', 41.428065, 2.140207, 22.4, -0.5],
  ['13', 41.426586, 2.141342, -140.3, 92.0],
  ['14', 41.428793, 2.142211, 106.3, 173.5],
  ['15', 41.4289, 2.142325, 119.1, 181.8],
  ['17', 41.427281, 2.142822, -61.6, 224.6],
  ['3', 41.428872, 2.143198, 129.9, 267.8],
]

/** Distancia máxima entre puntos de la polilínea del personaje (m): sigue el relieve sin hundirse. */
const STEP = 3

export type StageTrack = {
  /** Parada de la etapa (acceso del edificio a la red peatonal), o `null` si la etapa no tiene ubicación verificable. */
  stop: XZ | null
  /** Polilínea del tramo que llega a esta etapa (solo si el 2D encontró camino), densificada. */
  path: XZ[] | null
  /** Longitudes acumuladas de `path` (m del modelo). */
  cumulative: number[]
  /** Motivo por el que no se anima un tramo o no se sitúa una etapa. */
  limitation: string | null
  /** Ya está en la parada sin desplazarse (primera etapa o mismo edificio que la anterior). */
  instant: boolean
}

function densify(points: XZ[]): XZ[] {
  const out: XZ[] = []
  points.forEach((p, i) => {
    if (i === 0) return void out.push(p)
    const a = points[i - 1]
    const steps = Math.max(1, Math.ceil(Math.hypot(p.x - a.x, p.z - a.z) / STEP))
    for (let k = 1; k <= steps; k++) out.push({ x: a.x + ((p.x - a.x) * k) / steps, z: a.z + ((p.z - a.z) * k) / steps })
  })
  return out
}

function legPolyline(leg: Leg): XZ[] | null {
  if (leg.status !== 'ok') return null
  const pts: XZ[] = []
  for (const part of leg.parts) {
    for (const [lng, lat] of part.coords) {
      const p = lonLatToModel(lng, lat)
      const last = pts[pts.length - 1]
      if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 1e-6) pts.push(p)
    }
  }
  return pts.length >= 2 ? densify(pts) : null
}

function legLimitation(leg: Leg | null): string | null {
  if (!leg) return null
  if (leg.status === 'no-access') return `Sin camino verificable: ${leg.missing.join(' y ')} no tiene acceso cartografiado. No se anima el trayecto.`
  if (leg.status === 'no-path') return 'Sin camino verificable en la red peatonal. No se anima el trayecto.'
  return null
}

/** Proyecta etapas y tramos del 2D al marco del modelo. Mismo orden y mismos tramos que el mapa 2D. */
export function buildTrack(stages: readonly Stage[], legs: readonly (Leg | null)[], graph: Pick<CampusGraph, 'data'>): StageTrack[] {
  return stages.map((stage, i) => {
    const leg = legs[i] ?? null
    const path = leg ? legPolyline(leg) : null
    const cumulative: number[] = []
    if (path) path.forEach((p, k) => cumulative.push(k === 0 ? 0 : cumulative[k - 1] + Math.hypot(p.x - path[k - 1].x, p.z - path[k - 1].z)))
    const access = stage.building ? graph.data.access[stage.building] : undefined
    const node = access ? graph.data.nodes[access.node] : undefined
    // La parada es el punto de acceso a la red (fuera de la huella); si el tramo existe, su final coincide con él.
    const stop = path ? path[path.length - 1] : node ? lonLatToModel(node[0], node[1]) : null
    const limitation = stage.building === null
      ? (stage.reason ?? 'Ubicación no determinada.')
      : !node ? `El edificio ${stage.building} no tiene acceso cartografiado: no se sitúa en el 3D.` : legLimitation(leg)
    const instant = stop !== null && (leg === null || leg.status === 'same')
    return { stop, path, cumulative, limitation, instant }
  })
}

export type AvatarPose = {
  x: number
  z: number
  /** Giro Y del personaje (frente +z en reposo): atan2(dx, dz). */
  rotationY: number
  walking: boolean
  /** Etapa que se muestra (la activa), o `null` sin recorrido situable. */
  stage: number | null
  /** El personaje está detenido en la parada de la etapa activa (muestra la prestación). */
  arrived: boolean
  limitation: string | null
}

const headingOf = (a: XZ, b: XZ) => Math.atan2(b.x - a.x, b.z - a.z)

function pointAt(track: StageTrack, f: number): { p: XZ; heading: number } {
  const path = track.path as XZ[]
  const total = track.cumulative[track.cumulative.length - 1]
  const d = Math.min(1, Math.max(0, f)) * total
  let i = 1
  while (i < path.length - 1 && track.cumulative[i] < d) i++
  const a = path[i - 1], b = path[i]
  const seg = track.cumulative[i] - track.cumulative[i - 1]
  const t = seg > 0 ? (d - track.cumulative[i - 1]) / seg : 1
  return { p: { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }, heading: headingOf(a, b) }
}

/** Orientación al terminar un tramo: la de su último segmento (o la anterior si no hay tramo). */
function arrivalHeading(tracks: readonly StageTrack[], upTo: number): number {
  for (let i = upTo; i >= 0; i--) {
    const path = tracks[i].path
    if (path) return headingOf(path[path.length - 2], path[path.length - 1])
  }
  return 0
}

function lastStop(tracks: readonly StageTrack[], upTo: number): number | null {
  for (let i = Math.min(upTo, tracks.length - 1); i >= 0; i--) if (tracks[i].stop) return i
  return null
}

/**
 * Estado del personaje para un fotograma de la reproducción. Reglas (sin inventar trayectos):
 * - Tramo con camino y `progress < 1`: camina por la polilínea.
 * - Al llegar: se detiene en la parada de la etapa (idle) y muestra la prestación.
 * - Tramo sin camino verificable: espera en la parada anterior y aparece en la nueva al completarse el paso, con aviso.
 * - Etapa sin ubicación: se queda en la última ubicación conocida, con aviso.
 * - Sin reproducción: primera parada (o la última si terminó).
 */
export function avatarAt(tracks: readonly StageTrack[], frame: Frame | null, play: PlayStatus): AvatarPose | null {
  if (tracks.length === 0) return null
  if (!frame) {
    const i = play === 'done' ? lastStop(tracks, tracks.length - 1) : tracks.findIndex((t) => t.stop)
    if (i === null || i < 0) return null
    const s = tracks[i].stop as XZ
    return { x: s.x, z: s.z, rotationY: arrivalHeading(tracks, i), walking: false, stage: null, arrived: false, limitation: null }
  }
  const k = Math.min(frame.active, tracks.length - 1)
  const track = tracks[k]
  if (track.path && frame.progress < 1) {
    const { p, heading } = pointAt(track, frame.progress)
    return { x: p.x, z: p.z, rotationY: heading, walking: true, stage: k, arrived: false, limitation: null }
  }
  const atNew = track.stop && (frame.progress >= 1 || track.instant)
  const at = atNew ? k : lastStop(tracks, k - 1) ?? (track.stop ? k : null)
  if (at === null) return null // aún no hay ninguna etapa situable: no se coloca al personaje en ningún sitio
  const s = tracks[at].stop as XZ
  return { x: s.x, z: s.z, rotationY: arrivalHeading(tracks, at), walking: false, stage: k, arrived: at === k, limitation: track.limitation }
}

/** Progreso de la reproducción (0..1): etapas completadas más la fracción del tramo en curso. */
export function journeyProgress(state: Pick<ControllerState, 'frame' | 'play' | 'search'>): number {
  if (state.search.status !== 'ready') return 0
  const n = state.search.info.stages.length
  if (state.play === 'done') return 1
  if (!state.frame || n === 0) return 0
  return Math.min(1, (state.frame.active + state.frame.progress) / n)
}
