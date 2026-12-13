// Suelo ilustrativo del campus a partir de las huellas de los edificios del GLB (lógica pura, sin three ni DOM).
// 1. Se rasterizan las cubiertas en planta sobre una rejilla métrica.
// 2. Un campo de distancias indica a cuántos metros queda el edificio más cercano.
// 3. De ahí salen el pavimento perimetral, los jardines y la colocación determinista de árboles.
// El GLB no trae calles ni parques: todo lo que no es huella es una estimación visual, no un plano.

export type GroundGrid = {
  /** Celdas por lado. */
  size: number
  /** Lado de celda (m). */
  cell: number
  /** Esquina mínima (x, z) de la rejilla en el marco del modelo. */
  origin: readonly [number, number]
  /** Distancia (m) de cada celda a la huella más cercana; 0 dentro de un edificio. Fila = z, columna = x. */
  distance: Float32Array
}

/** Zona rectangular en planta que no recibe vegetación (p. ej. la zona editable). */
export type KeepOut = { center: readonly [number, number]; half: number }

/**
 * Rasteriza triángulos en planta (x0, z0, x1, z1, x2, z2…) y calcula el campo de distancias.
 * `extent` es el semilado del cuadrado centrado en el origen.
 */
export function buildGroundGrid(triangles: ArrayLike<number>, extent: number, cell: number): GroundGrid {
  const size = Math.max(2, Math.ceil((extent * 2) / cell))
  const origin: [number, number] = [-extent, -extent]
  const occupied = new Uint8Array(size * size)
  const toCell = (v: number, o: number) => (v - o) / cell - 0.5
  for (let t = 0; t + 5 < triangles.length; t += 6) {
    const ax = toCell(triangles[t], origin[0]), az = toCell(triangles[t + 1], origin[1])
    const bx = toCell(triangles[t + 2], origin[0]), bz = toCell(triangles[t + 3], origin[1])
    const cx = toCell(triangles[t + 4], origin[0]), cz = toCell(triangles[t + 5], origin[1])
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx)))
    const minZ = Math.max(0, Math.floor(Math.min(az, bz, cz))), maxZ = Math.min(size - 1, Math.ceil(Math.max(az, bz, cz)))
    if (minX > maxX || minZ > maxZ) continue
    const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
    if (Math.abs(area) < 1e-9) continue
    // Los triángulos más pequeños que una celda marcan al menos la celda de su centroide.
    const gx = Math.round((ax + bx + cx) / 3), gz = Math.round((az + bz + cz) / 3)
    if (gx >= 0 && gz >= 0 && gx < size && gz < size) occupied[gz * size + gx] = 1
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const w0 = ((bx - x) * (cz - z) - (bz - z) * (cx - x)) / area
        const w1 = ((cx - x) * (az - z) - (cz - z) * (ax - x)) / area
        if (w0 >= -1e-6 && w1 >= -1e-6 && 1 - w0 - w1 >= -1e-6) occupied[z * size + x] = 1
      }
    }
  }
  return { size, cell, origin, distance: chamferDistance(occupied, size, cell) }
}

/** Transformada de distancia en dos pasadas (chaflán 1/√2): error < 8 % frente a la euclídea, suficiente para un suelo. */
export function chamferDistance(occupied: Uint8Array, size: number, cell: number): Float32Array {
  const far = 1e9
  const d = new Float32Array(size * size)
  for (let i = 0; i < d.length; i++) d[i] = occupied[i] ? 0 : far
  const diagonal = Math.SQRT2
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const i = z * size + x
      let v = d[i]
      if (x > 0) v = Math.min(v, d[i - 1] + 1)
      if (z > 0) {
        v = Math.min(v, d[i - size] + 1)
        if (x > 0) v = Math.min(v, d[i - size - 1] + diagonal)
        if (x < size - 1) v = Math.min(v, d[i - size + 1] + diagonal)
      }
      d[i] = v
    }
  }
  for (let z = size - 1; z >= 0; z--) {
    for (let x = size - 1; x >= 0; x--) {
      const i = z * size + x
      let v = d[i]
      if (x < size - 1) v = Math.min(v, d[i + 1] + 1)
      if (z < size - 1) {
        v = Math.min(v, d[i + size] + 1)
        if (x < size - 1) v = Math.min(v, d[i + size + 1] + diagonal)
        if (x > 0) v = Math.min(v, d[i + size - 1] + diagonal)
      }
      d[i] = v
    }
  }
  for (let i = 0; i < d.length; i++) d[i] = d[i] >= far ? far : d[i] * cell
  return d
}

/** Distancia (m) a la huella más cercana en un punto del marco del modelo (vecino más próximo; fuera de la rejilla, muy lejos). */
export function distanceAt(grid: GroundGrid, x: number, z: number): number {
  const gx = Math.floor((x - grid.origin[0]) / grid.cell)
  const gz = Math.floor((z - grid.origin[1]) / grid.cell)
  if (gx < 0 || gz < 0 || gx >= grid.size || gz >= grid.size) return 1e9
  return grid.distance[gz * grid.size + gx]
}

/** Hash determinista 0..1 de dos enteros. */
export function hash2(x: number, z: number, seed = 0): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b9)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** Ruido de valor suave 0..1 (interpolación bicúbica de Hermite entre hashes de la retícula). */
export function valueNoise(x: number, z: number, seed = 0): number {
  const ix = Math.floor(x), iz = Math.floor(z)
  const fx = x - ix, fz = z - iz
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz)
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed)
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed)
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz
}

/** Paleta del suelo en sRGB 0..255 (la textura se marca como sRGB). */
export const GROUND_PALETTE = {
  paving: [178, 174, 164],
  pavingCampus: [188, 183, 172],
  curb: [146, 141, 132],
  lawn: [124, 142, 94],
  lawnDeep: [98, 119, 76],
  dry: [176, 165, 128],
  distant: [190, 187, 174],
} as const

export type GroundStyle = {
  /** Distancia (m) al centro del campus por debajo de la cual el pavimento es más ancho y claro. */
  campusRadius: number
  /** Ancho del pavimento perimetral en el campus y fuera de él (m). */
  pavingCampus: number
  paving: number
  /** A partir de esta distancia al centro el suelo se funde con la bruma. */
  fadeStart: number
  fadeEnd: number
}

export const DEFAULT_GROUND_STYLE: GroundStyle = { campusRadius: 260, pavingCampus: 9, paving: 4.5, fadeStart: 520, fadeEnd: 760 }

const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (e0: number, e1: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** Ancho de pavimento perimetral en un punto: interpolado entre el del campus y el del entorno. */
export function pavingWidth(x: number, z: number, style: GroundStyle = DEFAULT_GROUND_STYLE): number {
  const r = Math.hypot(x, z)
  return mix(style.pavingCampus, style.paving, smooth(style.campusRadius * 0.8, style.campusRadius * 1.2, r))
}

/** Rango (m) de la distancia codificada en el canal alfa de la textura del suelo: 0..255 ↔ 0..25,5 m. */
export const DISTANCE_RANGE = 25.5

/** Distancia (m) a la huella codificada en el alfa de una celda (inversa de la codificación de `groundTexture`). */
export const decodeDistance = (alpha: number) => (alpha / 255) * DISTANCE_RANGE

/**
 * Textura RGBA (0..255) del suelo. RGB: jardín o tierra seca, fundido con la bruma lejos del campus.
 * A: distancia a la huella más cercana (campo de distancias). El shader del terreno recorta con ella el pavimento
 * y el bordillo con bordes nítidos a cualquier distancia, en lugar de pintarlos en celdas de 2 m.
 */
export function groundTexture(grid: GroundGrid, style: GroundStyle = DEFAULT_GROUND_STYLE): Uint8Array {
  const { size, cell, origin, distance } = grid
  const out = new Uint8Array(size * size * 4)
  const P = GROUND_PALETTE
  const rgb = [0, 0, 0]
  for (let gz = 0; gz < size; gz++) {
    for (let gx = 0; gx < size; gx++) {
      const i = gz * size + gx
      const x = origin[0] + (gx + 0.5) * cell
      const z = origin[1] + (gz + 0.5) * cell
      const r = Math.hypot(x, z)
      const d = distance[i]
      const campus = 1 - smooth(style.campusRadius * 0.8, style.campusRadius * 1.2, r)
      // Jardín: mezcla de césped y tierra seca mediterránea con dos escalas de ruido.
      const broad = valueNoise(x / 140, z / 140, 7)
      const fine = valueNoise(x / 23, z / 23, 11)
      const green = Math.min(1, Math.max(0, smooth(0.3, 0.7, broad * 0.75 + fine * 0.25) * 0.85 + campus * 0.35))
      for (let c = 0; c < 3; c++) {
        const lawn = mix(P.lawn[c], P.lawnDeep[c], fine)
        rgb[c] = mix(P.dry[c], lawn, green)
      }
      const fade = smooth(style.fadeStart, style.fadeEnd, r)
      for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(mix(rgb[c], P.distant[c], fade * 0.85))
      out[i * 4 + 3] = Math.round(Math.min(1, d / DISTANCE_RANGE) * 255)
    }
  }
  return out
}

/** Árbol colocado: posición en planta (marco del modelo), variante, escala y giro. */
export type TreePlacement = { x: number; z: number; variant: number; scale: number; rotation: number }

export type TreeOptions = {
  /** Separación de la retícula de candidatos (m). */
  spacing: number
  /** Radio máximo alrededor del centro del campus (m). */
  radius: number
  /** Distancia mínima a una huella (m): la copa no toca fachadas. */
  clearance: number
  keepOut: readonly KeepOut[]
  maxTrees: number
  style?: GroundStyle
}

export const TREE_VARIANTS = 3

/**
 * Coloca árboles de forma determinista en la rejilla: fuera de huellas y del pavimento perimetral y fuera de las zonas
 * excluidas. La densidad sigue un ruido de baja frecuencia (bosquetes y claros) y aumenta junto a las alineaciones.
 */
export function placeTrees(grid: GroundGrid, options: TreeOptions): TreePlacement[] {
  const { spacing, radius, clearance, keepOut, maxTrees } = options
  const style = options.style ?? DEFAULT_GROUND_STYLE
  const out: TreePlacement[] = []
  const steps = Math.ceil(radius / spacing)
  for (let j = -steps; j <= steps; j++) {
    for (let i = -steps; i <= steps; i++) {
      const x = (i + (hash2(i, j, 1) - 0.5) * 0.8) * spacing
      const z = (j + (hash2(i, j, 2) - 0.5) * 0.8) * spacing
      const r = Math.hypot(x, z)
      if (r > radius) continue
      if (keepOut.some((k) => Math.abs(x - k.center[0]) < k.half && Math.abs(z - k.center[1]) < k.half)) continue
      const d = distanceAt(grid, x, z)
      const paving = pavingWidth(x, z, style)
      if (d < Math.max(clearance, paving + 1.2)) continue
      const grove = smooth(0.42, 0.72, valueNoise(x / 110, z / 110, 7))
      const alignment = d < paving + 5 ? 0.3 : 0
      const density = Math.max(grove * 0.55, alignment) * (1 - smooth(radius * 0.75, radius, r) * 0.7)
      if (hash2(i, j, 3) >= density) continue
      const pick = hash2(i, j, 4)
      out.push({
        x,
        z,
        variant: pick < 0.38 ? 0 : pick < 0.86 ? 1 : 2,
        scale: 0.8 + hash2(i, j, 5) * 0.5,
        rotation: hash2(i, j, 6) * Math.PI * 2,
      })
    }
  }
  // Si se supera el máximo, se conservan los más cercanos al campus.
  if (out.length > maxTrees) out.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)).length = maxTrees
  return out
}
