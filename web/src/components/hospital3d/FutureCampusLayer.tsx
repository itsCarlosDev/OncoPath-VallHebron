import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { BoxGeometry, Color, InstancedMesh, MeshStandardMaterial, Object3D, Vector3 } from 'three'
import { TEIXONERA_INFO, TEIXONERA_MASSING as M, TEIXONERA_SITE as SITE, teixoneraFootprint, teixoneraRotationY } from './futureCampus'

type Height = (x: number, z: number) => number

/** Lamas verticales alrededor de un prisma (marco local: x = lado largo, z = ancho). Variación de profundidad y tono como en el render. */
function louvreLayout(length: number, width: number, spacing: number) {
  const out: { x: number; z: number; ry: number; depth: number; tone: number }[] = []
  const sides: [number, number, number, number, number][] = [
    // [x0, z0, dx, dz, giro] recorriendo cada fachada
    [-length / 2, -width / 2, 1, 0, 0],
    [length / 2, -width / 2, 0, 1, Math.PI / 2],
    [length / 2, width / 2, -1, 0, 0],
    [-length / 2, width / 2, 0, -1, Math.PI / 2],
  ]
  let k = 0
  for (const [x0, z0, dx, dz, ry] of sides) {
    const len = Math.abs(dx) * length + Math.abs(dz) * width
    const n = Math.floor(len / spacing)
    for (let i = 1; i < n; i++) {
      const t = i * spacing
      const nx = dz, nz = -dx // normal exterior
      const h = Math.sin(k * 12.9898) * 43758.5453
      const r = h - Math.floor(h)
      out.push({ x: x0 + dx * t + nx * 0.45, z: z0 + dz * t + nz * 0.45, ry, depth: 0.5 + r * 0.6, tone: r })
      k++
    }
  }
  return out
}

const unitBox = new BoxGeometry(1, 1, 1)
const scratch = new Object3D()
const tint = new Color()

function Louvres({ length, width, y0, height }: { length: number; width: number; y0: number; height: number }) {
  const mesh = useRef<InstancedMesh>(null)
  const layout = useMemo(() => louvreLayout(length, width, M.louvreSpacing), [length, width])
  const material = useMemo(() => new MeshStandardMaterial({ color: '#ffffff', roughness: 0.55, metalness: 0.35 }), [])
  useEffect(() => () => material.dispose(), [material])
  useLayoutEffect(() => {
    const target = mesh.current
    if (!target) return
    layout.forEach((l, i) => {
      scratch.position.set(l.x, y0 + height / 2, l.z)
      scratch.rotation.set(0, l.ry, 0)
      scratch.scale.set(0.22, height, l.depth)
      scratch.updateMatrix()
      target.setMatrixAt(i, scratch.matrix)
      target.setColorAt(i, tint.set('#a8845f').lerp(new Color('#d2b48c'), l.tone * 0.6))
    })
    target.instanceMatrix.needsUpdate = true
    if (target.instanceColor) target.instanceColor.needsUpdate = true
  }, [height, layout, y0])
  return <instancedMesh ref={mesh} args={[unitBox, material, layout.length]} castShadow receiveShadow dispose={null} />
}

const projected = new Vector3()

/**
 * Volumetría conceptual del nuevo edificio ambulatorio (TO-BE), en el marco del modelo (mismo grupo que la vegetación).
 * No sustituye ni modifica el GLB del campus: es una capa aparte que solo se monta en el modo «Campus futuro».
 */
export function FutureCampusLayer({ height, offset, label }: { height: Height; offset: readonly [number, number, number]; label: RefObject<HTMLDivElement | null> }) {
  const { center, length, width } = SITE
  // Apoyo: la cota más baja del terreno bajo la huella, para que el zócalo no flote en la pendiente.
  const base = useMemo(() => Math.min(...teixoneraFootprint().map((p) => height(p.x, p.z)), height(center.x, center.z)) - 0.3, [center, height])
  const podiumH = M.podiumFloors * M.podiumFloorHeight
  const upperH = M.upperFloors * M.upperFloorHeight
  const materials = useMemo(() => ({
    glass: new MeshStandardMaterial({ color: '#3b4148', roughness: 0.25, metalness: 0.4 }),
    podium: new MeshStandardMaterial({ color: '#2f3338', roughness: 0.3, metalness: 0.35, emissive: '#3a2a16', emissiveIntensity: 0.35 }),
    slab: new MeshStandardMaterial({ color: '#cfc6b8', roughness: 0.8 }),
    roof: new MeshStandardMaterial({ color: '#9b968d', roughness: 0.9 }),
    plaza: new MeshStandardMaterial({ color: '#d9d3c7', roughness: 0.95 }),
  }), [])
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials])

  useFrame(({ camera, size }) => {
    const node = label.current
    if (!node) return
    projected.set(center.x + offset[0], base + podiumH + upperH + 8 + offset[1], center.z + offset[2]).project(camera)
    const visible = projected.z < 1 && Math.abs(projected.x) < 1.05 && Math.abs(projected.y) < 1.05
    node.style.visibility = visible ? 'visible' : 'hidden'
    if (visible) node.style.transform = `translate(-50%, -100%) translate(${((projected.x + 1) / 2) * size.width}px, ${((1 - projected.y) / 2) * size.height}px)`
  })
  useEffect(() => {
    const node = label.current
    return () => {
      if (node) node.style.visibility = 'hidden'
    }
  }, [label])

  return (
    <group position={[center.x, base, center.z]} rotation-y={teixoneraRotationY()} name="teixonera-to-be">
      {/* Plataforma de la losa (ilustrativa: no es un acceso ni un recorrido). */}
      <mesh position={[0, 0.15, 0]} scale={[length + 24, 0.3, width + 24]} geometry={unitBox} material={materials.plaza} receiveShadow />
      <mesh position={[0, podiumH / 2, 0]} scale={[length, podiumH, width]} geometry={unitBox} material={materials.podium} castShadow receiveShadow />
      <Louvres length={length} width={width} y0={0.3} height={podiumH - 0.6} />
      <mesh position={[0, podiumH, 0]} scale={[length + M.cornice * 2, 0.7, width + M.cornice * 2]} geometry={unitBox} material={materials.slab} castShadow />
      <mesh position={[0, podiumH + upperH / 2, 0]} scale={[length - 0.6, upperH, width - 0.6]} geometry={unitBox} material={materials.glass} castShadow receiveShadow />
      <Louvres length={length} width={width} y0={podiumH + 0.4} height={upperH - 0.4} />
      <mesh position={[0, podiumH + upperH + 0.25, 0]} scale={[length + 0.6, 0.5, width + 0.6]} geometry={unitBox} material={materials.slab} castShadow />
      <mesh
        position={[0, podiumH + upperH + 0.5 + M.rooftopHeight / 2, 0]}
        scale={[length - M.rooftopInset * 2, M.rooftopHeight, width - M.rooftopInset * 2]}
        geometry={unitBox}
        material={materials.roof}
        castShadow
      />
    </group>
  )
}

/** Rótulo DOM del edificio TO-BE (lo posiciona FutureCampusLayer). */
export function FutureCampusLabel({ node }: { node: RefObject<HTMLDivElement | null> }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" aria-hidden="true">
      <div
        ref={node}
        className="absolute top-0 left-0 flex max-w-[15rem] items-center gap-1 rounded-full border border-amber-500/60 bg-card/90 py-0.5 pr-2 pl-0.5 text-[10px] leading-tight font-semibold text-foreground shadow-sm backdrop-blur-sm"
        style={{ visibility: 'hidden', willChange: 'transform' }}
      >
        <span className="rounded-full bg-amber-500 px-1.5 text-[9px] text-white">TO-BE</span>
        <span className="truncate">{TEIXONERA_INFO.short} · conceptual</span>
      </div>
    </div>
  )
}
