import type {
  AnimState,
  ArchetypeModule,
  MeshPlan,
  Pose,
  Quality,
  SceneEntity,
  SceneV2,
  Shape,
} from '../core/types.ts'
import { computeSkeletonMatrices, createSkeletonBuffer } from './skeleton.ts'

export type RenderPart = {
  entity: SceneEntity
  module: ArchetypeModule
  plan: MeshPlan
  partIndex: number
  pose: Pose
  animated: boolean
  seed: number
}

export type RenderBatch = {
  key: string
  shape: Shape
  material: string
  dynamic: boolean
  parts: RenderPart[]
  instanceToEntity: string[]
}

type CachedBatch = RenderBatch & { signature: string }

export type BatchCache = {
  static: Map<string, CachedBatch>
  signature: string
}

type AnimatedEntity = SceneEntity & {
  _state?: AnimState
  _time?: number
}

const qualityRank: Record<Quality, number> = {
  low: 0,
  medium: 1,
  high: 2,
}

export function createBatchCache(): BatchCache {
  return { static: new Map(), signature: '' }
}

export function buildRenderBatches(
  scene: SceneV2,
  registry: { get(id: string): ArchetypeModule | undefined },
  quality: Quality,
  cache = createBatchCache(),
): {
  batches: RenderBatch[]
  cache: BatchCache
  instances: number
  animated: number
} {
  const staticRows = new Map<string, RenderPart[]>()
  const dynamicRows = new Map<string, RenderPart[]>()
  const signatures: string[] = []
  let animated = 0

  for (const entity of scene.entities) {
    const module = registry.get(entity.archetype)
    if (!module) continue
    const isDynamic = isDynamicEntity(entity, module)
    const seed = scene.seed ^ hash(entity.id)
    const plan = module.build(entity.params, { seed, quality })
    const animatedEntity = entity as AnimatedEntity
    const state = animatedEntity._state ?? 'idle'
    const time = animatedEntity._time ?? 0
    const pose = module.pose?.(entity.params, state, time, seed) ?? {}
    if (isDynamic) animated++

    if (!isDynamic) signatures.push(entitySignature(entity, plan))
    const destination = isDynamic ? dynamicRows : staticRows
    addEntityParts(destination, entity, module, plan, pose, isDynamic, seed, quality)
  }

  refreshStaticBatches(cache, signatures.sort().join(';'), staticRows)
  const batches: RenderBatch[] = [...cache.static.values()]
  for (const [key, parts] of dynamicRows) {
    batches.push(makeBatch(key, true, parts, ''))
  }
  const instances = batches.reduce((total, batch) => total + batch.parts.length, 0)
  return { batches, cache, instances, animated }
}

function isDynamicEntity(entity: SceneEntity, module: ArchetypeModule): boolean {
  const hasRoute = entity.behavior && entity.behavior.mode !== 'idle'
  const animates = module.family === 'character' || module.family === 'animal'
  return Boolean(hasRoute || animates)
}

function addEntityParts(
  destination: Map<string, RenderPart[]>,
  entity: SceneEntity,
  module: ArchetypeModule,
  plan: MeshPlan,
  pose: Pose,
  animated: boolean,
  seed: number,
  quality: Quality,
): void {
  for (let partIndex = 0; partIndex < plan.parts.length; partIndex++) {
    const part = plan.parts[partIndex]
    if (qualityRank[part.minQuality ?? 'low'] > qualityRank[quality]) continue
    const key = `${part.shape}|${part.material ?? 'matte'}`
    const rows = destination.get(key) ?? []
    rows.push({ entity, module, plan, partIndex, pose, animated, seed })
    destination.set(key, rows)
  }
}

function refreshStaticBatches(
  cache: BatchCache,
  signature: string,
  rows: Map<string, RenderPart[]>,
): void {
  if (cache.signature === signature) return
  const next = new Map<string, CachedBatch>()
  for (const [key, parts] of rows) {
    const rowSignature = parts.map(partSignature).join(';')
    const existing = cache.static.get(key)
    next.set(
      key,
      existing?.signature === rowSignature
        ? existing
        : makeBatch(key, false, parts, rowSignature),
    )
  }
  cache.static = next
  cache.signature = signature
}

function entitySignature(entity: SceneEntity, plan: MeshPlan): string {
  return [
    entity.id,
    entity.archetype,
    entity.position.join(','),
    entity.rotationY,
    entity.scale,
    JSON.stringify(entity.params),
    plan.parts.length,
  ].join(':')
}

function partSignature(row: RenderPart): string {
  const part = row.plan.parts[row.partIndex]
  return [
    row.entity.id,
    row.entity.position.join(','),
    row.entity.rotationY,
    row.entity.scale,
    JSON.stringify(row.entity.params),
    part.color,
    part.size.join(','),
    part.position.join(','),
    part.rotation.join(','),
  ].join(':')
}

function makeBatch(
  key: string,
  dynamic: boolean,
  parts: RenderPart[],
  signature: string,
): CachedBatch {
  const [, material] = key.split('|')
  const firstPart = parts[0]
  const shape = firstPart.plan.parts[firstPart.partIndex].shape
  return {
    key,
    shape,
    material,
    dynamic,
    parts,
    instanceToEntity: parts.map((part) => part.entity.id),
    signature,
  }
}

function hash(value: string): number {
  let result = 2166136261
  for (let index = 0; index < value.length; index++) {
    result = Math.imul(result ^ value.charCodeAt(index), 16777619)
  }
  return result >>> 0
}

export function writeBatchMatrices(
  batch: RenderBatch,
  output: Float32Array,
  buffers = new Map<string, ReturnType<typeof createSkeletonBuffer>>(),
): Float32Array {
  let outputOffset = 0
  for (const item of batch.parts) {
    const key = `${item.entity.id}/${item.module.id}`
    let buffer = buffers.get(key)
    if (!buffer) {
      buffer = createSkeletonBuffer(item.plan)
      buffers.set(key, buffer)
    }
    const matrices = computeSkeletonMatrices(item.plan, item.pose, item.entity, buffer)
    const sourceOffset = item.partIndex * 16
    for (let cell = 0; cell < 16; cell++) {
      output[outputOffset + cell] = matrices[sourceOffset + cell]
    }
    outputOffset += 16
  }
  return output
}
