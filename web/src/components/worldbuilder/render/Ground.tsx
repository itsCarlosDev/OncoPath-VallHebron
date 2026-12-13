import { useEffect, useMemo } from 'react'
import { CylinderGeometry, PlaneGeometry } from 'three'
import type { WorldViewerProps } from './viewerContract.ts'
import { describeEnvironment } from './environment.ts'

export function Ground({ environment, size = 100, base = true }: {
  environment: WorldViewerProps['scene']['environment']
  size?: number
  /** Sin plano base, solo los parches: un terreno externo hace de suelo. */
  base?: boolean
}) {
  const env = useMemo(() => describeEnvironment(environment), [environment])
  return (
    <>
      {base && (
        <mesh rotation-x={-Math.PI / 2} position={[0, -0.05, 0]} receiveShadow>
          <planeGeometry args={[size, size]} />
          <meshStandardMaterial color={env.ground} roughness={1} />
        </mesh>
      )}
      {env.patches.map((patch) => (
        <mesh
          key={patch.id}
          rotation-x={patch.shape === 'rect' ? -Math.PI / 2 : 0}
          position={[patch.center[0], -0.015, patch.center[1]]}
          scale={patch.shape === 'circle' ? [patch.size[0], 1, patch.size[1]] : [1, 1, 1]}
          receiveShadow
        >
          <PatchGeometry shape={patch.shape} size={patch.size} />
          <meshStandardMaterial color={patch.color} roughness={1} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-2} />
        </mesh>
      ))}
    </>
  )
}

function PatchGeometry({ shape, size }: {
  shape: 'circle' | 'rect'
  size: readonly [number, number]
}) {
  const geometry = useMemo(
    () => shape === 'circle'
      ? new CylinderGeometry(0.5, 0.5, 0.006, 40)
      : new PlaneGeometry(size[0], size[1]),
    [shape, size],
  )
  useEffect(() => () => geometry.dispose(), [geometry])
  return <primitive object={geometry} attach="geometry" dispose={null} />
}
