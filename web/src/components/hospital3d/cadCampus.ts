// Segunda fuente del campus, para cuando `vh2.glb` no está instalado (no se puede redistribuir): volúmenes del CAD 3D
// municipal (© Ajuntament de Barcelona, CC BY 4.0) con rótulos según huellas de OpenStreetMap. Lo genera
// `scripts/build_campus_cad.py` ya en el marco de `loadModel`, así que devuelve el mismo `LoadedModel`.
import { BufferAttribute, Group, Mesh } from 'three'
import type { BufferGeometry, Material } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { createFacadeMaterial } from './facade'
import { classifyBuilding, FACADE_STYLES, floorHeight, hash01, shortLabel } from './metadata'
import { collectFootprints, fetchModel, type Landmark, type LoadedModel, type LoadOptions } from './model'
import type { BuildingBase } from './terrain'

export const CAD_CAMPUS_URL = '/models/campus-cad/campus.glb'
export const CAD_CAMPUS_ATTRIBUTION = 'Volúmenes adaptados del CAD 3D © Ajuntament de Barcelona (CC BY 4.0)'

type Extent = { sx: number; sz: number; n: number; minY: number; maxY: number }

export async function loadCadCampus(url: string, { signal, onProgress }: Omit<LoadOptions, 'hide' | 'radius'> = {}): Promise<LoadedModel> {
  const buffer = await fetchModel(url, { signal, onProgress })
  if (signal?.aborted) throw new Error('cancelado')
  const gltf = await new GLTFLoader().parseAsync(buffer, '')
  if (signal?.aborted) throw new Error('cancelado')

  let source: Mesh | undefined
  gltf.scene.updateMatrixWorld(true)
  gltf.scene.traverse((o) => {
    if (o instanceof Mesh) source = o
  })
  const ids = source?.geometry.getAttribute('_building')
  const records = (gltf.parser.json as { meshes?: { extras?: { buildings?: { name?: string }[] } }[] }).meshes?.[0]?.extras?.buildings
  if (!source || !ids || !records) throw new Error('El modelo 3D del campus no tiene el formato esperado')
  for (const m of [source.material].flat() as Material[]) m.dispose()

  // Sin índice: normales planas, sin suavizar paredes con cubiertas.
  const geometry = (source.geometry as BufferGeometry).toNonIndexed().applyMatrix4(source.matrixWorld)
  geometry.computeVertexNormals()
  const pos = geometry.getAttribute('position')
  const feature = geometry.getAttribute('_building')

  const extents = new Map<number, Extent>()
  for (let i = 0; i < pos.count; i++) {
    const id = feature.getX(i)
    let e = extents.get(id)
    if (!e) extents.set(id, (e = { sx: 0, sz: 0, n: 0, minY: Infinity, maxY: -Infinity }))
    e.sx += pos.getX(i)
    e.sz += pos.getZ(i)
    e.n += 1
    e.minY = Math.min(e.minY, pos.getY(i))
    e.maxY = Math.max(e.maxY, pos.getY(i))
  }

  // Los volúmenes de un mismo edificio comparten base, familia y rejilla de ventanas.
  const named = new Map<string, { sx: number; sz: number; weight: number; base: number; top: number }>()
  for (const [id, e] of extents) {
    const name = records[id]?.name
    if (!name) continue
    const g = named.get(name) ?? { sx: 0, sz: 0, weight: 0, base: Infinity, top: -Infinity }
    g.sx += e.sx
    g.sz += e.sz
    g.weight += e.n
    g.base = Math.min(g.base, e.minY)
    g.top = Math.max(g.top, e.maxY)
    named.set(name, g)
  }

  const bases: BuildingBase[] = []
  const styles: Record<string, number> = {}
  const info = new Map<number, readonly [base: number, height: number, floor: number, code: number]>()
  for (const [id, e] of extents) {
    const name = records[id]?.name
    const group = name ? named.get(name) : undefined
    const style = name?.startsWith('1-') ? 'campus-brick' : classifyBuilding({ name })
    const base = group?.base ?? e.minY
    const seed = name ? hash01(name.length * 131) : hash01(id * 131)
    info.set(id, [base, e.maxY - base, floorHeight(style, (group?.top ?? e.maxY) - base), FACADE_STYLES.indexOf(style) + seed * 0.98])
    styles[style] = (styles[style] ?? 0) + 1
    bases.push([e.sx / e.n, e.sz / e.n, e.minY])
  }
  const facade = new Float32Array(pos.count * 4)
  let groundY = Infinity
  for (let i = 0; i < pos.count; i++) {
    const [base, height, floor, code] = info.get(feature.getX(i))!
    facade.set([pos.getY(i) - base, height, floor, code], i * 4)
    if (pos.getX(i) ** 2 + pos.getZ(i) ** 2 < 300 * 300) groundY = Math.min(groundY, pos.getY(i))
  }
  geometry.setAttribute('facade', new BufferAttribute(facade, 4))

  const material = createFacadeMaterial()
  const mesh = new Mesh(geometry, material)
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.matrixAutoUpdate = false
  const group = new Group()
  group.name = 'campus-cad'
  group.matrixAutoUpdate = false
  group.add(mesh)
  group.updateMatrixWorld(true)

  const footprints: number[] = []
  collectFootprints(geometry, mesh.matrixWorld, footprints)
  const landmarks: Landmark[] = [...named].map(([name, g]) => ({ name, ...shortLabel(name), x: g.sx / g.weight, z: g.sz / g.weight, top: g.top }))

  return {
    group,
    groundY: Number.isFinite(groundY) ? groundY : 0,
    buildings: extents.size,
    bases,
    footprints: new Float32Array(footprints),
    landmarks,
    styles,
    triangles: pos.count / 3,
    dispose: () => {
      geometry.dispose()
      material.dispose()
    },
  }
}
