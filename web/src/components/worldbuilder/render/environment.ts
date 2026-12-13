import type { Environment, TerrainPatch, Vec3 } from '../core/types.ts'

export type EnvironmentDescription = {
  background: string
  ground: string
  patches: readonly TerrainPatch[]
  ambient: { color: string; intensity: number }
  sun: { color: string; intensity: number; direction: Vec3 }
  fog: { color: string; near: number; far: number }
  camera: Environment['camera']
}

const HEX_COLOR = /^#[\da-f]{6}$/i

function validColor(value: string, fallback: string): string {
  return HEX_COLOR.test(value) ? value : fallback
}

function clamp(value: number, min: number, max: number): number {
  const finite = Number.isFinite(value) ? value : min
  return Math.min(max, Math.max(min, finite))
}

function normalize(direction: Vec3): Vec3 {
  const length = Math.hypot(...direction)
  if (length <= 1e-6) return [0.5, 1, 0.3]
  return [direction[0] / length, direction[1] / length, direction[2] / length]
}

export function describeEnvironment(environment: Environment): EnvironmentDescription {
  const near = clamp(environment.fog.near, 0, 1000)
  const far = Math.max(near + 1, clamp(environment.fog.far, 1, 2000))
  const patches = environment.ground.patches
    .filter((patch) => HEX_COLOR.test(patch.color))
    .filter((patch) => patch.size.every((size) => Number.isFinite(size) && size > 0))
    .slice(0, 256)

  return {
    background: validColor(environment.palette.sky, '#d9e8ef'),
    ground: validColor(
      environment.ground.color,
      validColor(environment.palette.ground, '#a6b989'),
    ),
    patches,
    ambient: {
      color: validColor(environment.light.ambientColor, '#fff1d8'),
      intensity: clamp(environment.light.ambientIntensity, 0, 4),
    },
    sun: {
      color: validColor(environment.light.sunColor, '#ffd3a0'),
      intensity: clamp(environment.light.sunIntensity, 0, 4),
      direction: normalize(environment.light.direction),
    },
    fog: {
      color: validColor(environment.fog.color, '#d9e8ef'),
      near,
      far,
    },
    camera: environment.camera,
  }
}
