import { buildObstacles, entityRoute, validateRoute } from './pathing.ts'
import { validateParams, type Registry } from './registry.ts'
import { SCENE_LIMITS } from './limits.ts'
import type {
  Behavior,
  Environment,
  SceneEntity,
  SceneHotspot,
  SceneRoute,
  SceneV2,
  TerrainPatch,
  Vec3,
  Waypoint,
} from './types.ts'

export const SCENE_VERSION = 2
export { SCENE_LIMITS }

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const HEX_COLOR = /^#[\da-fA-F]{6}$/
const VALID_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/
const RESOURCE_TEXT = /(?:https?:|file:|data:|(?:^|\s)[a-z]:\\|\.\.)/i
const VALID_BEHAVIORS = ['idle', 'loop', 'pingpong'] as const
const VALID_STATES = ['idle', 'walk', 'wave', 'look', 'interact'] as const

type RecordValue = Record<string, unknown>
type Checker = { errors: string[]; error(path: string, message: string): void }
type ParsedList<T> = (value: unknown, index: number, checker: Checker) => T

export type SceneValidation =
  | { ok: true; scene: SceneV2 }
  | { ok: false; errors: string[] }

function createChecker(): Checker {
  const errors: string[] = []
  return {
    errors,
    error(path, message) {
      if (errors.length < SCENE_LIMITS.maxErrors) {
        errors.push(`${path}: ${message}`)
      }
    },
  }
}

function isPlainRecord(value: unknown): value is RecordValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function record(
  value: unknown,
  keys: readonly string[],
  path: string,
  checker: Checker,
  required: readonly string[] = keys,
): RecordValue {
  if (!isPlainRecord(value)) {
    checker.error(path, 'debe ser un objeto simple')
    return {}
  }

  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      checker.error(path, `clave no permitida ${key}`)
    } else if (!keys.includes(key)) {
      checker.error(path, `clave desconocida ${key}`)
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) checker.error(path, `falta la clave ${key}`)
  }
  return value
}

function text(
  value: unknown,
  path: string,
  checker: Checker,
  options: { free?: boolean; max?: number } = {},
): string {
  if (typeof value !== 'string') {
    checker.error(path, 'debe ser texto')
    return ''
  }

  const maximum = options.max ?? SCENE_LIMITS.maxString
  if (value.length > maximum) {
    checker.error(path, `demasiado largo (maximo ${maximum})`)
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    checker.error(path, 'caracteres de control no permitidos')
  }
  if (options.free && RESOURCE_TEXT.test(value)) {
    checker.error(path, 'texto con URL o ruta no permitido')
  }
  return value
}

function identifier(value: unknown, path: string, checker: Checker): string {
  const result = text(value, path, checker, {
    free: true,
    max: SCENE_LIMITS.maxId,
  })
  if (!VALID_ID.test(result)) checker.error(path, 'identificador no valido')
  return result
}

function number(
  value: unknown,
  path: string,
  checker: Checker,
  minimum: number = -SCENE_LIMITS.maxAbs,
  maximum: number = SCENE_LIMITS.maxAbs,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    checker.error(path, 'debe ser numero finito')
    return 0
  }
  if (value < minimum || value > maximum) {
    checker.error(path, `fuera de rango ${minimum}..${maximum}`)
  }
  return value
}

function color(value: unknown, path: string, checker: Checker): string {
  const result = text(value, path, checker, { max: 7 })
  if (!HEX_COLOR.test(result)) checker.error(path, 'color debe ser #rrggbb')
  return result.toLowerCase()
}

function vector3(value: unknown, path: string, checker: Checker): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) {
    checker.error(path, 'debe ser Vec3')
    return [0, 0, 0]
  }
  return [
    number(value[0], `${path}[0]`, checker),
    number(value[1], `${path}[1]`, checker),
    number(value[2], `${path}[2]`, checker),
  ]
}

function vector2(
  value: unknown,
  path: string,
  checker: Checker,
): readonly [number, number] {
  if (!Array.isArray(value) || value.length !== 2) {
    checker.error(path, 'debe ser Vec2')
    return [0, 0]
  }
  return [
    number(value[0], `${path}[0]`, checker),
    number(value[1], `${path}[1]`, checker),
  ]
}

function parseEnvironment(value: unknown, checker: Checker): Environment {
  const rootKeys = ['theme', 'palette', 'ground', 'light', 'fog', 'camera']
  const root = record(value, rootKeys, 'environment', checker)
  const palette = record(
    root.palette,
    ['sky', 'ground', 'accent', 'foliage', 'wood', 'path'],
    'environment.palette',
    checker,
    ['sky', 'ground', 'accent'],
  )
  const ground = record(
    root.ground,
    ['color', 'patches'],
    'environment.ground',
    checker,
  )
  const light = record(
    root.light,
    ['ambientColor', 'ambientIntensity', 'sunColor', 'sunIntensity', 'direction'],
    'environment.light',
    checker,
  )
  const fog = record(
    root.fog,
    ['color', 'near', 'far', 'density'],
    'environment.fog',
    checker,
  )
  const camera = record(
    root.camera,
    ['target', 'distance', 'polar', 'azimuth'],
    'environment.camera',
    checker,
  )

  return {
    theme: text(root.theme, 'environment.theme', checker, {
      free: true,
      max: 80,
    }),
    palette: parsePalette(palette, checker),
    ground: parseGround(ground, checker),
    light: parseLight(light, checker),
    fog: parseFog(fog, checker),
    camera: parseCamera(camera, checker),
  }
}

function parsePalette(
  input: RecordValue,
  checker: Checker,
): Environment['palette'] {
  const palette: Environment['palette'] = {
    sky: color(input.sky, 'environment.palette.sky', checker),
    ground: color(input.ground, 'environment.palette.ground', checker),
    accent: color(input.accent, 'environment.palette.accent', checker),
  }
  for (const key of ['foliage', 'wood', 'path'] as const) {
    if (input[key] !== undefined) {
      palette[key] = color(input[key], `environment.palette.${key}`, checker)
    }
  }
  return palette
}

function parseGround(
  input: RecordValue,
  checker: Checker,
): Environment['ground'] {
  const patches: TerrainPatch[] = []
  const rawPatches = input.patches

  if (!Array.isArray(rawPatches) || rawPatches.length > 256) {
    checker.error('environment.ground.patches', 'lista invalida o demasiado larga')
  } else {
    rawPatches.forEach((patch, index) => {
      patches.push(parsePatch(patch, index, checker))
    })
  }

  return {
    color: color(input.color, 'environment.ground.color', checker),
    patches,
  }
}

function parsePatch(value: unknown, index: number, checker: Checker): TerrainPatch {
  const path = `environment.ground.patches[${index}]`
  const patch = record(
    value,
    ['id', 'shape', 'center', 'size', 'color', 'density'],
    path,
    checker,
    ['id', 'shape', 'center', 'size', 'color'],
  )
  const shape = patch.shape === 'rect' || patch.shape === 'circle'
    ? patch.shape
    : undefined
  if (!shape) checker.error(`${path}.shape`, 'forma no valida')

  const size = vector2(patch.size, `${path}.size`, checker)
  if (size.some((dimension) => dimension <= 0)) {
    checker.error(`${path}.size`, 'las dimensiones deben ser positivas')
  }

  const result: TerrainPatch = {
    id: identifier(patch.id, `${path}.id`, checker),
    shape: shape ?? 'circle',
    center: vector2(patch.center, `${path}.center`, checker),
    size,
    color: color(patch.color, `${path}.color`, checker),
  }
  if (patch.density !== undefined) {
    result.density = number(patch.density, `${path}.density`, checker, 0, 1)
  }
  return result
}

function parseLight(input: RecordValue, checker: Checker): Environment['light'] {
  return {
    ambientColor: color(input.ambientColor, 'environment.light.ambientColor', checker),
    ambientIntensity: number(
      input.ambientIntensity,
      'environment.light.ambientIntensity',
      checker,
      0,
      10,
    ),
    sunColor: color(input.sunColor, 'environment.light.sunColor', checker),
    sunIntensity: number(
      input.sunIntensity,
      'environment.light.sunIntensity',
      checker,
      0,
      10,
    ),
    direction: vector3(input.direction, 'environment.light.direction', checker),
  }
}

function parseFog(input: RecordValue, checker: Checker): Environment['fog'] {
  return {
    color: color(input.color, 'environment.fog.color', checker),
    near: number(input.near, 'environment.fog.near', checker, 0, 10000),
    far: number(input.far, 'environment.fog.far', checker, 0, 10000),
    density: number(input.density, 'environment.fog.density', checker, 0, 1),
  }
}

function parseCamera(input: RecordValue, checker: Checker): Environment['camera'] {
  return {
    target: vector3(input.target, 'environment.camera.target', checker),
    distance: number(
      input.distance,
      'environment.camera.distance',
      checker,
      0.1,
      1000,
    ),
    polar: number(input.polar, 'environment.camera.polar', checker, 0, Math.PI),
    azimuth: number(
      input.azimuth,
      'environment.camera.azimuth',
      checker,
      -Math.PI * 100,
      Math.PI * 100,
    ),
  }
}

function parseBehavior(
  value: unknown,
  path: string,
  checker: Checker,
): Behavior | undefined {
  if (value === undefined) return undefined
  const behavior = record(
    value,
    ['mode', 'route', 'speed', 'startState'],
    path,
    checker,
    ['mode', 'route'],
  )
  const mode = VALID_BEHAVIORS.find((candidate) => candidate === behavior.mode)
  if (!mode) checker.error(`${path}.mode`, 'modo no valido')

  const route: Array<string | Vec3> = []
  if (!Array.isArray(behavior.route)
    || behavior.route.length > SCENE_LIMITS.maxWaypoints) {
    checker.error(`${path}.route`, 'ruta invalida')
  } else {
    behavior.route.forEach((point, index) => {
      const pointPath = `${path}.route[${index}]`
      route.push(typeof point === 'string'
        ? identifier(point, pointPath, checker)
        : vector3(point, pointPath, checker))
    })
  }

  const result: Behavior = { mode: mode ?? 'idle', route }
  if (behavior.speed !== undefined) {
    result.speed = number(behavior.speed, `${path}.speed`, checker, 0, 100)
  }
  if (behavior.startState !== undefined) {
    const state = VALID_STATES.find((candidate) =>
      candidate === behavior.startState,
    )
    if (!state) checker.error(`${path}.startState`, 'estado no valido')
    else result.startState = state
  }
  return result
}

function parseEntity(
  value: unknown,
  index: number,
  registry: Registry,
  checker: Checker,
): SceneEntity {
  const path = `entities[${index}]`
  const input = record(
    value,
    [
      'id', 'archetype', 'name', 'description', 'position', 'rotationY',
      'scale', 'params', 'behavior', 'hotspot',
    ],
    path,
    checker,
    [
      'id', 'archetype', 'name', 'description', 'position', 'rotationY',
      'scale', 'params',
    ],
  )
  const archetype = text(input.archetype, `${path}.archetype`, checker, {
    free: true,
    max: SCENE_LIMITS.maxId,
  })
  const module = registry.get(archetype)
  if (!module) checker.error(`${path}.archetype`, `arquetipo desconocido ${archetype}`)

  const params = module
    ? validateParams(module, input.params)
    : { ok: false as const, errors: ['arquetipo desconocido'] }
  if (!params.ok) {
    params.errors.forEach((error) => checker.error(`${path}.${error}`, 'parametro no valido'))
  }

  const hotspot = input.hotspot === undefined
    ? undefined
    : parseEntityHotspot(input.hotspot, path, checker)

  return {
    id: identifier(input.id, `${path}.id`, checker),
    archetype,
    name: text(input.name, `${path}.name`, checker, { free: true, max: 120 }),
    description: text(input.description, `${path}.description`, checker, {
      free: true,
      max: 1000,
    }),
    position: vector3(input.position, `${path}.position`, checker),
    rotationY: number(
      input.rotationY,
      `${path}.rotationY`,
      checker,
      -Math.PI * 100,
      Math.PI * 100,
    ),
    scale: number(input.scale, `${path}.scale`, checker, 0.01, 100),
    params: params.ok ? params.params : {},
    ...(input.behavior === undefined
      ? {}
      : { behavior: parseBehavior(input.behavior, `${path}.behavior`, checker) }),
    ...(hotspot ? { hotspot } : {}),
  }
}

function parseEntityHotspot(
  value: unknown,
  entityPath: string,
  checker: Checker,
): NonNullable<SceneEntity['hotspot']> {
  const path = `${entityPath}.hotspot`
  const input = record(value, ['label', 'text'], path, checker)
  return {
    label: text(input.label, `${path}.label`, checker, { free: true, max: 120 }),
    text: text(input.text, `${path}.text`, checker, { free: true, max: 1000 }),
  }
}

function parseWaypoint(value: unknown, index: number, checker: Checker): Waypoint {
  const path = `waypoints[${index}]`
  const input = record(
    value,
    ['id', 'position', 'wait'],
    path,
    checker,
    ['id', 'position'],
  )
  return {
    id: identifier(input.id, `${path}.id`, checker),
    position: vector3(input.position, `${path}.position`, checker),
    ...(input.wait === undefined
      ? {}
      : { wait: number(input.wait, `${path}.wait`, checker, 0, 3600) }),
  }
}

function parseRoute(value: unknown, index: number, checker: Checker): SceneRoute {
  const path = `routes[${index}]`
  const input = record(value, ['id', 'waypointIds'], path, checker)
  const waypointIds: string[] = []
  if (!Array.isArray(input.waypointIds)
    || input.waypointIds.length < 1
    || input.waypointIds.length > SCENE_LIMITS.maxWaypoints) {
    checker.error(`${path}.waypointIds`, 'cantidad no valida')
  } else {
    input.waypointIds.forEach((value, waypointIndex) => {
      const field = `${path}.waypointIds[${waypointIndex}]`
      waypointIds.push(identifier(value, field, checker))
    })
  }
  return { id: identifier(input.id, `${path}.id`, checker), waypointIds }
}

function parseHotspot(
  value: unknown,
  index: number,
  checker: Checker,
): SceneHotspot {
  const path = `hotspots[${index}]`
  const input = record(
    value,
    ['id', 'entityId', 'position', 'label', 'text'],
    path,
    checker,
    ['id', 'label', 'text'],
  )
  const hasEntity = input.entityId !== undefined
  const hasPosition = input.position !== undefined
  if (hasEntity === hasPosition) {
    checker.error(path, 'requiere entityId o position')
  }

  return {
    id: identifier(input.id, `${path}.id`, checker),
    ...(hasEntity
      ? { entityId: identifier(input.entityId, `${path}.entityId`, checker) }
      : {}),
    ...(hasPosition
      ? { position: vector3(input.position, `${path}.position`, checker) }
      : {}),
    label: text(input.label, `${path}.label`, checker, { free: true, max: 120 }),
    text: text(input.text, `${path}.text`, checker, { free: true, max: 1000 }),
  }
}

function parseList<T>(
  root: RecordValue,
  key: string,
  maximum: number,
  parser: ParsedList<T>,
  checker: Checker,
): T[] {
  const value = root[key]
  if (!Array.isArray(value)) {
    checker.error(key, 'debe ser lista')
    return []
  }
  if (value.length > maximum) {
    checker.error(key, `demasiados elementos (maximo ${maximum})`)
  }
  return value.map((item, index) => parser(item, index, checker))
}

function reportDuplicateIds(
  values: readonly string[],
  path: string,
  checker: Checker,
): void {
  if (new Set(values).size !== values.length) {
    checker.error(path, 'ids duplicados')
  }
}

function validateReferences(
  scene: Pick<SceneV2, 'entities' | 'waypoints' | 'routes' | 'hotspots'>,
  checker: Checker,
): void {
  const waypointIds = new Set(scene.waypoints.map((waypoint) => waypoint.id))
  const entityIds = new Set(scene.entities.map((entity) => entity.id))

  scene.routes.forEach((route, index) => {
    for (const waypointId of route.waypointIds) {
      if (!waypointIds.has(waypointId)) {
        checker.error(`routes[${index}]`, `waypoint inexistente ${waypointId}`)
      }
    }
  })
  scene.hotspots.forEach((hotspot, index) => {
    if (hotspot.entityId && !entityIds.has(hotspot.entityId)) {
      checker.error(`hotspots[${index}]`, `entidad inexistente ${hotspot.entityId}`)
    }
  })
}

function validateMovement(
  scene: Pick<SceneV2, 'entities' | 'waypoints' | 'routes'>,
  registry: Registry,
  checker: Checker,
): void {
  const movers = scene.entities.filter((entity) =>
    entity.behavior && entity.behavior.mode !== 'idle',
  )
  if (movers.length > SCENE_LIMITS.maxMovers) {
    checker.error('entities', `maximo ${SCENE_LIMITS.maxMovers} entidades moviles`)
  }

  const obstacles = buildObstacles(scene.entities, (entity) =>
    registry.get(entity.archetype)?.footprint(entity.params, entity.scale)
      ?? { kind: 'none' },
  )
  for (const entity of movers) {
    validateEntityRoute(entity, scene, obstacles, checker)
  }
}

function validateEntityRoute(
  entity: SceneEntity,
  scene: Pick<SceneV2, 'waypoints' | 'routes'>,
  obstacles: ReturnType<typeof buildObstacles>,
  checker: Checker,
): void {
  const behavior = entity.behavior
  if (!behavior) return
  const path = `entities.${entity.id}.behavior.route`
  const points = entityRoute(entity, scene.waypoints, scene.routes)

  if (points.length < 2) {
    checker.error(path, 'una entidad movil necesita al menos dos puntos')
  }
  const missingWaypoint = behavior.route.some((point) =>
    typeof point === 'string'
      && !scene.waypoints.some((waypoint) => waypoint.id === point),
  )
  if (missingWaypoint) checker.error(path, 'waypoint inexistente')
  if (behavior.route.length !== points.length) return

  const mode = behavior.mode === 'loop' ? 'loop' : 'pingpong'
  const others = obstacles.filter((obstacle) => obstacle.id !== entity.id)
  for (const error of validateRoute(points, mode, others)) {
    checker.error(path, error)
  }
}

function jsonSize(input: unknown): number | undefined {
  const json = JSON.stringify(input)
  return json === undefined
    ? undefined
    : new TextEncoder().encode(json).byteLength
}

export function validateScene(input: unknown, registry: Registry): SceneValidation {
  let size: number | undefined
  try {
    size = jsonSize(input)
  } catch {
    return { ok: false, errors: ['escena: no serializable'] }
  }
  if (size === undefined || size > SCENE_LIMITS.maxBytes) {
    return {
      ok: false,
      errors: ['escena: excede el tamano JSON maximo o no es serializable'],
    }
  }

  const checker = createChecker()
  const root = record(
    input,
    ['version', 'name', 'seed', 'environment', 'entities', 'waypoints', 'routes', 'hotspots'],
    'scene',
    checker,
  )
  if (root.version !== SCENE_VERSION) {
    checker.error('version', 'se esperaba version 2')
  }

  const name = text(root.name, 'name', checker, { free: true, max: 120 })
  const seed = number(root.seed, 'seed', checker, 0, 2147483647)
  if (!Number.isInteger(seed)) checker.error('seed', 'debe ser entero')

  const scene: SceneV2 = {
    version: SCENE_VERSION,
    name,
    seed,
    environment: parseEnvironment(root.environment, checker),
    entities: parseList(
      root,
      'entities',
      SCENE_LIMITS.maxEntities,
      (value, index, c) => parseEntity(value, index, registry, c),
      checker,
    ),
    waypoints: parseList(
      root,
      'waypoints',
      SCENE_LIMITS.maxWaypoints,
      parseWaypoint,
      checker,
    ),
    routes: parseList(
      root,
      'routes',
      SCENE_LIMITS.maxRoutes,
      parseRoute,
      checker,
    ),
    hotspots: parseList(
      root,
      'hotspots',
      SCENE_LIMITS.maxHotspots,
      parseHotspot,
      checker,
    ),
  }

  const ids = [
    ...scene.entities.map((entity) => entity.id),
    ...scene.waypoints.map((waypoint) => waypoint.id),
    ...scene.routes.map((route) => route.id),
    ...scene.hotspots.map((hotspot) => hotspot.id),
    ...scene.environment.ground.patches.map((patch) => patch.id),
  ]
  reportDuplicateIds(ids, 'scene', checker)
  validateReferences(scene, checker)
  validateMovement(scene, registry, checker)
  if (scene.environment.fog.far < scene.environment.fog.near) {
    checker.error('environment.fog', 'far debe ser mayor o igual a near')
  }

  return checker.errors.length > 0
    ? { ok: false, errors: checker.errors }
    : { ok: true, scene }
}
