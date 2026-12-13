// Geometría pura (sin three ni DOM) del modelo único `vh2.glb` de los edificios de Vall d'Hebron (export de Cesium ion, datos OSM).
// El GLB ya viene en un marco local en metros con Y arriba (glTF): no hace falta geodesia, solo recentrar en el campus.
//
// Este export trae los vértices completos pero sus `indices` solo cubren ~1 % de los triángulos (3.735 de ~330.000).
// `rebuildIndices` reconstruye la malla a partir del orden de los vértices, que sigue el patrón de extrusión de Cesium:
// - Paredes: pares de vértices (base, techo) con la misma normal horizontal. Cada cara son dos pares consecutivos en
//   distinta posición; en cada esquina el par se repite con la normal de la cara siguiente. Un contorno puede empezar a
//   mitad de su cara de cierre (su primer par y su último par forman esa cara).
// - Cubiertas: una secuencia de vértices con normal vertical es el anillo del polígono del tejado.

/** Centro del campus en el marco del modelo (x este aprox., z): media de los edificios numerados del hospital. */
export const HOSPITAL_LOCAL = { x: 25, z: -110 } as const

/** Triangula un polígono plano dado en 2D (x0, y0, x1, y1…); devuelve índices locales al anillo en tripletas. */
export type Triangulate = (ring: number[]) => number[]

export type MeshArrays = {
  /** x, y, z por vértice (espacio local de la malla). */
  positions: ArrayLike<number>
  /** Normal unitaria por vértice. */
  normals: ArrayLike<number>
  /** Identificador de edificio por vértice (`_FEATURE_ID_0`). */
  features: ArrayLike<number>
  /** Vector "arriba" en el espacio local de la malla (unitario). */
  up: readonly [number, number, number]
}

const SAME_NORMAL = 0.999
const ROOF_MIN_UP = 0.9
const VERTICAL_EPS = 0.05
const MIN_EDGE = 1e-3
/** |cos| máximo entre el tramo horizontal de una cara y su normal (≈ 3°). */
const FACE_PERPENDICULAR = 0.05

const dot3 = (a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number) => a[i * 3] * b[j * 3] + a[i * 3 + 1] * b[j * 3 + 1] + a[i * 3 + 2] * b[j * 3 + 2]

/** Orienta el triángulo para que su cara coincida con la normal del vértice `ref`. */
function pushOriented(out: number[], p: ArrayLike<number>, n: ArrayLike<number>, ref: number, a: number, b: number, c: number) {
  const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2]
  const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2]
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx
  if (cx * cx + cy * cy + cz * cz < MIN_EDGE * MIN_EDGE) return
  const facing = cx * n[ref * 3] + cy * n[ref * 3 + 1] + cz * n[ref * 3 + 2]
  if (facing >= 0) out.push(a, b, c)
  else out.push(a, c, b)
}

/**
 * Reconstruye los índices de triángulos de una malla de edificios extruidos. Pura y determinista.
 * Vértices que no encajan en el patrón (≈3 % en vh2.glb) se ignoran en lugar de inventar caras.
 */
export function rebuildIndices({ positions: p, normals: n, features: f, up }: MeshArrays, triangulate: Triangulate): number[] {
  const count = Math.floor(p.length / 3)
  const out: number[] = []
  // Base ortonormal del plano horizontal para proyectar las cubiertas a 2D.
  const ref = Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const ax = [up[1] * ref[2] - up[2] * ref[1], up[2] * ref[0] - up[0] * ref[2], up[0] * ref[1] - up[1] * ref[0]]
  const axLen = Math.hypot(ax[0], ax[1], ax[2])
  const e1 = ax.map((v) => v / axLen)
  const e2 = [up[1] * e1[2] - up[2] * e1[1], up[2] * e1[0] - up[0] * e1[2], up[0] * e1[1] - up[1] * e1[0]]
  const upDot = (i: number) => n[i * 3] * up[0] + n[i * 3 + 1] * up[1] + n[i * 3 + 2] * up[2]

  // Pares de pared por edificio, en orden de aparición: [vértice base del par, índice de grupo por normal].
  const pairs = new Map<number, number[]>()

  let start = 0
  for (let i = 1; i <= count; i++) {
    if (i < count && f[i] === f[i - 1] && dot3(n, i, n, i - 1) >= SAME_NORMAL) continue
    const len = i - start
    if (Math.abs(upDot(start)) > ROOF_MIN_UP) {
      // Cubierta: anillo plano. Se descarta el último vértice si cierra el anillo repitiendo el primero.
      let end = i
      const same = (a: number, b: number) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]) < MIN_EDGE
      if (end - start > 3 && same(start, end - 1)) end--
      if (end - start >= 3) {
        const ring: number[] = []
        for (let k = start; k < end; k++) {
          const x = p[k * 3], y = p[k * 3 + 1], z = p[k * 3 + 2]
          ring.push(x * e1[0] + y * e1[1] + z * e1[2], x * e2[0] + y * e2[1] + z * e2[2])
        }
        const tris = triangulate(ring)
        for (let t = 0; t + 2 < tris.length; t += 3) pushOriented(out, p, n, start, start + tris[t], start + tris[t + 1], start + tris[t + 2])
      }
    } else if (len % 2 === 0) {
      const list = pairs.get(f[start]) ?? []
      for (let k = start; k < i; k += 2) {
        // Un par válido es vertical: base y techo comparten posición en planta.
        const dx = p[k * 3] - p[k * 3 + 3], dy = p[k * 3 + 1] - p[k * 3 + 4], dz = p[k * 3 + 2] - p[k * 3 + 5]
        const along = dx * up[0] + dy * up[1] + dz * up[2]
        if (Math.hypot(dx - along * up[0], dy - along * up[1], dz - along * up[2]) < VERTICAL_EPS) list.push(k)
      }
      pairs.set(f[start], list)
    }
    start = i
  }

  // ¿Forman los pares `a` y `c` una cara? Misma normal y tramo horizontal perpendicular a ella. Así nunca se genera un paño
  // que cruce el edificio entre dos fachadas paralelas (antes, emparejar por normal "en orden" se desfasaba cuando el contorno
  // empezaba a mitad de la cara de cierre: se perdían caras reales y aparecían paredes diagonales).
  const isFace = (a: number, c: number) => {
    if (dot3(n, a, n, c) < SAME_NORMAL) return false
    let dx = p[c * 3] - p[a * 3], dy = p[c * 3 + 1] - p[a * 3 + 1], dz = p[c * 3 + 2] - p[a * 3 + 2]
    const along = dx * up[0] + dy * up[1] + dz * up[2]
    dx -= along * up[0]
    dy -= along * up[1]
    dz -= along * up[2]
    const span = Math.hypot(dx, dy, dz)
    if (span < MIN_EDGE) return false
    const nn = Math.hypot(n[a * 3], n[a * 3 + 1], n[a * 3 + 2]) || 1
    return Math.abs(dx * n[a * 3] + dy * n[a * 3 + 1] + dz * n[a * 3 + 2]) / (span * nn) <= FACE_PERPENDICULAR
  }
  const quad = (a: number, c: number) => {
    pushOriented(out, p, n, a, a, a + 1, c + 1)
    pushOriented(out, p, n, a, a, c + 1, c)
  }
  for (const list of pairs.values()) {
    // 1) Caras: pares consecutivos del contorno (los pares repetidos de cada esquina no cumplen `isFace`).
    const used = new Set<number>()
    for (let t = 0; t + 1 < list.length; t++) {
      const a = list[t], c = list[t + 1]
      if (used.has(a) || used.has(c) || !isFace(a, c)) continue
      quad(a, c)
      used.add(a)
      used.add(c)
    }
    // 2) Sobrantes: extremos de la cara de cierre de cada contorno. Se emparejan en orden de secuencia por normal.
    const groups: number[][] = []
    for (const k of list) {
      if (used.has(k)) continue
      const g = groups.find((gr) => dot3(n, gr[0], n, k) >= SAME_NORMAL)
      if (g) g.push(k)
      else groups.push([k])
    }
    for (const g of groups) {
      for (let t = 0; t + 1 < g.length; t += 2) if (isFace(g[t], g[t + 1])) quad(g[t + 1], g[t])
    }
  }
  return out
}
