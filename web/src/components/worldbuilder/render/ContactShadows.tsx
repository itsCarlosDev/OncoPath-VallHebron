import type { WorldViewerProps } from './viewerContract.ts'

export function ContactShadows({ scene, registry }: {
  scene: WorldViewerProps['scene']
  registry: WorldViewerProps['registry']
}) {
  return scene.entities.map((entity) => {
    const module = registry.get(entity.archetype)
    if (!module) return null
    const footprint = module.footprint(entity.params, entity.scale)
    const radius = footprint.kind === 'circle'
      ? footprint.r
      : footprint.kind === 'rect'
        ? Math.hypot(footprint.w, footprint.d) / 2
        : 0.45
    return (
      <mesh
        key={entity.id}
        position={[entity.position[0], 0.002, entity.position[2]]}
        rotation-x={-Math.PI / 2}
        scale={[radius * 1.35, radius * 0.9, 1]}
      >
        <circleGeometry args={[1, 16]} />
        <meshBasicMaterial
          color="#34402d"
          transparent
          opacity={0.17}
          depthWrite={false}
        />
      </mesh>
    )
  })
}
