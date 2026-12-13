// Composición de la escena del campus en el marco del visor (lógica pura: sin three ni DOM).
// El visor sitúa el origen de la zona editable en (0, 0, 0); el centro del campus (origen del modelo) queda en
// `-CAMPUS_ZONE_ORIGIN`. Todas las cámaras y luces de aquí usan ese marco.
import type { CameraBounds } from '../worldbuilder/render/cameraRig.ts'
import type { BackdropSun, CameraState, CameraView } from '../worldbuilder/render/WorldTypes.ts'
import { CAMPUS_ZONE_ORIGIN, campusGroundHeight } from './campusCoordinates.ts'

type Vec3 = [number, number, number]

/** Colores del cielo en sRGB: horizonte cálido y brumoso, cénit azul suave. La niebla usa el del horizonte. */
export const SKY = { horizon: '#e7e4da', zenith: '#a9c3d9' } as const

/** Del marco del modelo (recentrado por loadModel) al del visor. */
export function modelToViewer([x, y, z]: readonly [number, number, number]): Vec3 {
  return [x - CAMPUS_ZONE_ORIGIN[0], y - CAMPUS_ZONE_ORIGIN[1], z - CAMPUS_ZONE_ORIGIN[2]]
}

/** Centro del campus en el visor: origen del modelo a la cota estimada del suelo. */
export const CAMPUS_CENTER: Vec3 = (() => {
  const [x, , z] = modelToViewer([0, 0, 0])
  return [x, campusGroundHeight(x, z), z]
})()

/** Punto de mira de la vista general: entre el núcleo hospitalario y la zona editable para que ambos entren. */
const OVERVIEW_TARGET: Vec3 = [CAMPUS_CENTER[0] * 0.7, CAMPUS_CENTER[1] * 0.5 + 6, CAMPUS_CENTER[2] * 0.7]

export const CAMPUS_HOME: CameraState = { target: OVERVIEW_TARGET, distance: 520, polar: 0.98, azimuth: -0.78 }

export const CAMPUS_BOUNDS: CameraBounds = {
  center: [CAMPUS_CENTER[0], CAMPUS_CENTER[2]],
  pan: 520,
  minY: -40,
  maxY: 90,
  minDistance: 20,
  maxPolar: 1.42,
}

/** Sol de tarde desde el suroeste (izquierda de la vista general desde el sureste): modela volúmenes sin contraluz. */
export const CAMPUS_SUN: BackdropSun = {
  direction: [-0.5, 0.74, -0.45],
  target: [CAMPUS_CENTER[0] * 0.6, 0, CAMPUS_CENTER[2] * 0.6],
  extent: 330,
  intensity: 2.3,
  color: '#fff0d9',
  bias: -0.0004,
  normalBias: 0.6,
  mapSize: 2048,
}

export type ViewLandmark = { name: string; x: number; z: number; top: number }

/**
 * Vistas predefinidas: general, detalle del edificio principal (si el GLB trae el «1- Hospital General»), zona editable
 * y planta. `landmarks` está en el marco del modelo.
 */
export function campusViews(landmarks: readonly ViewLandmark[]): CameraView[] {
  const views: CameraView[] = [{ id: 'campus', label: 'Campus', camera: CAMPUS_HOME }]
  const main = landmarks.find((l) => /^1\s*-/.test(l.name)) ?? landmarks[0]
  if (main) {
    const [x, , z] = modelToViewer([main.x, 0, main.z])
    const height = Math.max(10, main.top - CAMPUS_ZONE_ORIGIN[1] - campusGroundHeight(x, z))
    views.push({
      id: 'detail',
      label: 'Hospital General',
      camera: { target: [x, campusGroundHeight(x, z) + height * 0.35, z], distance: Math.max(150, height * 4.5), polar: 1.1, azimuth: -0.55 },
    })
  }
  views.push(
    { id: 'zone', label: 'Zona editable', camera: { target: [0, 1, 0], distance: 120, polar: 0.95, azimuth: -0.7 } },
    { id: 'plan', label: 'Planta', camera: { target: [CAMPUS_CENTER[0] * 0.7, 0, CAMPUS_CENTER[2] * 0.7], distance: 760, polar: 0.26, azimuth: -Math.PI / 2 } },
  )
  return views
}
