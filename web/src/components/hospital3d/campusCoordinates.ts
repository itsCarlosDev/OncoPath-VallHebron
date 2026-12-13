import type { Vec3 } from '../worldbuilder/core/types.ts'

export const CAMPUS_ZONE_SIZE = 96

/** Origen editable en el marco métrico recentrado por loadModel(). X y Z conservan sus ejes. */
export const CAMPUS_ZONE_ORIGIN: Vec3 = [80, 184, 90]

/**
 * Cota relativa estimada a partir de bases de edificios próximos: ~186 m en Z=49,
 * ~182 m en Z=120 y ~179–182 m en Z=155–165. El GLB aporta edificios, sin terreno.
 */
export function campusGroundHeight(_x: number, z: number): number {
  return -0.065 * z
}

/** Y editable representa metros sobre la superficie local. */
export function editableToCampus([x, y, z]: Vec3): Vec3 {
  return [CAMPUS_ZONE_ORIGIN[0] + x, CAMPUS_ZONE_ORIGIN[1] + y + campusGroundHeight(x, z), CAMPUS_ZONE_ORIGIN[2] + z]
}
