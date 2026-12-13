import { defaultParams, type Registry } from './registry.ts'
import { validateScene } from './sceneSchema.ts'
import { getPreset } from './presets/catalog.ts'
import { MAX_BATCH_BYTES, MAX_BATCH_OPERATIONS } from './limits.ts'
import type {
  Environment,
  ParamValue,
  SceneEntity,
  SceneHotspot,
  SceneV2,
  Vec3,
} from './types.ts'

export type Operation =
  | {
      type: 'createEntity'
      archetype: string
      name?: string
      position?: Vec3
      rotationY?: number
      scale?: number
      params?: Record<string, ParamValue>
      id?: string
    }
  | { type: 'deleteEntity'; id: string }
  | { type: 'changeArchetype'; id: string; archetype: string }
  | {
      type: 'setTransform'
      id: string
      position?: Vec3
      rotationY?: number
      scale?: number
    }
  | { type: 'setParams'; id: string; params: Record<string, ParamValue> }
  | { type: 'setMeta'; id: string; name?: string; description?: string }
  | { type: 'setSceneName'; name: string }
  | { type: 'duplicateEntity'; id: string; newId?: string; offset?: Vec3 }
  | { type: 'setBehavior'; id: string; behavior?: SceneEntity['behavior'] }
  | {
      type: 'setRoute'
      id: string
      waypoints: readonly (string | Vec3)[]
      mode?: 'idle' | 'loop' | 'pingpong'
      speed?: number
    }
  | {
      type: 'createHotspot'
      hotspot: Omit<SceneHotspot, 'id'> & { id?: string }
    }
  | {
      type: 'updateHotspot'
      id: string
      patch: Partial<Omit<SceneHotspot, 'id'>>
    }
  | { type: 'deleteHotspot'; id: string }
  | { type: 'setEnvironment'; patch: Partial<Environment> }
  | { type: 'applyPreset'; id: string }

export type OperationBatch = { version: 1; ops: Operation[] }
export type BatchValidation =
  | { ok: true; batch: OperationBatch }
  | { ok: false; errors: string[] }
export type ApplyResult =
  | { ok: true; scene: SceneV2 }
  | { ok: false; errors: Array<{ index: number; message: string }> }

type OperationFields = { allowed: readonly string[]; required: readonly string[] }
const OPERATION_FIELDS: Record<string, OperationFields> = {
  createEntity: {
    allowed: ['type', 'archetype', 'name', 'position', 'rotationY', 'scale', 'params', 'id'],
    required: ['type', 'archetype'],
  },
  deleteEntity: { allowed: ['type', 'id'], required: ['type', 'id'] },
  changeArchetype: {
    allowed: ['type', 'id', 'archetype'],
    required: ['type', 'id', 'archetype'],
  },
  setTransform: {
    allowed: ['type', 'id', 'position', 'rotationY', 'scale'],
    required: ['type', 'id'],
  },
  setParams: {
    allowed: ['type', 'id', 'params'],
    required: ['type', 'id', 'params'],
  },
  setMeta: {
    allowed: ['type', 'id', 'name', 'description'],
    required: ['type', 'id'],
  },
  setSceneName: {
    allowed: ['type', 'name'],
    required: ['type', 'name'],
  },
  duplicateEntity: {
    allowed: ['type', 'id', 'newId', 'offset'],
    required: ['type', 'id'],
  },
  setBehavior: {
    allowed: ['type', 'id', 'behavior'],
    required: ['type', 'id'],
  },
  setRoute: {
    allowed: ['type', 'id', 'waypoints', 'mode', 'speed'],
    required: ['type', 'id', 'waypoints'],
  },
  createHotspot: {
    allowed: ['type', 'hotspot'],
    required: ['type', 'hotspot'],
  },
  updateHotspot: {
    allowed: ['type', 'id', 'patch'],
    required: ['type', 'id', 'patch'],
  },
  deleteHotspot: { allowed: ['type', 'id'], required: ['type', 'id'] },
  setEnvironment: {
    allowed: ['type', 'patch'],
    required: ['type', 'patch'],
  },
  applyPreset: { allowed: ['type', 'id'], required: ['type', 'id'] },
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export function validateBatch(input: unknown): BatchValidation {
  try {
    const text = JSON.stringify(input)
    const size = text ? new TextEncoder().encode(text).byteLength : 0
    if (!text || size > MAX_BATCH_BYTES) {
      return { ok: false, errors: ['lote excede el tamano maximo'] }
    }
  } catch {
    return { ok: false, errors: ['lote no serializable'] }
  }

  if (!isRecord(input)) return { ok: false, errors: ['lote debe ser objeto'] }
  if (hasUnknownKeys(input, ['version', 'ops'])) {
    return { ok: false, errors: ['lote contiene claves desconocidas'] }
  }
  if (input.version !== 1 || !Array.isArray(input.ops)) {
    return { ok: false, errors: ['lote debe usar version 1 y ops'] }
  }
  if (input.ops.length > MAX_BATCH_OPERATIONS) {
    return { ok: false, errors: ['lote supera el maximo de operaciones'] }
  }

  const errors: string[] = []
  input.ops.forEach((operation, index) => {
    const error = validateOperationShape(operation, index)
    if (error) errors.push(error)
  })

  return errors.length > 0
    ? { ok: false, errors }
    : { ok: true, batch: clone(input as unknown as OperationBatch) }
}

function validateOperationShape(operation: unknown, index: number): string | undefined {
  if (!isRecord(operation) || typeof operation.type !== 'string') {
    return `ops[${index}]: operacion desconocida`
  }

  const contract = OPERATION_FIELDS[operation.type]
  if (!contract) return `ops[${index}]: operacion desconocida`

  if (hasUnknownKeys(operation, contract.allowed)) {
    return `ops[${index}]: contiene claves no permitidas`
  }

  if (contract.required.some((key) => !Object.hasOwn(operation, key))) {
    return `ops[${index}]: faltan campos obligatorios`
  }

  if (operation.type === 'setSceneName') {
    const error = validateSceneName(operation.name)
    if (error) return `ops[${index}]: ${error}`
  }
}

function validateSceneName(value: unknown): string | undefined {
  if (typeof value !== 'string') return 'name debe ser texto'
  if (!value.trim()) return 'name no puede estar vacio'
  if (value.length > 120) return 'name demasiado largo (maximo 120)'
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return 'name contiene caracteres de control no permitidos'
  }
  if (/(?:https?:|file:|data:|(?:^|\s)[a-z]:\\|\.\.)/i.test(value)) {
    return 'name contiene URL o ruta no permitida'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
}

function hasUnknownKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  return Object.keys(record).some((key) =>
    FORBIDDEN_KEYS.has(key) || !allowed.includes(key),
  )
}

function nextId(scene: SceneV2, prefix: string, counter: number): string {
  const usedIds = new Set([
    ...scene.entities,
    ...scene.waypoints,
    ...scene.routes,
    ...scene.hotspots,
  ].map((item) => item.id))
  let candidate = `${prefix}-${(scene.seed >>> 0).toString(36)}-${counter.toString(36)}`

  while (usedIds.has(candidate)) {
    counter += 1
    candidate = `${prefix}-${(scene.seed >>> 0).toString(36)}-${counter.toString(36)}`
  }

  return candidate
}

function findEntity(scene: SceneV2, id: string): SceneEntity {
  const entity = scene.entities.find((item) => item.id === id)
  if (!entity) throw new Error(`entidad inexistente ${id}`)
  return entity
}

function applyOne(
  operation: Operation,
  scene: SceneV2,
  registry: Registry,
  counter: number,
): SceneV2 {
  switch (operation.type) {
    case 'createEntity':
      return createEntity(operation, scene, registry, counter)
    case 'deleteEntity':
      return deleteEntity(operation.id, scene)
    case 'changeArchetype':
      return changeArchetype(operation.id, operation.archetype, scene, registry)
    case 'setTransform':
      return setTransform(operation, scene)
    case 'setParams':
      return setParams(operation.id, operation.params, scene)
    case 'setMeta':
      return setMeta(operation.id, operation.name, operation.description, scene)
    case 'setSceneName':
      scene.name = operation.name
      return scene
    case 'duplicateEntity':
      return duplicateEntity(operation, scene, counter)
    case 'setBehavior':
      return setBehavior(operation.id, operation.behavior, scene)
    case 'setRoute':
      return setRoute(operation, scene)
    case 'createHotspot':
      return createHotspot(operation.hotspot, scene, counter)
    case 'updateHotspot':
      return updateHotspot(operation.id, operation.patch, scene)
    case 'deleteHotspot':
      return deleteHotspot(operation.id, scene)
    case 'setEnvironment':
      scene.environment = mergeEnvironment(scene.environment, operation.patch)
      return scene
    case 'applyPreset':
      return applyPreset(operation.id)
  }
}

function createEntity(
  operation: Extract<Operation, { type: 'createEntity' }>,
  scene: SceneV2,
  registry: Registry,
  counter: number,
): SceneV2 {
  const module = registry.get(operation.archetype)
  if (!module) throw new Error(`arquetipo desconocido ${operation.archetype}`)

  scene.entities.push({
    id: operation.id ?? nextId(scene, 'entity', counter),
    archetype: operation.archetype,
    name: operation.name ?? operation.archetype,
    description: '',
    position: operation.position ?? [0, 0, 0],
    rotationY: operation.rotationY ?? 0,
    scale: operation.scale ?? 1,
    params: operation.params ?? defaultParams(module),
  })
  return scene
}

function deleteEntity(id: string, scene: SceneV2): SceneV2 {
  const index = scene.entities.findIndex((entity) => entity.id === id)
  if (index < 0) throw new Error(`entidad inexistente ${id}`)
  scene.entities.splice(index, 1)
  scene.hotspots = scene.hotspots.filter((hotspot) => hotspot.entityId !== id)
  return scene
}

function changeArchetype(
  id: string,
  archetype: string,
  scene: SceneV2,
  registry: Registry,
): SceneV2 {
  const entity = findEntity(scene, id)
  const module = registry.get(archetype)
  if (!module) throw new Error(`arquetipo desconocido ${archetype}`)

  const values = { ...defaultParams(module) } as Record<string, ParamValue>
  for (const spec of module.params) {
    const previous = entity.params[spec.key]
    if (previous !== undefined && typeof previous === typeof values[spec.key]) {
      values[spec.key] = previous
    }
  }

  entity.archetype = archetype
  entity.params = values
  return scene
}

function setTransform(
  operation: Extract<Operation, { type: 'setTransform' }>,
  scene: SceneV2,
): SceneV2 {
  const entity = findEntity(scene, operation.id)
  if (operation.position) entity.position = [...operation.position]
  if (operation.rotationY !== undefined) entity.rotationY = operation.rotationY
  if (operation.scale !== undefined) entity.scale = operation.scale
  return scene
}

function setParams(
  id: string,
  params: Record<string, ParamValue>,
  scene: SceneV2,
): SceneV2 {
  const entity = findEntity(scene, id)
  entity.params = { ...entity.params, ...params }
  return scene
}

function setMeta(
  id: string,
  name: string | undefined,
  description: string | undefined,
  scene: SceneV2,
): SceneV2 {
  const entity = findEntity(scene, id)
  if (name !== undefined) entity.name = name
  if (description !== undefined) entity.description = description
  return scene
}

function duplicateEntity(
  operation: Extract<Operation, { type: 'duplicateEntity' }>,
  scene: SceneV2,
  counter: number,
): SceneV2 {
  const source = findEntity(scene, operation.id)
  const duplicate = clone(source)
  duplicate.id = operation.newId ?? nextId(scene, 'copy', counter)
  duplicate.position = operation.offset
    ? [
        source.position[0] + operation.offset[0],
        source.position[1] + operation.offset[1],
        source.position[2] + operation.offset[2],
      ]
    : [source.position[0] + 2, source.position[1], source.position[2] + 2]
  scene.entities.push(duplicate)
  return scene
}

function setBehavior(
  id: string,
  behavior: SceneEntity['behavior'],
  scene: SceneV2,
): SceneV2 {
  const entity = findEntity(scene, id)
  if (behavior) entity.behavior = clone(behavior)
  else delete entity.behavior
  return scene
}

function setRoute(
  operation: Extract<Operation, { type: 'setRoute' }>,
  scene: SceneV2,
): SceneV2 {
  const entity = findEntity(scene, operation.id)
  entity.behavior = {
    mode: operation.mode ?? 'loop',
    route: clone(operation.waypoints),
    ...(operation.speed === undefined ? {} : { speed: operation.speed }),
  }
  return scene
}

function createHotspot(
  hotspot: Extract<Operation, { type: 'createHotspot' }>['hotspot'],
  scene: SceneV2,
  counter: number,
): SceneV2 {
  const id = hotspot.id ?? nextId(scene, 'hotspot', counter)
  scene.hotspots.push({ ...clone(hotspot), id })
  return scene
}

function updateHotspot(
  id: string,
  patch: Partial<Omit<SceneHotspot, 'id'>>,
  scene: SceneV2,
): SceneV2 {
  const hotspot = scene.hotspots.find((item) => item.id === id)
  if (!hotspot) throw new Error(`hotspot inexistente ${id}`)
  Object.assign(hotspot, clone(patch))
  return scene
}

function deleteHotspot(id: string, scene: SceneV2): SceneV2 {
  const index = scene.hotspots.findIndex((hotspot) => hotspot.id === id)
  if (index < 0) throw new Error(`hotspot inexistente ${id}`)
  scene.hotspots.splice(index, 1)
  return scene
}

function mergeEnvironment(
  current: Environment,
  patch: Partial<Environment>,
): Environment {
  return {
    ...current,
    ...clone(patch),
    palette: { ...current.palette, ...patch.palette },
    ground: { ...current.ground, ...patch.ground },
    light: { ...current.light, ...patch.light },
    fog: { ...current.fog, ...patch.fog },
    camera: { ...current.camera, ...patch.camera },
  }
}

function applyPreset(id: string): SceneV2 {
  const preset = getPreset(id)
  if (!preset) throw new Error(`preset desconocido ${id}`)
  return preset
}

export function applyOperations(
  input: SceneV2,
  batchInput: unknown,
  registry: Registry,
): ApplyResult {
  const batch = validateBatch(batchInput)
  if (!batch.ok) {
    return {
      ok: false,
      errors: batch.errors.map((message) => ({ index: -1, message })),
    }
  }

  const initial = validateScene(input, registry)
  if (!initial.ok) {
    const errors = initial.errors.map((message) => ({
      index: -1,
      message: `escena inicial: ${message}`,
    }))
    return { ok: false, errors }
  }

  let draft = clone(initial.scene)
  for (const [index, operation] of batch.batch.ops.entries()) {
    try {
      draft = applyOne(operation, draft, registry, index + 1)
      const checked = validateScene(draft, registry)
      if (!checked.ok) {
        return {
          ok: false,
          errors: checked.errors.map((message) => ({ index, message })),
        }
      }
      draft = clone(checked.scene)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'operacion no valida'
      return { ok: false, errors: [{ index, message }] }
    }
  }

  const final = validateScene(draft, registry)
  if (final.ok) return { ok: true, scene: final.scene }

  const index = batch.batch.ops.length - 1
  return {
    ok: false,
    errors: final.errors.map((message) => ({ index, message })),
  }
}
