import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import {
  BufferAttribute, Color, CylinderGeometry, IcosahedronGeometry, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3,
} from 'three'
import type { BufferGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { hash2, TREE_VARIANTS, type TreePlacement } from './campusGround'
import { noRaycast } from './raycast'

const TRUNK = '#6b5442'

/** Pieza con color por vértice: el tronco y la copa comparten una sola malla por especie. */
function painted(geometry: BufferGeometry, hex: string, jitter = 0, seed = 0): BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  const pos = g.getAttribute('position')
  const colors = new Float32Array(pos.count * 3)
  const base = new Color(hex)
  const c = new Color()
  for (let i = 0; i < pos.count; i++) {
    // Variación por altura y ruido determinista: la copa no se ve de un color plano.
    const k = 1 + (hash2(Math.round(pos.getX(i) * 7), Math.round(pos.getY(i) * 7) + Math.round(pos.getZ(i) * 13), seed) - 0.5) * jitter
    c.copy(base).multiplyScalar(k * (0.86 + 0.14 * Math.min(1, Math.max(0, pos.getY(i) / 6))))
    c.toArray(colors, i * 3)
  }
  g.setAttribute('color', new BufferAttribute(colors, 3))
  g.deleteAttribute('uv')
  return g
}

/** Copa irregular: icosaedro con desplazamiento radial determinista. */
function crown(radius: number, detail: number, seed: number): IcosahedronGeometry {
  const g = new IcosahedronGeometry(radius, detail)
  const pos = g.getAttribute('position')
  const v = new Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    const n = 0.86 + 0.28 * hash2(Math.round(v.x * 3), Math.round(v.y * 3) * 31 + Math.round(v.z * 3), seed)
    pos.setXYZ(i, v.x * n, v.y * n, v.z * n)
  }
  g.computeVertexNormals()
  return g
}

/** Geometría de cada especie (en metros, base en y = 0). */
function createTreeGeometries(): BufferGeometry[] {
  // 0 · Pino piñonero: tronco alto y copa ancha aplanada, muy característico del paisaje mediterráneo.
  const pineTrunk = new CylinderGeometry(0.18, 0.3, 7, 6).translate(0, 3.5, 0)
  const pineCrown = crown(3.4, 1, 1).scale(1.25, 0.42, 1.25).translate(0, 7.4, 0)
  // 1 · Frondoso redondeado (plátano, almez, encina).
  const roundTrunk = new CylinderGeometry(0.16, 0.24, 3.2, 6).translate(0, 1.6, 0)
  const roundCrown = crown(2.6, 1, 2).scale(1, 0.92, 1).translate(0, 4.6, 0)
  // 2 · Ciprés: copa estrecha y alta.
  const cypressTrunk = new CylinderGeometry(0.12, 0.16, 1.2, 5).translate(0, 0.6, 0)
  const cypressCrown = crown(1, 1, 3).scale(1, 3.6, 1).translate(0, 4.2, 0)
  const species = [
    [painted(pineTrunk, TRUNK), painted(pineCrown, '#556d3e', 0.22, 4)],
    [painted(roundTrunk, TRUNK), painted(roundCrown, '#5f7c46', 0.24, 5)],
    [painted(cypressTrunk, TRUNK), painted(cypressCrown, '#3f5533', 0.18, 6)],
  ]
  return species.map((parts) => mergeGeometries(parts) as BufferGeometry)
}

/** Árboles instanciados (una llamada de dibujo por especie), en el marco del modelo. */
export function CampusTrees({ trees, height }: { trees: readonly TreePlacement[]; height: (x: number, z: number) => number }) {
  const geometries = useMemo(() => createTreeGeometries(), [])
  const material = useMemo(() => new MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }), [])
  useEffect(() => () => {
    geometries.forEach((g) => g.dispose())
    material.dispose()
  }, [geometries, material])

  const byVariant = useMemo(() => {
    const groups: TreePlacement[][] = Array.from({ length: TREE_VARIANTS }, () => [])
    for (const tree of trees) groups[tree.variant % TREE_VARIANTS].push(tree)
    return groups
  }, [trees])

  return (
    <>
      {byVariant.map((list, variant) => list.length > 0 && (
        <TreeBatch key={variant} geometry={geometries[variant]} material={material} trees={list} height={height} />
      ))}
    </>
  )
}

function TreeBatch({ geometry, material, trees, height }: {
  geometry: BufferGeometry
  material: MeshStandardMaterial
  trees: readonly TreePlacement[]
  height: (x: number, z: number) => number
}) {
  const ref = useRef<InstancedMesh>(null)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const m = new Matrix4()
    const q = new Quaternion()
    const up = new Vector3(0, 1, 0)
    const p = new Vector3()
    const s = new Vector3()
    const tint = new Color()
    trees.forEach((tree, i) => {
      // Se entierra un poco la base para que no flote en pendiente.
      p.set(tree.x, height(tree.x, tree.z) - 0.15, tree.z)
      q.setFromAxisAngle(up, tree.rotation)
      s.setScalar(tree.scale)
      mesh.setMatrixAt(i, m.compose(p, q, s))
      const k = 0.88 + 0.24 * hash2(Math.round(tree.x), Math.round(tree.z), 9)
      mesh.setColorAt(i, tint.setRGB(k, k * (0.97 + 0.06 * hash2(i, 1, 10)), k * 0.96))
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [height, trees])

  return (
    <instancedMesh
      ref={ref}
      args={[geometry, material, trees.length]}
      castShadow
      receiveShadow
      raycast={noRaycast}
      matrixAutoUpdate={false}
    />
  )
}
