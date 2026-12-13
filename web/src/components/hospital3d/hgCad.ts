// Hospital General a partir del «Model Tridimensional d'edificacions CAD 3D» del Ajuntament de Barcelona (CC BY 4.0).
//
// Origen: Barri_40_MTM_DWG.dwg (Montbau, 12/11/2026, EPSG:25831, metros), descargado del portal oficial
// (getFile.ashx?prod=146.40.47). Transformaciones (ver docs/tasks/VH-HG-ACCURACY.md):
//   1. DWG → DXF 2018 con ODA File Converter 27.10 (sin cambios de geometría).
//   2. Selección de las 65 entidades MESH cuyo centroide cae dentro de las huellas OSM «1- Hospital General…» de vh2.glb.
//   3. UTM (E, N) → marco del modelo (x ≈ norte, z ≈ este) con la semejanza ajustada por las 12 anclas verificadas
//      (escala 1,01336, giro −1,449°, residuo mediano 4,8 m) y traslación fina de 2 m que maximiza el solape de huellas
//      (IoU 0,805 → 0,833).
//   4. Z del CAD + 22,33 m para que la base coincida con la del HG en vh2.glb (datums verticales distintos).
//   5. Caras del CAD trianguladas en abanico (0 caras descartadas). Sin reconstrucción procedural.
import { BufferAttribute, Group, Mesh } from 'three'
import type { BufferGeometry, Material } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { createFacadeMaterial } from './facade'
import { classifyBuilding, FACADE_STYLES, floorHeight } from './metadata'
import { HG_CAD_URL } from './hgCadSource'

export { HG_CAD_ATTRIBUTION, HG_CAD_URL, hgSourceFromUrl, isHospitalGeneral } from './hgCadSource'
export type { HgCadSource } from './hgCadSource'

/** Plantas del HG según OSM (`building:levels` = 13): solo para dibujar el ritmo de ventanas. */
const HG_LEVELS = 13

export type LoadedHgCad = { group: Group; triangles: number; height: number; dispose: () => void }

/**
 * Carga la malla del CAD (ya en el marco del modelo) y le aplica el material de fachadas del campus, con el atributo
 * `facade` (altura sobre la base, altura total, altura de planta, familia) que usa ese shader.
 */
export async function loadHgCad(url = HG_CAD_URL, signal?: AbortSignal): Promise<LoadedHgCad> {
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`No se ha podido leer la geometría del Hospital General (HTTP ${res.status})`)
  const gltf = await new GLTFLoader().parseAsync(await res.arrayBuffer(), '')
  const material = createFacadeMaterial()
  const geometries: BufferGeometry[] = []
  const group = new Group()
  group.name = 'hospital-general-cad'
  let triangles = 0
  let height = 0
  // Misma familia de fachada que vh2.glb asigna al HG (ladrillo), para que solo cambie la geometría.
  const style = FACADE_STYLES.includes('campus-brick') ? 'campus-brick' : classifyBuilding({ name: '1- Hospital General', building: 'hospital' })
  gltf.scene.updateMatrixWorld(true)
  gltf.scene.traverse((o) => {
    if (!(o instanceof Mesh)) return
    for (const m of [o.material].flat() as Material[]) m.dispose()
    // Normales planas: sin índice, cada triángulo tiene sus vértices (paredes y cubiertas no se suavizan entre sí).
    const geometry = (o.geometry as BufferGeometry).toNonIndexed().applyMatrix4(o.matrixWorld)
    geometry.computeVertexNormals()
    const pos = geometry.getAttribute('position')
    let minY = Infinity, maxY = -Infinity
    for (let i = 0; i < pos.count; i++) {
      minY = Math.min(minY, pos.getY(i))
      maxY = Math.max(maxY, pos.getY(i))
    }
    height = Math.max(height, maxY - minY)
    const fh = floorHeight(style, maxY - minY, HG_LEVELS)
    const code = FACADE_STYLES.indexOf(style) + 0.5 * 0.98
    const facade = new Float32Array(pos.count * 4)
    for (let i = 0; i < pos.count; i++) {
      facade[i * 4] = pos.getY(i) - minY
      facade[i * 4 + 1] = maxY - minY
      facade[i * 4 + 2] = fh
      facade[i * 4 + 3] = code
    }
    geometry.setAttribute('facade', new BufferAttribute(facade, 4))
    triangles += (geometry.index?.count ?? pos.count) / 3
    geometries.push(geometry)
    const mesh = new Mesh(geometry, material)
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.matrixAutoUpdate = false
    group.add(mesh)
  })
  return {
    group,
    triangles: Math.round(triangles),
    height,
    dispose: () => {
      geometries.forEach((g) => g.dispose())
      material.dispose()
    },
  }
}
