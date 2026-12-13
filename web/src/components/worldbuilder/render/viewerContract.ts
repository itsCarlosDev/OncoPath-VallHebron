import type { Quality, Registry, SceneV2, Vec3 } from '../core/index.ts'

export type ViewerMode = 'view' | 'edit'
export type RendererStatus = 'ready' | 'fallback' | 'lost'

export interface ViewerStats {
  drawCalls: number
  triangles: number
  entities: number
  instances: number
  fps: number
  quality: Quality
  dpr: number
}

export interface WorldViewerProps {
  scene: SceneV2
  registry: Registry
  quality: Quality
  mode: ViewerMode
  selectedId: string | null
  paused?: boolean
  hotspotsVisible?: boolean
  onSelect(id: string | null): void
  onMoveEntity?(id: string, position: Vec3): void
  onHotspot?(hotspotId: string): void
  onStats?(stats: ViewerStats): void
  onRendererStatus?(status: RendererStatus): void
}
