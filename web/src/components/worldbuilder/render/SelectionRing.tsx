import type { GroundHeight } from './WorldTypes.ts'
import type { WorldViewerProps } from './viewerContract.ts'

export function SelectionRing({ scene, registry, selectedId, groundHeight }: {
  scene: WorldViewerProps['scene']
  registry: WorldViewerProps['registry']
  selectedId: string | null
  groundHeight?: GroundHeight
}) {
  const selected = scene.entities.find((entity) => entity.id === selectedId)
  if (!selected) return null
  const module = registry.get(selected.archetype)
  const footprint = module?.footprint(selected.params, selected.scale)
  const size = footprint?.kind === 'circle'
    ? footprint.r
    : footprint?.kind === 'rect'
      ? Math.max(footprint.w, footprint.d) / 2
      : 0.75
  const [x, y, z] = selected.position
  return (
    <mesh
      position={[x, groundHeight ? groundHeight(x, z) + y + 0.03 : 0.018, z]}
      rotation-x={-Math.PI / 2}
      scale={size}
    >
      <torusGeometry args={[0.9, 0.045, 8, 48]} />
      <meshBasicMaterial color="#f4b86a" transparent opacity={0.9} />
    </mesh>
  )
}
