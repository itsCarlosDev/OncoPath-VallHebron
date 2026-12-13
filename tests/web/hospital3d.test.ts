// Reconstrucción de la malla de vh2.glb (paredes por pares y cubiertas por anillo) sobre un edificio sintético. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { CAMPUS_ZONE_ORIGIN, CAMPUS_ZONE_SIZE, campusGroundHeight, editableToCampus } from '../../web/src/components/hospital3d/campusCoordinates.ts'
import {
  buildGroundGrid, chamferDistance, decodeDistance, distanceAt, groundTexture, pavingWidth, placeTrees, valueNoise,
} from '../../web/src/components/hospital3d/campusGround.ts'
import { CAMPUS_BOUNDS, CAMPUS_CENTER, CAMPUS_HOME, campusViews, modelToViewer } from '../../web/src/components/hospital3d/campusScene.ts'
import { rebuildIndices } from '../../web/src/components/hospital3d/geo.ts'
import {
  classifyBuilding, floorHeight, isCampusName, levelsOf, meshIndexByVertexCount, propertyTableOf, readGlbChunks,
  readPropertyTable, shortLabel,
} from '../../web/src/components/hospital3d/metadata.ts'
import { createTerrainSampler, type BuildingBase } from '../../web/src/components/hospital3d/terrain.ts'
import { applyCameraAction, clampCamera, panStep } from '../../web/src/components/worldbuilder/render/cameraRig.ts'

// Triangulación en abanico: suficiente para cubiertas convexas sintéticas.
const fan = (ring: number[]) => {
  const out: number[] = []
  for (let i = 1; i + 1 < ring.length / 2; i++) out.push(0, i, i + 1)
  return out
}

/** Caja de 10 x 10 x 6 m con Y arriba, en el orden de extrusión de Cesium: paredes por pares (base, techo) y cubierta. */
function box(feature = 0) {
  const corners: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]]
  const normals: [number, number, number][] = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]]
  const p: number[] = [], n: number[] = [], f: number[] = []
  const add = (x: number, y: number, z: number, nrm: number[]) => (p.push(x, y, z), n.push(...nrm), f.push(feature))
  // La cara 0 se parte: su primer par va al principio y el segundo al final, como en el GLB real (cara que cierra el contorno).
  add(0, 0, 0, normals[0]); add(0, 6, 0, normals[0])
  for (let k = 1; k < 4; k++) {
    const [px, pz] = corners[k]
    // Par final de la cara k-1 y par inicial de la cara k comparten esquina pero no normal.
    add(px, 0, pz, normals[k - 1]); add(px, 6, pz, normals[k - 1])
    add(px, 0, pz, normals[k]); add(px, 6, pz, normals[k])
  }
  add(0, 0, 0, normals[3]); add(0, 6, 0, normals[3])
  // Cubierta.
  for (const [x, z] of corners) add(x, 6, z, [0, 1, 0])
  return { positions: p, normals: n, features: f, up: [0, 1, 0] as const }
}

const faceNormal = (p: number[], a: number, b: number, c: number) => {
  const u = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]]
  const v = [p[c * 3] - p[a * 3], p[c * 3 + 1] - p[a * 3 + 1], p[c * 3 + 2] - p[a * 3 + 2]]
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
}

test('reconstruye 4 paredes y la cubierta, incluida la cara que cierra el contorno', () => {
  const mesh = box()
  const idx = rebuildIndices(mesh, fan)
  assert.equal(idx.length / 3, 4 * 2 + 2)
  assert.ok(idx.every((i) => i >= 0 && i < mesh.positions.length / 3))
})

test('cada triángulo mira hacia la normal de sus vértices', () => {
  const mesh = box()
  const idx = rebuildIndices(mesh, fan)
  for (let t = 0; t < idx.length; t += 3) {
    const fn = faceNormal(mesh.positions, idx[t], idx[t + 1], idx[t + 2])
    const vn = mesh.normals.slice(idx[t] * 3, idx[t] * 3 + 3)
    assert.ok(fn[0] * vn[0] + fn[1] * vn[1] + fn[2] * vn[2] > 0, `triángulo ${t / 3} invertido`)
  }
})

test('no mezcla pares de edificios distintos', () => {
  const a = box(1)
  const b = box(2)
  const offset = a.positions.length / 3
  const mesh = {
    positions: [...a.positions, ...b.positions.map((v, i) => (i % 3 === 0 ? v + 50 : v))],
    normals: [...a.normals, ...b.normals],
    features: [...a.features, ...b.features],
    up: [0, 1, 0] as const,
  }
  const idx = rebuildIndices(mesh, fan)
  assert.equal(idx.length / 3, 2 * (4 * 2 + 2))
  for (let t = 0; t < idx.length; t += 3) {
    const sides = new Set([idx[t], idx[t + 1], idx[t + 2]].map((i) => i < offset))
    assert.equal(sides.size, 1)
  }
})

/**
 * Prisma de planta arbitraria (anillos antihorarios vistos desde +Y) en el orden de Cesium: cada contorno empieza a mitad de
 * su cara de cierre y repite el par de cada esquina con la normal de la cara siguiente. Sin cubierta.
 */
function prism(rings: [number, number][][], feature = 0, height = 6) {
  const p: number[] = [], n: number[] = [], f: number[] = []
  const add = (x: number, y: number, z: number, nrm: number[]) => (p.push(x, y, z), n.push(...nrm), f.push(feature))
  for (const ring of rings) {
    const normal = (k: number) => {
      const [ax, az] = ring[k], [bx, bz] = ring[(k + 1) % ring.length]
      const len = Math.hypot(bx - ax, bz - az)
      return [(bz - az) / len, 0, -(bx - ax) / len] // exterior de un anillo antihorario en (x, z)
    }
    const last = ring.length - 1
    add(ring[0][0], 0, ring[0][1], normal(last)); add(ring[0][0], height, ring[0][1], normal(last))
    for (let k = 0; k < ring.length; k++) {
      const [x0, z0] = ring[k], [x1, z1] = ring[(k + 1) % ring.length]
      if (k === last) {
        add(x0, 0, z0, normal(k)); add(x0, height, z0, normal(k))
        break
      }
      add(x0, 0, z0, normal(k)); add(x0, height, z0, normal(k))
      add(x1, 0, z1, normal(k)); add(x1, height, z1, normal(k))
    }
  }
  return { positions: p, normals: n, features: f, up: [0, 1, 0] as const }
}

/** Cada triángulo de pared es coplanario con su fachada: un paño que cruzara el edificio tendría otra orientación. */
function assertFacadeAligned(mesh: ReturnType<typeof prism>, idx: number[]) {
  for (let t = 0; t < idx.length; t += 3) {
    const fn = faceNormal(mesh.positions, idx[t], idx[t + 1], idx[t + 2])
    const len = Math.hypot(fn[0], fn[1], fn[2])
    const vn = mesh.normals.slice(idx[t] * 3, idx[t] * 3 + 3)
    assert.ok((fn[0] * vn[0] + fn[1] * vn[1] + fn[2] * vn[2]) / len > 0.999, `triángulo ${t / 3} cruza el edificio`)
  }
}

test('planta en U con fachadas paralelas y cara de cierre partida: una cara por lado, sin paños que crucen', () => {
  // U abierta hacia +z: las caras con normal -z (fondo y extremos de los brazos) y +z se repiten en varios lados.
  const u: [number, number][] = [[0, 0], [0, 30], [10, 30], [10, 10], [20, 10], [20, 30], [30, 30], [30, 0]]
  const ccw = [...u].reverse() as [number, number][]
  // Empieza en una esquina cuya cara de cierre comparte normal con otras caras (el caso que se desfasaba).
  const mesh = prism([[...ccw.slice(3), ...ccw.slice(0, 3)]])
  const idx = rebuildIndices(mesh, fan)
  assert.equal(idx.length / 3, 8 * 2)
  assertFacadeAligned(mesh, idx)
})

test('dos contornos del mismo edificio con la misma normal no se unen entre sí', () => {
  const a: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]]
  const b: [number, number][] = a.map(([x, z]) => [x + 25, z + 4])
  const mesh = prism([[...a].reverse() as [number, number][], [...b].reverse() as [number, number][]])
  const idx = rebuildIndices(mesh, fan)
  assert.equal(idx.length / 3, 2 * 4 * 2)
  assertFacadeAligned(mesh, idx)
})

test('ignora vértices que no siguen el patrón en vez de inventar caras', () => {
  const mesh = { positions: [0, 0, 0, 5, 3, 1, 9, 0, 2], normals: [1, 0, 0, 1, 0, 0, 1, 0, 0], features: [0, 0, 0], up: [0, 1, 0] as const }
  assert.deepEqual(rebuildIndices(mesh, fan), [])
})

test('la zona editable mantiene escala métrica y usa una cota dependiente de Z', () => {
  const half = CAMPUS_ZONE_SIZE / 2
  const north = editableToCampus([-half, 0, -half])
  const south = editableToCampus([half, 0, half])
  assert.deepEqual(editableToCampus([0, 0, 0]), CAMPUS_ZONE_ORIGIN)
  assert.equal(south[0] - north[0], 96)
  assert.equal(south[2] - north[2], 96)
  assert.ok(north[1] - south[1] > 6)
  assert.equal(editableToCampus([half, 2, half])[1] - south[1], 2)
})

// ---------------------------------------------------------------------------------------------------------------
// VH-3D-02 · Metadatos OSM del GLB, suelo, terreno, cámara y composición. Datos sintéticos.

/** GLB mínimo con EXT_structural_metadata: una tabla con `name` (cadena, offsets UINT16) y `building:levels` (INT8). */
function syntheticGlb(names: (string | null)[], levels: number[]) {
  const enc = new TextEncoder()
  const strings = names.map((n) => enc.encode(n ?? 'null'))
  const values = new Uint8Array(strings.reduce((s, b) => s + b.length, 0))
  const offsets = new Uint16Array(names.length + 1)
  let at = 0
  strings.forEach((b, i) => {
    offsets[i] = at
    values.set(b, at)
    at += b.length
  })
  offsets[names.length] = at
  const levelBytes = new Int8Array(levels)
  const parts = [values, new Uint8Array(offsets.buffer), new Uint8Array(levelBytes.buffer)]
  const views: { byteOffset: number; byteLength: number }[] = []
  let length = 0
  for (const p of parts) {
    views.push({ byteOffset: length, byteLength: p.length })
    length += Math.ceil(p.length / 4) * 4
  }
  const bin = new Uint8Array(length)
  parts.forEach((p, i) => bin.set(p, views[i].byteOffset))
  const json = {
    asset: { version: '2.0' },
    bufferViews: views,
    accessors: [{ count: 10 }, { count: 24 }],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0 }, extensions: { EXT_mesh_features: { featureIds: [{ propertyTable: 0 }] } } }] },
      { primitives: [{ attributes: { POSITION: 1 } }] },
    ],
    extensions: {
      EXT_structural_metadata: {
        schema: { classes: { c: { properties: {
          name: { type: 'STRING', noData: 'null' },
          'building:levels': { type: 'SCALAR', componentType: 'INT8', noData: -1 },
        } } } },
        propertyTables: [{ class: 'c', count: names.length, properties: {
          name: { values: 0, stringOffsets: 1, stringOffsetType: 'UINT16' },
          'building:levels': { values: 2 },
        } }],
      },
    },
  }
  const jsonBytes = enc.encode(JSON.stringify(json))
  const jsonLength = Math.ceil(jsonBytes.length / 4) * 4
  const out = new Uint8Array(12 + 8 + jsonLength + 8 + bin.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, out.length, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, 0x4e4f534a, true)
  out.fill(0x20, 20, 20 + jsonLength)
  out.set(jsonBytes, 20)
  view.setUint32(20 + jsonLength, bin.length, true)
  view.setUint32(24 + jsonLength, 0x004e4942, true)
  out.set(bin, 28 + jsonLength)
  return out.buffer
}

test('lee nombres y plantas OSM de la tabla de propiedades del GLB y respeta noData', () => {
  const chunks = readGlbChunks(syntheticGlb(["1- Hospital General Vall d'Hebron", null, 'Bloc 3'], [13, -1, 12]))
  assert.ok(chunks)
  assert.equal(propertyTableOf(chunks.json, 0), 0)
  assert.equal(propertyTableOf(chunks.json, 1), undefined)
  const read = readPropertyTable(chunks.json, chunks.bin, 0)
  assert.ok(read)
  assert.deepEqual(read(0), { name: "1- Hospital General Vall d'Hebron", 'building:levels': '13' })
  assert.deepEqual(read(1), {})
  assert.deepEqual(read(2), { name: 'Bloc 3', 'building:levels': '12' })
  assert.deepEqual(read(99), {}, 'un id fuera de la tabla no lee memoria ajena')
})

test('rechaza un archivo que no es GLB y una tabla inexistente', () => {
  assert.equal(readGlbChunks(new ArrayBuffer(40)), null)
  const chunks = readGlbChunks(syntheticGlb(['a'], [1]))
  assert.ok(chunks)
  assert.equal(readPropertyTable(chunks.json, chunks.bin, 5), null)
})

test('identifica la malla glTF por su número de vértices solo si es única', () => {
  const chunks = readGlbChunks(syntheticGlb(['a'], [1]))
  assert.ok(chunks)
  assert.equal(meshIndexByVertexCount(chunks.json, 24), 1)
  assert.equal(meshIndexByVertexCount(chunks.json, 7), undefined)
  const duplicated = { ...chunks.json, accessors: [{ count: 5 }, { count: 5 }] }
  assert.equal(meshIndexByVertexCount(duplicated, 5), undefined)
})

test('clasifica edificios por etiquetas OSM', () => {
  assert.equal(classifyBuilding({ name: "1- Hospital General Vall d'Hebron", 'building:material': 'brick' }), 'campus-brick')
  assert.equal(classifyBuilding({ building: 'hospital' }), 'campus')
  assert.equal(classifyBuilding({ amenity: 'clinic' }), 'campus')
  assert.equal(classifyBuilding({ healthcare: 'hospital' }), 'campus')
  // Una consulta o farmacia del barrio no recibe la fachada hospitalaria.
  assert.equal(classifyBuilding({ healthcare: 'doctor', building: 'apartments' }), 'residential')
  assert.equal(classifyBuilding({ healthcare: 'pharmacy' }), 'residential')
  assert.equal(classifyBuilding({ building: 'university' }), 'civic')
  assert.equal(classifyBuilding({ amenity: 'library', building: 'yes' }), 'civic')
  assert.equal(classifyBuilding({ building: 'warehouse' }), 'service')
  assert.equal(classifyBuilding({ building: 'apartments' }), 'residential')
  assert.equal(classifyBuilding({}), 'residential')
  assert.ok(isCampusName("17- Mòdul C (Consultes Externes) Vall d'Hebron"))
  assert.ok(!isCampusName('Bloc 3'))
})

test('plantas y altura de planta: OSM cuando es coherente, típica si no', () => {
  assert.equal(levelsOf({ 'building:levels': '13' }), 13)
  assert.equal(levelsOf({ 'part#building:levels': '4.0' }), 4)
  assert.equal(levelsOf({ 'building:levels': '0' }), undefined)
  assert.equal(levelsOf({ 'building:levels': 'dos' }), undefined)
  assert.equal(floorHeight('campus', 36, 9), 4)
  assert.equal(floorHeight('residential', 36, 12), 3)
  // 36 m / 13 plantas = 2,77 m: incoherente, se usa la típica del hospital.
  assert.equal(floorHeight('campus-brick', 36, 13), 3.9)
  assert.equal(floorHeight('residential', 9), 3.05)
})

test('rótulos cortos a partir de los nombres OSM del campus', () => {
  assert.deepEqual(shortLabel("1- Hospital General Vall d'Hebron"), { number: '1', label: 'Hospital General' })
  assert.deepEqual(shortLabel("10- (VHIO) Institut d'Oncologia Vall d'Hebron"), { number: '10', label: 'VHIO' })
  assert.deepEqual(shortLabel('4- HOSPITAL DE TRAUMATOLOGÍA, REHABILITACIÓ CREMATS'), { number: '4', label: 'Hospital de traumatología' })
  assert.deepEqual(shortLabel('2- HOSPITAL INFANTIL / 3- HOSPITAL DE LA DONA'), { number: '2', label: 'Hospital infantil · Hospital de la dona' })
  assert.deepEqual(shortLabel('Bloc 3'), { number: undefined, label: 'Bloc 3' })
})

/** Cuadrado de lado `side` centrado en (cx, cz) como dos triángulos en planta. */
const square = (cx: number, cz: number, side: number) => {
  const h = side / 2
  return [cx - h, cz - h, cx + h, cz - h, cx + h, cz + h, cx - h, cz - h, cx + h, cz + h, cx - h, cz + h]
}

test('la rejilla de huellas marca el edificio y mide la distancia en metros', () => {
  const grid = buildGroundGrid(square(0, 0, 20), 100, 2)
  assert.equal(grid.size, 100)
  assert.equal(distanceAt(grid, 0, 0), 0)
  assert.equal(distanceAt(grid, 9, -9), 0)
  const d = distanceAt(grid, 31, 0)
  assert.ok(Math.abs(d - 21) <= 2.5, `distancia ${d}`)
  assert.equal(distanceAt(grid, 500, 0), 1e9, 'fuera de la rejilla')
})

test('la transformada de distancia en chaflán se aproxima a la euclídea', () => {
  const size = 41
  const occupied = new Uint8Array(size * size)
  occupied[20 * size + 20] = 1
  const d = chamferDistance(occupied, size, 1)
  for (const [x, z] of [[40, 20], [40, 40], [30, 37]]) {
    const exact = Math.hypot(x - 20, z - 20)
    assert.ok(Math.abs(d[z * size + x] - exact) / exact < 0.09, `(${x}, ${z})`)
  }
})

test('la textura del suelo lleva jardín en RGB y la distancia a las huellas en alfa', () => {
  const grid = buildGroundGrid(square(0, 0, 20), 60, 2)
  const tex = groundTexture(grid)
  assert.equal(tex.length, grid.size * grid.size * 4)
  const px = (x: number, z: number) => {
    const i = (Math.floor((z + 60) / 2) * grid.size + Math.floor((x + 60) / 2)) * 4
    return [tex[i], tex[i + 1], tex[i + 2], tex[i + 3]]
  }
  assert.equal(px(0, 0)[3], 0, 'dentro de la huella la distancia es 0')
  // A 3 m de la fachada (x = 13): la distancia codificada coincide con la medida (± una celda).
  assert.ok(Math.abs(decodeDistance(px(13, 0)[3]) - 3) <= 2)
  assert.equal(px(55, 55)[3], 255, 'más allá del rango se satura')
  // El jardín tira a verde o a tierra (G > B claramente).
  const garden = px(45, 45)
  assert.ok(garden[1] - garden[2] > 20)
  assert.ok(pavingWidth(0, 0) > pavingWidth(600, 0))
})

test('los árboles se colocan de forma determinista, fuera de huellas, pavimento y zonas excluidas', () => {
  const footprints = [...square(0, 0, 40), ...square(120, -80, 30)]
  const grid = buildGroundGrid(footprints, 300, 2)
  const options = { spacing: 6, radius: 280, clearance: 5, keepOut: [{ center: [-100, 100] as const, half: 40 }], maxTrees: 5000 }
  const a = placeTrees(grid, options)
  const b = placeTrees(grid, options)
  assert.ok(a.length > 50)
  assert.deepEqual(a, b)
  for (const tree of a) {
    assert.ok(distanceAt(grid, tree.x, tree.z) >= Math.max(5, pavingWidth(tree.x, tree.z) + 1.2), 'copa sobre fachada o acera')
    assert.ok(!(Math.abs(tree.x + 100) < 40 && Math.abs(tree.z - 100) < 40), 'árbol en la zona editable')
    assert.ok(Math.hypot(tree.x, tree.z) <= 280)
    assert.ok(tree.variant >= 0 && tree.variant < 3 && tree.scale >= 0.8 && tree.scale <= 1.3)
  }
  const capped = placeTrees(grid, { ...options, maxTrees: 10 })
  assert.equal(capped.length, 10)
  // Se conservan los más cercanos al centro.
  const farthest = Math.max(...capped.map((t) => Math.hypot(t.x, t.z)))
  assert.ok(a.filter((t) => Math.hypot(t.x, t.z) < farthest).length <= 10)
})

test('el ruido de valor es suave, acotado y determinista', () => {
  for (let i = 0; i < 200; i++) {
    const v = valueNoise(i * 0.37, i * 0.11, 3)
    assert.ok(v >= 0 && v <= 1)
    assert.ok(Math.abs(valueNoise(i * 0.37 + 0.01, i * 0.11, 3) - v) < 0.05)
  }
  assert.equal(valueNoise(4.2, 7.9, 1), valueNoise(4.2, 7.9, 1))
})

test('el terreno queda bajo la zona editable, sigue las bases y descarta bases anómalas', () => {
  const zone = { center: [0, 0] as const, half: 20, height: () => 100 }
  const bases: BuildingBase[] = [[100, 0, 104], [100, 30, 104], [-200, 0, 400]]
  const sample = createTerrainSampler(bases, zone)
  assert.equal(sample(0, 0), 100 - 0.3)
  assert.equal(sample(15, -15), 100 - 0.3)
  // Junto a un edificio la cota se acerca a su base (con el pie ligeramente enterrado).
  const near = sample(100, 5)
  assert.ok(near > 103 && near < 104.5, `cota ${near}`)
  // La base a 300 m de desnivel se ignora: el terreno no se dispara.
  assert.ok(sample(-200, 0) < 110)
  // Transición continua al salir de la zona.
  const edge = sample(20.01, 0)
  assert.ok(Math.abs(edge - (100 - 0.3)) < 0.05)
})

test('la cámara del fondo respeta sus límites y restablece a su posición de inicio', () => {
  const environment = { camera: { target: [0, 1, 0], distance: 110, polar: 0.93, azimuth: 0.55 } } as unknown as Parameters<typeof applyCameraAction>[2]
  const backdrop = { bounds: CAMPUS_BOUNDS, home: CAMPUS_HOME }
  assert.deepEqual(clampCamera(CAMPUS_HOME, 96, 96, 1100, CAMPUS_BOUNDS), CAMPUS_HOME, 'el inicio cabe en los límites')
  const reset = applyCameraAction({ target: [0, 0, 0], distance: 50, polar: 1, azimuth: 0 }, { type: 'reset' }, environment, 96, 96, 1100, backdrop)
  assert.deepEqual(reset, CAMPUS_HOME)
  // Sin fondo se conserva el comportamiento del World Builder.
  assert.deepEqual(applyCameraAction(CAMPUS_HOME, { type: 'reset' }, environment), clampCamera(environment.camera))
  const far = clampCamera({ target: [5000, 500, 0], distance: 5000, polar: 3, azimuth: 1 }, 96, 96, 1100, CAMPUS_BOUNDS)
  assert.ok(Math.hypot(far.target[0] - CAMPUS_BOUNDS.center[0], far.target[2] - CAMPUS_BOUNDS.center[1]) <= CAMPUS_BOUNDS.pan + 1e-6)
  assert.equal(far.target[1], CAMPUS_BOUNDS.maxY)
  assert.equal(far.distance, 1100)
  assert.equal(far.polar, CAMPUS_BOUNDS.maxPolar)
  assert.ok(panStep(500, CAMPUS_BOUNDS) > panStep(50, CAMPUS_BOUNDS))
  assert.equal(panStep(500), 1.2)
})

test('composición del campus: marco del visor y vistas predefinidas', () => {
  assert.deepEqual(modelToViewer(CAMPUS_ZONE_ORIGIN), [0, 0, 0])
  assert.equal(CAMPUS_CENTER[0], -CAMPUS_ZONE_ORIGIN[0])
  assert.equal(CAMPUS_CENTER[1], campusGroundHeight(CAMPUS_CENTER[0], CAMPUS_CENTER[2]))
  const withMain = campusViews([{ name: "1- Hospital General Vall d'Hebron", x: -10, z: 145, top: 230 }])
  assert.deepEqual(withMain.map((v) => v.id), ['campus', 'detail', 'zone', 'plan'])
  const detail = withMain[1].camera
  assert.equal(detail.target[0], -10 - CAMPUS_ZONE_ORIGIN[0])
  assert.equal(detail.target[2], 145 - CAMPUS_ZONE_ORIGIN[2])
  assert.deepEqual(campusViews([]).map((v) => v.id), ['campus', 'zone', 'plan'])
  for (const view of withMain) {
    assert.deepEqual(clampCamera(view.camera, 96, 96, 1100, CAMPUS_BOUNDS), view.camera, `la vista ${view.id} cabe en los límites`)
  }
})
