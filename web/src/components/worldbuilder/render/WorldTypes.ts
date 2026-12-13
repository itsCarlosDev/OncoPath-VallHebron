import type { ReactNode, RefObject } from 'react'
import type { SceneHotspot, SceneV2, Vec3 } from '../core/types.ts'
import type { CameraBounds } from './cameraRig.ts'
import type { WorldViewerProps } from './viewerContract.ts'

export type CameraState = SceneV2['environment']['camera']
export type HotspotNodes = Map<string, HTMLButtonElement>
export type HotspotNodeRef = RefObject<HotspotNodes>
export type GroundHeight = (x: number, z: number) => number
/** Vista de cámara con nombre que el visor ofrece como acceso directo (p. ej. «Campus», «Detalle»). */
export type CameraView = { id: string; label: string; camera: CameraState }
/** Sol direccional con sombras ajustadas a un fondo grande; sin él se usa la luz de la escena (±50 m). */
export type BackdropSun = {
  /** Vector desde el objetivo hacia el sol (no hace falta normalizarlo). */
  direction: Vec3
  target: Vec3
  /** Semilado del frustum ortográfico de sombras (m). */
  extent: number
  intensity?: number
  color?: string
  bias?: number
  normalBias?: number
  mapSize?: number
}
export type WorldBackdrop = {
  layer: ReactNode
  groundHeight: GroundHeight
  far: number
  maxDistance: number
  /** Plano cercano de la cámara: en escenas de cientos de metros evita el z-fighting. */
  near?: number
  minDistance?: number
  /** Sustituye la niebla del entorno (distancias desde la cámara). */
  fog?: { color: string; near: number; far: number }
  sun?: BackdropSun
  hemisphere?: { sky: string; ground: string; intensity: number }
  /** Intensidad de la luz ambiental (sustituye a la del entorno). */
  ambient?: number
  /** Cámara propia del fondo: posición inicial, límites de encuadre y vistas predefinidas. */
  camera?: { home: CameraState; bounds: CameraBounds; views?: readonly CameraView[] }
}
export type WorldSceneProps = {
  props: WorldViewerProps
  backdrop?: WorldBackdrop
  hotspotNodes: HotspotNodeRef
}
export type HotspotOverlayProps = {
  hotspots: readonly SceneHotspot[]
  onHotspot?: WorldViewerProps['onHotspot']
  nodes: HotspotNodeRef
}
