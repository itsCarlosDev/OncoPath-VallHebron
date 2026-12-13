import {
  BufferGeometry,
  Float32BufferAttribute,
  FrontSide,
  MeshStandardMaterial,
} from 'three'
import type { MeshStandardMaterialParameters } from 'three'
import type { MeshPlan, Shape } from '../core/types.ts'
import { createSkeletonBuffer } from './skeleton.ts'
import { createShapeData } from './shapes.ts'

const geometries = new Map<string, BufferGeometry>()
const materials = new Map<string, MeshStandardMaterial>()
const skeletonBuffers = new Map<string, ReturnType<typeof createSkeletonBuffer>>()
let viewerCount = 0
let resourceGeneration = 0

export function geometryFor(shape: Shape): BufferGeometry {
  const existing = geometries.get(shape)
  if (existing) return existing
  const geometry = createGeometry(shape)
  geometries.set(shape, geometry)
  return geometry
}

function createGeometry(shape: Shape): BufferGeometry {
  const data = createShapeData(shape)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(data.positions, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(data.normals, 3))
  geometry.setIndex(data.indices)
  geometry.computeBoundingSphere()
  return geometry
}

export function materialFor(shape: string, kind: string): MeshStandardMaterial {
  const key = `${shape}/${kind}`
  const existing = materials.get(key)
  if (existing) return existing
  const options: MeshStandardMaterialParameters = {
    color: '#ffffff',
    roughness: kind === 'glossy' ? 0.42 : 0.88,
    metalness: kind === 'glossy' ? 0.12 : 0,
    transparent: kind === 'glass',
    opacity: kind === 'glass' ? 0.64 : 1,
    emissive: kind === 'emissive' ? '#554020' : '#000000',
    side: FrontSide,
  }
  const material = new MeshStandardMaterial(options)
  materials.set(key, material)
  return material
}

export function skeletonBufferFor(
  key: string,
  plan: MeshPlan,
): ReturnType<typeof createSkeletonBuffer> {
  let buffer = skeletonBuffers.get(key)
  if (!buffer) {
    buffer = createSkeletonBuffer(plan)
    skeletonBuffers.set(key, buffer)
  }
  return buffer
}

export function retainBatchResources(): () => void {
  viewerCount++
  resourceGeneration++
  return () => {
    viewerCount--
    const generation = ++resourceGeneration
    queueMicrotask(() => {
      if (viewerCount !== 0 || generation !== resourceGeneration) return
      geometries.forEach((geometry) => geometry.dispose())
      materials.forEach((material) => material.dispose())
      geometries.clear()
      materials.clear()
      skeletonBuffers.clear()
    })
  }
}
