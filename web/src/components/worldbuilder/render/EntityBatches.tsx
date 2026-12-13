import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Color, InstancedMesh, Matrix4 } from 'three'
import type { WorldViewerProps } from './viewerContract.ts'
import type { GroundHeight } from './WorldTypes.ts'
import type { RenderBatch } from './batching.ts'
import { computeSkeletonMatrices } from './skeleton.ts'
import type { NpcState } from './npcSim.ts'
import {
  geometryFor,
  materialFor,
  skeletonBufferFor,
} from './batchResources.ts'

const matrixScratch = new Matrix4()

export function EntityBatches({
  batches,
  mode,
  onSelect,
  onMoveEntity,
  npcStates,
  groundHeight,
}: {
  batches: readonly RenderBatch[]
  mode: WorldViewerProps['mode']
  onSelect: WorldViewerProps['onSelect']
  onMoveEntity?: WorldViewerProps['onMoveEntity']
  npcStates: ReadonlyMap<string, NpcState>
  groundHeight?: GroundHeight
}) {
  return batches.map((batch, index) => (
    <BatchMesh
      key={`${batch.key}/${batch.dynamic ? 'dynamic' : 'static'}/${index}`}
      batch={batch}
      mode={mode}
      npcStates={npcStates}
      groundHeight={groundHeight}
      onSelect={onSelect}
      onMoveEntity={onMoveEntity}
    />
  ))
}

function BatchMesh({
  batch,
  mode,
  npcStates,
  groundHeight,
  onSelect,
  onMoveEntity,
}: {
  batch: RenderBatch
  mode: WorldViewerProps['mode']
  npcStates: ReadonlyMap<string, NpcState>
  groundHeight?: GroundHeight
  onSelect: WorldViewerProps['onSelect']
  onMoveEntity?: WorldViewerProps['onMoveEntity']
}) {
  const mesh = useRef<InstancedMesh>(null)
  const geometry = useMemo(() => geometryFor(batch.shape), [batch.shape])
  const material = useMemo(
    () => materialFor(batch.shape, batch.material),
    [batch.material, batch.shape],
  )
  const matrices = useMemo(
    () => new Float32Array(batch.parts.length * 16),
    [batch],
  )
  const color = useMemo(() => new Color(), [])

  const update = useCallback((time = 0) => {
    const target = mesh.current
    if (!target) return

    let index = 0
    for (const row of batch.parts) {
      const part = row.plan.parts[row.partIndex]
      const key = `${row.entity.id}/${row.module.id}/${row.plan.parts.length}`
      const buffer = skeletonBufferFor(key, row.plan)
      const animated = row.entity as typeof row.entity & {
        _state?: import('../core/types.ts').AnimState
      }
      const state = npcStates.get(row.entity.id)
      const pose = row.module.pose?.(
        row.entity.params,
        state?.state ?? animated._state ?? (row.entity.behavior ? 'walk' : 'idle'),
        state?.phase ?? time,
        row.seed,
      ) ?? row.pose
      const values = computeSkeletonMatrices(
        row.plan,
        pose,
        row.entity,
        buffer,
        state,
      )
      matrices.set(values.subarray(row.partIndex * 16, row.partIndex * 16 + 16), index * 16)
      matrixScratch.fromArray(matrices, index * 16)
      if (groundHeight) {
        const [x, , z] = state?.position ?? row.entity.position
        matrixScratch.elements[13] += groundHeight(x, z)
      }
      target.setMatrixAt(index, matrixScratch)
      color.set(part.color)
      target.setColorAt(index, color)
      index++
    }
    if (groundHeight) target.computeBoundingSphere()
    target.instanceMatrix.needsUpdate = true
    if (target.instanceColor) target.instanceColor.needsUpdate = true
  }, [batch, color, groundHeight, matrices, npcStates])

  useEffect(() => {
    const ownMesh = mesh.current
    update()
    return () => ownMesh?.dispose()
  }, [update])

  useFrame(({ clock }) => {
    if (batch.dynamic) update(clock.elapsedTime)
  })

  const entityAt = (instanceId: number | undefined) =>
    batch.instanceToEntity[instanceId ?? -1] ?? null

  return (
    <instancedMesh
      ref={mesh}
      args={[geometry, material, batch.parts.length]}
      castShadow
      receiveShadow
      dispose={null}
      onPointerDown={(event) => {
        event.stopPropagation()
        onSelect(entityAt(event.instanceId))
      }}
      onPointerUp={(event) => {
        if (mode === 'edit') {
          const id = entityAt(event.instanceId)
          if (id) onMoveEntity?.(id, [event.point.x, 0, event.point.z])
        }
      }}
      onClick={(event) => {
        event.stopPropagation()
        onSelect(entityAt(event.instanceId))
      }}
    />
  )
}
