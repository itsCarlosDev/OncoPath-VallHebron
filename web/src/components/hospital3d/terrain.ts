// Terreno aproximado del entorno del campus (lógica pura, sin three ni DOM): el GLB trae edificios pero no suelo.
// Se interpola la cota de la base de cada edificio y, dentro de la zona editable, se baja bajo su plano para no taparlo.

/** Base de un edificio en el marco del modelo: centroide en planta y cota mínima. */
export type BuildingBase = readonly [x: number, z: number, y: number]

export type TerrainZone = {
  /** Centro de la zona editable en planta (marco del modelo). */
  center: readonly [number, number]
  half: number
  /** Cota del plano de la zona; también es la referencia donde no hay edificios cerca. */
  height(x: number, z: number): number
}

const CELL = 60
const SEARCH_RINGS = 3
/** Se entierra un poco el pie de los edificios para que no floten sobre el terreno. */
const BURY = 0.2
/** El terreno queda bajo el suelo de la zona editable. */
const ZONE_CLEARANCE = 0.3
/** Transición entre la zona editable y el terreno interpolado. */
const ZONE_BLEND = 30
/** Desviación máxima admitida respecto a la referencia: descarta bases anómalas. */
const MAX_DEVIATION = 40

export function createTerrainSampler(bases: readonly BuildingBase[], zone: TerrainZone): (x: number, z: number) => number {
  const buckets = new Map<string, BuildingBase[]>()
  for (const base of bases) {
    const [x, z, y] = base
    if (![x, z, y].every(Number.isFinite) || Math.abs(y - zone.height(x, z)) > MAX_DEVIATION) continue
    const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`
    const bucket = buckets.get(key)
    if (bucket) bucket.push(base)
    else buckets.set(key, [base])
  }

  const interpolated = (x: number, z: number): number => {
    const cx = Math.floor(x / CELL)
    const cz = Math.floor(z / CELL)
    let sum = 0
    let weights = 0
    for (let dx = -SEARCH_RINGS; dx <= SEARCH_RINGS; dx++) {
      for (let dz = -SEARCH_RINGS; dz <= SEARCH_RINGS; dz++) {
        for (const [bx, bz, by] of buckets.get(`${cx + dx},${cz + dz}`) ?? []) {
          const weight = 1 / ((bx - x) ** 2 + (bz - z) ** 2 + 25)
          sum += by * weight
          weights += weight
        }
      }
    }
    if (!weights) return zone.height(x, z)
    // Lejos de todo edificio, el valor tiende a la referencia en vez de quedarse en la base más cercana.
    const reference = 1 / (CELL * SEARCH_RINGS) ** 2
    return (sum + zone.height(x, z) * reference) / (weights + reference) + BURY
  }

  return (x, z) => {
    const outside = Math.max(Math.abs(x - zone.center[0]), Math.abs(z - zone.center[1])) - zone.half
    const below = zone.height(x, z) - ZONE_CLEARANCE
    if (outside <= 0) return below
    const value = interpolated(x, z)
    if (outside >= ZONE_BLEND) return value
    const t = outside / ZONE_BLEND
    return below + (value - below) * t * t * (3 - 2 * t)
  }
}
