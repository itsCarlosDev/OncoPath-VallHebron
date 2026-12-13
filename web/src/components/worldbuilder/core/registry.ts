import type {
  ArchetypeModule,
  Family,
  JointDef,
  ParamSpec,
  Params,
  ParamValue,
} from './types.ts'

export const ARCHETYPE_IDS = [
  'house', 'tower', 'pyramid', 'shop', 'human', 'camel', 'deer', 'bird',
  'bench', 'lamp', 'planter', 'fence', 'sign', 'stall', 'fountain',
  'obelisk', 'rock', 'pool', 'tree', 'palm', 'cactus', 'bush',
] as const
export type ArchetypeId = (typeof ARCHETYPE_IDS)[number]

const FAMILIES: readonly Family[] = [
  'building', 'character', 'animal', 'prop', 'plant',
]
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const SHAPES = new Set([
  'box', 'cylinder', 'cone', 'sphere', 'pyramid', 'prism', 'torus', 'wedge',
])
const MATERIALS = new Set(['matte', 'glossy', 'emissive', 'glass', 'foliage'])
const QUALITIES = new Set(['low', 'medium', 'high'])

export type ParamResult =
  | { ok: true; params: Params }
  | { ok: false; errors: string[] }
export type Registry = ReturnType<typeof createRegistry>

function isFiniteVec3(value: unknown): value is readonly number[] {
  return Array.isArray(value)
    && value.length === 3
    && value.every((item) => typeof item === 'number' && Number.isFinite(item))
}

function checkSpec(spec: ParamSpec): string[] {
  const errors: string[] = []
  if (!/^[a-z][a-zA-Z0-9_]*$/.test(spec.key)
    || FORBIDDEN_KEYS.has(spec.key)) {
    return ['parametro con clave no valida']
  }
  if (!spec.label.trim()) errors.push(`${spec.key}: label no valido`)

  if (spec.type === 'number') {
    const values = [spec.min, spec.max, spec.step, spec.default]
    const finite = values.every(Number.isFinite)
    const invalidRange = spec.min > spec.max || spec.step <= 0
    const invalidDefault = spec.default < spec.min || spec.default > spec.max
    if (!finite || invalidRange || invalidDefault) {
      errors.push(`${spec.key}: rango o default numerico no valido`)
    }
  } else if (spec.type === 'color') {
    if (!HEX_COLOR.test(spec.default)) {
      errors.push(`${spec.key}: color default no valido`)
    }
  } else if (spec.type === 'enum') {
    const values = spec.options.map((option) => option.value)
    const labelsAreValid = spec.options.every((option) =>
      typeof option.label === 'string',
    )
    const uniqueValues = new Set(values).size === values.length
    const validDefault = spec.options.some((option) =>
      option.value === spec.default,
    )
    if (spec.options.length === 0 || !labelsAreValid || !uniqueValues
      || !validDefault) {
      errors.push(`${spec.key}: enum/default no valido`)
    }
  } else if (spec.type === 'boolean') {
    const value: unknown = spec.default
    if (typeof value !== 'boolean') {
      errors.push(`${spec.key}: default booleano no valido`)
    }
  } else if (spec.type === 'text') {
    const invalidLength = !Number.isInteger(spec.maxLength)
      || spec.maxLength < 0
      || spec.default.length > spec.maxLength
    if (invalidLength) errors.push(`${spec.key}: texto/default no valido`)
  }

  return errors
}

function validatePlan(plan: ReturnType<ArchetypeModule['build']>): string[] {
  const errors: string[] = []
  if (!plan || !Array.isArray(plan.parts) || !plan.joints || !plan.bounds) {
    return ['MeshPlan invalido']
  }

  const jointIds = Object.keys(plan.joints)
  for (const [id, joint] of Object.entries(plan.joints)) {
    if (!id || FORBIDDEN_KEYS.has(id) || !isFiniteVec3(joint.pivot)) {
      errors.push(`joint ${id}: pivote no valido`)
    }
    if (joint.parent && !Object.hasOwn(plan.joints, joint.parent)) {
      errors.push(`joint ${id}: parent inexistente`)
    }
  }

  validateJointCycles(jointIds, plan.joints, errors)
  validateBounds(plan.bounds, errors)
  validateParts(plan.parts, plan.joints, errors)
  return errors
}

function validateJointCycles(
  jointIds: readonly string[],
  joints: Readonly<Record<string, JointDef>>,
  errors: string[],
): void {
  const visiting = new Set<string>()
  const visited = new Set<string>()

  function visit(id: string): void {
    if (visiting.has(id)) {
      errors.push(`ciclo de joints en ${id}`)
      return
    }
    if (visited.has(id)) return

    visiting.add(id)
    const parent = joints[id]?.parent
    if (parent && Object.hasOwn(joints, parent)) visit(parent)
    visiting.delete(id)
    visited.add(id)
  }

  jointIds.forEach(visit)
}

function validateBounds(
  bounds: { min: readonly number[]; max: readonly number[] },
  errors: string[],
): void {
  const validVectors = isFiniteVec3(bounds.min) && isFiniteVec3(bounds.max)
  if (!validVectors) {
    errors.push('bounds invalidos')
    return
  }

  const inverted = bounds.min.some((value, index) => value > bounds.max[index])
  if (inverted) errors.push('bounds invalidos')
}

function validateParts(
  parts: ReturnType<ArchetypeModule['build']>['parts'],
  joints: ReturnType<ArchetypeModule['build']>['joints'],
  errors: string[],
): void {
  const partIds = new Set<string>()

  for (const part of parts) {
    const validId = /^[a-zA-Z0-9_-]{1,64}$/.test(part.id)
    if (!validId || partIds.has(part.id)) {
      errors.push('id de parte invalido o duplicado')
    }
    partIds.add(part.id)

    const validGeometry = SHAPES.has(part.shape)
      && isFiniteVec3(part.size)
      && isFiniteVec3(part.position)
      && isFiniteVec3(part.rotation)
      && part.size.every((size) => size > 0)
    const validColor = HEX_COLOR.test(part.color)
    if (!validGeometry || !validColor) {
      errors.push(`parte ${part.id}: geometria o color invalido`)
    }
    if (part.joint && !Object.hasOwn(joints, part.joint)) {
      errors.push(`parte ${part.id}: joint inexistente`)
    }
    if (part.material && !MATERIALS.has(part.material)) {
      errors.push(`parte ${part.id}: material invalido`)
    }
    if (part.minQuality && !QUALITIES.has(part.minQuality)) {
      errors.push(`parte ${part.id}: calidad invalida`)
    }
    if (part.cast !== undefined && typeof part.cast !== 'boolean') {
      errors.push(`parte ${part.id}: cast invalido`)
    }
  }
}

export function defaultParams(module: ArchetypeModule): Params {
  return Object.fromEntries(module.params.map((spec) => [
    spec.key,
    spec.default,
  ])) as Params
}

export function validateParams(
  module: ArchetypeModule,
  input: unknown,
): ParamResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['params debe ser un objeto'] }
  }

  const record = input as Record<string, unknown>
  const errors: string[] = []
  for (const key of Object.keys(record)) {
    const unknown = !module.params.some((spec) => spec.key === key)
    if (FORBIDDEN_KEYS.has(key) || unknown) {
      errors.push(`params.${key}: clave desconocida`)
    }
  }

  const normalized: Record<string, ParamValue> = {}
  for (const spec of module.params) {
    const value = Object.hasOwn(record, spec.key)
      ? record[spec.key]
      : spec.default
    if (!isParamValueValid(spec, value)) {
      errors.push(`params.${spec.key}: valor o rango no valido`)
    } else {
      normalized[spec.key] = value as ParamValue
    }
  }

  return errors.length > 0
    ? { ok: false, errors }
    : { ok: true, params: normalized }
}

function isParamValueValid(spec: ParamSpec, value: unknown): boolean {
  if (spec.type === 'number') {
    return typeof value === 'number'
      && Number.isFinite(value)
      && value >= spec.min
      && value <= spec.max
  }
  if (spec.type === 'color') {
    return typeof value === 'string' && HEX_COLOR.test(value)
  }
  if (spec.type === 'enum') {
    return typeof value === 'string'
      && spec.options.some((option) => option.value === value)
  }
  if (spec.type === 'boolean') return typeof value === 'boolean'
  return typeof value === 'string' && value.length <= spec.maxLength
}

export function normalizeParams(
  module: ArchetypeModule,
  params: unknown,
): ParamResult {
  return validateParams(module, params)
}

export function createRegistry() {
  const modules = new Map<string, ArchetypeModule>()

  function register(module: ArchetypeModule): void {
    validateModuleHeader(module)
    if (modules.has(module.id)) {
      throw new Error(`arquetipo duplicado: ${module.id}`)
    }

    const keys = new Set<string>()
    for (const spec of module.params) {
      if (keys.has(spec.key)) {
        throw new Error(`${module.id}: parametro duplicado ${spec.key}`)
      }
      keys.add(spec.key)
      const errors = checkSpec(spec)
      if (errors.length > 0) {
        throw new Error(`${module.id}: ${errors.join('; ')}`)
      }
    }

    validateModuleImplementations(module)
    modules.set(module.id, module)
  }

  function get(id: string): ArchetypeModule | undefined {
    return modules.get(id)
  }

  function list(): ArchetypeModule[] {
    return [...modules.values()]
  }

  function listByFamily(family: Family): ArchetypeModule[] {
    return list().filter((module) => module.family === family)
  }

  function listByCategory(category: string): ArchetypeModule[] {
    return list().filter((module) => module.category === category)
  }

  return { register, get, list, listByFamily, listByCategory }
}

function validateModuleHeader(module: ArchetypeModule): void {
  if (!module || typeof module !== 'object') {
    throw new Error('modulo de arquetipo no valido')
  }
  if (!/^[a-z][a-z0-9-]*$/.test(module.id)
    || !ARCHETYPE_IDS.includes(module.id as ArchetypeId)) {
    throw new Error('id de arquetipo desconocido o no estable')
  }
  if (!FAMILIES.includes(module.family)
    || !module.label.trim()
    || !module.category.trim()
    || !module.icon
    || Array.from(module.icon).length > 2
    || !Array.isArray(module.params)
    || typeof module.footprint !== 'function'
    || typeof module.build !== 'function') {
    throw new Error(`${module.id}: modulo incompleto`)
  }
}

function validateModuleImplementations(module: ArchetypeModule): void {
  const params = defaultParams(module)
  const footprint = module.footprint(params, 1)
  if (!isValidFootprint(footprint)) {
    throw new Error(`${module.id}: footprint invalido`)
  }

  const context = { seed: 1, quality: 'low' as const }
  const plan = module.build(params, context)
  const planErrors = validatePlan(plan)
  if (planErrors.length > 0) {
    throw new Error(`${module.id}: ${planErrors.join('; ')}`)
  }

  const repeatedPlan = module.build(params, context)
  if (JSON.stringify(plan) !== JSON.stringify(repeatedPlan)) {
    throw new Error(`${module.id}: build no determinista`)
  }

  validateWalkSpeed(module, params)
  validatePoses(module, params, plan)
}

function isValidFootprint(value: ReturnType<ArchetypeModule['footprint']>): boolean {
  if (value.kind === 'none') return true
  if (value.kind === 'rect') {
    return [value.w, value.d].every((side) =>
      Number.isFinite(side) && side >= 0,
    )
  }
  return Number.isFinite(value.r) && value.r >= 0
}

function validateWalkSpeed(module: ArchetypeModule, params: Params): void {
  if (!module.walkSpeed) return
  const speed = module.walkSpeed(params)
  if (!Number.isFinite(speed) || speed <= 0) {
    throw new Error(`${module.id}: walkSpeed no valido`)
  }
}

function validatePoses(
  module: ArchetypeModule,
  params: Params,
  plan: ReturnType<ArchetypeModule['build']>,
): void {
  if (!module.pose) return

  const states = ['idle', 'walk', 'wave', 'look', 'interact'] as const
  for (const state of states) {
    const pose = module.pose(params, state, 0.5, 1)
    for (const [joint, value] of Object.entries(pose)) {
      const unknownJoint = !Object.hasOwn(plan.joints, joint)
      const invalidRotation = value.rotation && !isFiniteVec3(value.rotation)
      const invalidPosition = value.position && !isFiniteVec3(value.position)
      if (unknownJoint || invalidRotation || invalidPosition) {
        throw new Error(`${module.id}: pose invalida para ${joint}`)
      }
    }
  }
}
