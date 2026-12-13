import type { Environment, Vec3 } from '../core/types.ts'

export const CAMERA_LIMITS = {
  minDistance: 8,
  maxDistance: 80,
  minPolar: 0.25,
  maxPolar: 1.35,
  panPadding: 8,
  panStep: 1.2,
  zoomStep: 1.15,
  rotateStep: Math.PI / 12,
} as const

export type CameraState = {
  target: Vec3
  distance: number
  polar: number
  azimuth: number
}

export type CameraAction =
  | { type: 'pan'; x: number; z: number }
  | { type: 'zoom'; factor: number }
  | { type: 'rotate'; angle: number }
  | { type: 'reset' }

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

export function scenePanLimit(width: number, depth: number): number {
  return clamp(Math.max(width, depth) / 2 + CAMERA_LIMITS.panPadding, 12, 64)
}

/**
 * Límites de encuadre de un fondo grande (p. ej. un campus): el objetivo se mantiene a `pan` metros de `center`
 * en planta y con Y entre `minY` y `maxY`. Sin límites se usa el cuadrado de la escena editable.
 */
export type CameraBounds = {
  center: readonly [number, number]
  pan: number
  minY: number
  maxY: number
  minDistance?: number
  maxPolar?: number
}

export function clampCamera(
  camera: CameraState,
  width = 96,
  depth = 96,
  maxDistance: number = CAMERA_LIMITS.maxDistance,
  bounds?: CameraBounds,
): CameraState {
  const minDistance = bounds?.minDistance ?? CAMERA_LIMITS.minDistance
  const distance = clamp(camera.distance, minDistance, Math.max(minDistance, maxDistance))
  const polar = clamp(camera.polar, CAMERA_LIMITS.minPolar, bounds?.maxPolar ?? CAMERA_LIMITS.maxPolar)
  if (bounds) {
    const [cx, cz] = bounds.center
    const dx = camera.target[0] - cx
    const dz = camera.target[2] - cz
    const scale = Math.min(1, bounds.pan / Math.max(1e-9, Math.hypot(dx, dz)))
    return {
      target: [cx + dx * scale, clamp(camera.target[1], bounds.minY, bounds.maxY), cz + dz * scale],
      distance,
      polar,
      azimuth: camera.azimuth,
    }
  }
  const limit = scenePanLimit(width, depth)
  return {
    target: [
      clamp(camera.target[0], -limit, limit),
      clamp(camera.target[1], 0, 20),
      clamp(camera.target[2], -limit, limit),
    ],
    distance,
    polar,
    azimuth: camera.azimuth,
  }
}

/** Paso de desplazamiento con teclado: fijo en la escena editable, proporcional a la distancia en un fondo grande. */
export function panStep(distance: number, bounds?: CameraBounds): number {
  return bounds ? Math.max(CAMERA_LIMITS.panStep, distance * 0.06) : CAMERA_LIMITS.panStep
}

export function resetCamera(environment: Environment): CameraState {
  return clampCamera(environment.camera)
}

export function cameraKeyAction(key: string): CameraAction | null {
  const normalized = key.toLowerCase()
  if (['arrowup', 'w'].includes(normalized)) return { type: 'pan', x: 0, z: -1 }
  if (['arrowdown', 's'].includes(normalized)) return { type: 'pan', x: 0, z: 1 }
  if (['arrowleft', 'a'].includes(normalized)) return { type: 'pan', x: -1, z: 0 }
  if (['arrowright', 'd'].includes(normalized)) return { type: 'pan', x: 1, z: 0 }
  if (key === '+' || key === '=') {
    return { type: 'zoom', factor: 1 / CAMERA_LIMITS.zoomStep }
  }
  if (key === '-' || key === '_') {
    return { type: 'zoom', factor: CAMERA_LIMITS.zoomStep }
  }
  if (normalized === 'q') {
    return { type: 'rotate', angle: -CAMERA_LIMITS.rotateStep }
  }
  if (normalized === 'e') {
    return { type: 'rotate', angle: CAMERA_LIMITS.rotateStep }
  }
  return normalized === 'r' ? { type: 'reset' } : null
}

export function applyCameraAction(
  current: CameraState,
  action: CameraAction,
  environment: Environment,
  width = 96,
  depth = 96,
  maxDistance: number = CAMERA_LIMITS.maxDistance,
  /** Fondo grande: límites propios y cámara de inicio que sustituye a la del entorno al restablecer. */
  backdrop?: { bounds: CameraBounds; home: CameraState },
): CameraState {
  const bounds = backdrop?.bounds
  if (action.type === 'reset') return clampCamera(backdrop?.home ?? environment.camera, width, depth, maxDistance, bounds)
  const target: [number, number, number] = [...current.target]
  let distance = current.distance
  let azimuth = current.azimuth
  let polar = current.polar
  if (action.type === 'pan') {
    const cosine = Math.cos(current.azimuth)
    const sine = Math.sin(current.azimuth)
    const step = panStep(current.distance, bounds)
    target[0] += (cosine * action.x + sine * action.z) * step
    target[2] += (-sine * action.x + cosine * action.z) * step
  } else if (action.type === 'zoom') {
    distance *= action.factor
  } else {
    azimuth += action.angle
  }
  return clampCamera({ target, distance, polar, azimuth }, width, depth, maxDistance, bounds)
}
