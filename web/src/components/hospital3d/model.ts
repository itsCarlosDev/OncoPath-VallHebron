// Carga del modelo único `vh2.glb` con three (sin React ni DOM): descarga con progreso, reconstrucción de la malla,
// recorte por edificio alrededor del campus, metadatos OSM por edificio y material de fachadas.
// El GLB no trae UV ni texturas: las fachadas se pintan en el shader (facade.ts) a partir de la posición, la normal
// y el atributo `facade` calculado aquí.
import { BufferAttribute, Group, Mesh, Quaternion, ShapeUtils, Vector2, Vector3 } from 'three'
import type { BufferGeometry, Material, Matrix4 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { createFacadeMaterial } from './facade'
import { HOSPITAL_LOCAL, rebuildIndices } from './geo'
import {
  classifyBuilding, FACADE_STYLES, floorHeight, hash01, isCampusName, levelsOf, meshIndexByVertexCount, propertyTableOf, readGlbChunks,
  readPropertyTable, shortLabel, type BuildingRecord, type FacadeStyle,
} from './metadata'
import type { BuildingBase } from './terrain'

/** Edificio numerado del campus (nombre OSM) para rotularlo: centroide en planta y cota de cubierta, marco del grupo. */
export type Landmark = { name: string; number?: string; label: string; x: number; z: number; top: number }

export type LoadedModel = {
  group: Group
  groundY: number
  buildings: number
  /** Centroide en planta y cota mínima de cada edificio conservado, en el marco del grupo. */
  bases: BuildingBase[]
  /** Triángulos de cubierta proyectados en planta (x0, z0, x1, z1, x2, z2…), marco del grupo: huellas para el suelo. */
  footprints: Float32Array
  landmarks: Landmark[]
  /** Edificios por familia de fachada (diagnóstico). */
  styles: Record<string, number>
  triangles: number
  dispose: () => void
}
export type LoadOptions = {
  /** Radio (m) alrededor del campus: se conservan los edificios cuyo centroide cae dentro. */
  radius: number
  signal?: AbortSignal
  onProgress?: (loadedBytes: number, totalBytes: number) => void
  /**
   * Edificios cuya malla se oculta (p. ej. el Hospital General cuando lo sustituye otra geometría). Siguen contando para
   * rótulos, bases del terreno y huellas del suelo: solo se retiran sus triángulos visibles.
   */
  hide?: (record: BuildingRecord) => boolean
}

/** Límite de descarga: el modelo pesa ~18 MB; algo muy superior indica un archivo equivocado. */
const MAX_BYTES = 64 * 1024 * 1024

/** Descarga de mismo origen (Vite sirve `web/public/`) con progreso por bytes. */
export async function fetchModel(url: string, { signal, onProgress }: Pick<LoadOptions, 'signal' | 'onProgress'> = {}): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`No se ha podido leer el modelo 3D (HTTP ${res.status})`)
  const total = Number(res.headers.get('content-length')) || 0
  if (total > MAX_BYTES) throw new Error('El modelo 3D supera el tamaño máximo admitido')
  if (!res.body) return res.arrayBuffer()
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    loaded += value.length
    if (loaded > MAX_BYTES) throw new Error('El modelo 3D supera el tamaño máximo admitido')
    chunks.push(value)
    onProgress?.(loaded, total)
  }
  const out = new Uint8Array(loaded)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out.buffer
}

/** Triangulación de cubiertas con el earcut de three. */
const triangulate = (ring: number[]): number[] => {
  const contour: Vector2[] = []
  for (let i = 0; i + 1 < ring.length; i += 2) contour.push(new Vector2(ring[i], ring[i + 1]))
  return ShapeUtils.triangulateShape(contour, []).flat()
}

/** Copia un atributo (posiblemente intercalado) a un array plano. */
function flatten(attr: BufferGeometry['attributes'][string], size: number): Float32Array {
  const out = new Float32Array(attr.count * size)
  for (let i = 0; i < attr.count; i++) for (let c = 0; c < size; c++) out[i * size + c] = attr.getComponent(i, c)
  return out
}

/** Sustituye los índices incompletos del GLB por los reconstruidos. Devuelve false si la malla no tiene lo necesario. */
function rebuildGeometry(mesh: Mesh): boolean {
  const geometry = mesh.geometry as BufferGeometry
  const pos = geometry.getAttribute('position')
  const nor = geometry.getAttribute('normal')
  const ids = geometry.getAttribute('_feature_id_0')
  if (!pos || !nor || !ids) return false
  // "Arriba" del mundo (Y) expresado en el espacio local de la malla.
  const q = new Quaternion()
  mesh.getWorldQuaternion(q)
  const up = new Vector3(0, 1, 0).applyQuaternion(q.invert()).normalize()
  const index = rebuildIndices(
    { positions: flatten(pos, 3), normals: flatten(nor, 3), features: flatten(ids, 1), up: [up.x, up.y, up.z] },
    triangulate,
  )
  if (!index.length) return false
  const Typed = pos.count > 65535 ? Uint32Array : Uint16Array
  geometry.setIndex(new BufferAttribute(new Typed(index), 1))
  return true
}

type FeatureStat = { sx: number; sz: number; n: number; minY: number; maxY: number }

/** Centroide en planta y cotas de cada edificio (`_feature_id_0`) de una malla, en el marco del grupo. */
function featureStats(geometry: BufferGeometry, matrixWorld: Matrix4): Map<number, FeatureStat> | null {
  const pos = geometry.getAttribute('position')
  const ids = geometry.getAttribute('_feature_id_0')
  if (!ids || !geometry.index) return null
  const stats = new Map<number, FeatureStat>()
  const v = new Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(matrixWorld)
    const id = ids.getX(i)
    let s = stats.get(id)
    if (!s) stats.set(id, (s = { sx: 0, sz: 0, n: 0, minY: Infinity, maxY: -Infinity }))
    s.sx += v.x
    s.sz += v.z
    s.n += 1
    if (v.y < s.minY) s.minY = v.y
    if (v.y > s.maxY) s.maxY = v.y
  }
  return stats
}

/** Deja en la geometría solo los triángulos de los edificios `keep`. Devuelve false si no queda ninguno. */
function keepFeatures(geometry: BufferGeometry, keep: Set<number>): boolean {
  const ids = geometry.getAttribute('_feature_id_0')
  const index = geometry.index
  const pos = geometry.getAttribute('position')
  if (!ids || !index) return true
  const kept: number[] = []
  for (let t = 0; t < index.count; t += 3) {
    if (keep.has(ids.getX(index.getX(t)))) kept.push(index.getX(t), index.getX(t + 1), index.getX(t + 2))
  }
  if (!kept.length) return false
  const Typed = pos.count > 65535 ? Uint32Array : Uint16Array
  geometry.setIndex(new BufferAttribute(new Typed(kept), 1))
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return true
}

/** Añade las cubiertas (caras casi horizontales) a la lista de huellas en planta. */
export function collectFootprints(geometry: BufferGeometry, matrixWorld: Matrix4, out: number[]) {
  const pos = geometry.getAttribute('position')
  const index = geometry.index
  const count = index?.count ?? pos.count
  const at = (k: number) => (index ? index.getX(k) : k)
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), ab = new Vector3(), ac = new Vector3()
  for (let t = 0; t < count; t += 3) {
    a.fromBufferAttribute(pos, at(t)).applyMatrix4(matrixWorld)
    b.fromBufferAttribute(pos, at(t + 1)).applyMatrix4(matrixWorld)
    c.fromBufferAttribute(pos, at(t + 2)).applyMatrix4(matrixWorld)
    ab.subVectors(b, a)
    ac.subVectors(c, a)
    const n = ab.cross(ac)
    const length = n.length()
    if (length < 1e-6 || Math.abs(n.y) / length < 0.7) continue
    out.push(a.x, a.z, b.x, b.z, c.x, c.z)
  }
}

export async function loadModel(url: string, { radius, signal, onProgress, hide }: LoadOptions): Promise<LoadedModel> {
  const buffer = await fetchModel(url, { signal, onProgress })
  if (signal?.aborted) throw new Error('cancelado')
  const gltf = await new GLTFLoader().parseAsync(buffer, '')
  if (signal?.aborted) throw new Error('cancelado')
  const chunks = readGlbChunks(buffer)

  const material = createFacadeMaterial()
  const geometries = new Set<BufferGeometry>()
  const dispose = () => {
    geometries.forEach((g) => g.dispose())
    material.dispose()
  }

  // Recentrar en el campus: el modelo cubre ~20 km y su origen no coincide con el hospital.
  const group = new Group()
  group.position.set(-HOSPITAL_LOCAL.x, 0, -HOSPITAL_LOCAL.z)
  group.add(gltf.scene)
  group.updateMatrixWorld(true)

  let buildings = 0
  const bases: BuildingBase[] = []
  const footprints: number[] = []
  const styles: Record<string, number> = {}
  const named = new Map<string, { sx: number; sz: number; n: number; top: number }>()
  const empty: Mesh[] = []
  const v = new Vector3()
  gltf.scene.traverse((o) => {
    if (!(o instanceof Mesh)) return
    for (const m of [o.material].flat() as Material[]) m.dispose() // el material original no llega a la GPU
    o.material = material
    const geometry = o.geometry as BufferGeometry
    rebuildGeometry(o)
    const stats = featureStats(geometry, o.matrixWorld)
    if (!stats) {
      // Sin identificador por edificio no se puede recortar ni clasificar: se conserva entera y neutra.
      buildings += 1
      geometries.add(geometry)
      return
    }
    const keep = new Set<number>()
    for (const [id, s] of stats) {
      const x = s.sx / s.n
      const z = s.sz / s.n
      if (Math.hypot(x, z) > radius) continue
      keep.add(id)
      bases.push([x, z, s.minY])
    }
    if (!keep.size || !keepFeatures(geometry, keep)) {
      geometry.dispose()
      empty.push(o)
      return
    }
    buildings += keep.size
    geometries.add(geometry)

    // Metadatos OSM de cada edificio conservado → familia de fachada, plantas y rótulos.
    const meshIndex = gltf.parser.associations.get(o)?.meshes
      ?? (chunks ? meshIndexByVertexCount(chunks.json, geometry.getAttribute('position').count) : undefined)
    const table = chunks && meshIndex !== undefined ? propertyTableOf(chunks.json, meshIndex) : undefined
    const read = chunks && table !== undefined ? readPropertyTable(chunks.json, chunks.bin, table) : null
    // OSM trae el contorno de un edificio y sus `building:part` superpuestos (caras coplanarias). Las piezas con el mismo
    // nombre comparten base, altura de planta, familia y semilla: sus rejillas de ventanas coinciden y no parpadean.
    const records = new Map<number, BuildingRecord>()
    const groups = new Map<string, { base: number; top: number; levels: number; style: FacadeStyle; seed: number }>()
    const groupKey = (id: number) => records.get(id)?.name ?? `#${id}`
    for (const id of keep) {
      const s = stats.get(id) as FeatureStat
      const record: BuildingRecord = read?.(id) ?? {}
      records.set(id, record)
      const key = groupKey(id)
      const style = classifyBuilding(record)
      const group = groups.get(key)
      if (!group) {
        groups.set(key, { base: s.minY, top: s.maxY, levels: levelsOf(record) ?? 0, style, seed: hash01(id * 131 + (meshIndex ?? 0)) })
        continue
      }
      group.base = Math.min(group.base, s.minY)
      group.top = Math.max(group.top, s.maxY)
      group.levels = Math.max(group.levels, levelsOf(record) ?? 0)
      if (group.style === 'residential') group.style = style
    }
    const perFeature = new Map<number, readonly [base: number, height: number, floor: number, code: number]>()
    for (const id of keep) {
      const s = stats.get(id) as FeatureStat
      const record = records.get(id) as BuildingRecord
      const g = groups.get(groupKey(id)) as { base: number; top: number; levels: number; style: FacadeStyle; seed: number }
      const fh = floorHeight(g.style, g.top - g.base, g.levels || undefined)
      perFeature.set(id, [g.base, s.maxY - g.base, fh, FACADE_STYLES.indexOf(g.style) + g.seed * 0.98])
      styles[g.style] = (styles[g.style] ?? 0) + 1
      if (record.name && isCampusName(record.name)) {
        const entry = named.get(record.name) ?? { sx: 0, sz: 0, n: 0, top: -Infinity }
        entry.sx += s.sx
        entry.sz += s.sz
        entry.n += s.n
        entry.top = Math.max(entry.top, s.maxY)
        named.set(record.name, entry)
      }
    }
    const pos = geometry.getAttribute('position')
    const ids = geometry.getAttribute('_feature_id_0')
    const facade = new Float32Array(pos.count * 4)
    for (let i = 0; i < pos.count; i++) {
      const info = perFeature.get(ids.getX(i))
      if (!info) continue
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld)
      facade[i * 4] = v.y - info[0]
      facade[i * 4 + 1] = info[1]
      facade[i * 4 + 2] = info[2]
      facade[i * 4 + 3] = info[3]
    }
    geometry.setAttribute('facade', new BufferAttribute(facade, 4))
    collectFootprints(geometry, o.matrixWorld, footprints)
    if (hide) {
      const visible = new Set([...keep].filter((id) => !hide(records.get(id) ?? {})))
      if (visible.size < keep.size && !keepFeatures(geometry, visible)) o.visible = false
    }
    o.castShadow = true
    o.receiveShadow = true
  })
  empty.forEach((m) => m.removeFromParent())
  // El modelo es estático: sus matrices se calculan una vez y no en cada fotograma.
  group.traverse((o) => {
    o.updateMatrix()
    o.matrixAutoUpdate = false
  })
  group.updateMatrixWorld(true)

  const landmarks: Landmark[] = [...named].map(([name, e]) => ({ name, ...shortLabel(name), x: e.sx / e.n, z: e.sz / e.n, top: e.top }))

  // Cota del suelo junto al hospital (los vértices más bajos a < 300 m) y recuento de triángulos visibles.
  let groundY = Infinity
  let triangles = 0
  group.traverse((o) => {
    if (!(o instanceof Mesh)) return
    const geo = o.geometry as BufferGeometry
    const pos = geo.getAttribute('position')
    const index = geo.index
    const count = index?.count ?? pos.count
    triangles += count / 3
    for (let k = 0; k < count; k++) {
      v.fromBufferAttribute(pos, index ? index.getX(k) : k).applyMatrix4(o.matrixWorld)
      if (v.x * v.x + v.z * v.z < 300 * 300 && v.y < groundY) groundY = v.y
    }
  })
  return {
    group,
    groundY: Number.isFinite(groundY) ? groundY : 0,
    buildings,
    bases,
    footprints: new Float32Array(footprints),
    landmarks,
    styles,
    triangles: Math.round(triangles),
    dispose,
  }
}
