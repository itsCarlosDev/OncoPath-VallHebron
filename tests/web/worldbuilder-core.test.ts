import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ARCHETYPE_IDS,
  createRegistry,
  defaultParams,
  validateParams,
} from '../../web/src/components/worldbuilder/core/registry.ts'
import { validateScene, SCENE_LIMITS } from '../../web/src/components/worldbuilder/core/sceneSchema.ts'
import {
  applyOperations,
  validateBatch,
} from '../../web/src/components/worldbuilder/core/operations.ts'
import { createHistory } from '../../web/src/components/worldbuilder/core/history.ts'
import {
  createPersistence,
  exportScene,
  importScene,
  MAX_SLOT_BYTES,
  restoreDefault,
} from '../../web/src/components/worldbuilder/core/persistence.ts'
import { listPresets, getPreset } from '../../web/src/components/worldbuilder/core/presets/catalog.ts'
import {
  buildObstacles,
  segmentHitsObstacle,
} from '../../web/src/components/worldbuilder/core/pathing.ts'
import type {
  ArchetypeModule,
  Family,
  ParamSpec,
  SceneEntity,
  SceneV2,
} from '../../web/src/components/worldbuilder/core/types.ts'

const BUILDINGS = ['house', 'tower', 'pyramid', 'shop']
const CHARACTERS = ['human', 'camel', 'deer', 'bird']
const PLANTS = ['tree', 'palm', 'cactus', 'bush']
const COMMON_PARAMS: ArchetypeModule['params'] = [
  {
    key: 'size',
    label: 'Tamano',
    type: 'number',
    min: 0.5,
    max: 3,
    step: 0.5,
    default: 1,
  },
  { key: 'color', label: 'Color', type: 'color', default: '#abcdef' },
  {
    key: 'material',
    label: 'Material',
    type: 'enum',
    options: [
      { value: 'stone', label: 'Piedra' },
      { value: 'wood', label: 'Madera' },
    ],
    default: 'stone',
  },
  { key: 'enabled', label: 'Activo', type: 'boolean', default: true },
  { key: 'note', label: 'Nota', type: 'text', maxLength: 20, default: '' },
]

function familyFor(id: string): Family {
  if (BUILDINGS.includes(id)) return 'building'
  if (id === 'human') return 'character'
  if (['camel', 'deer', 'bird'].includes(id)) return 'animal'
  if (PLANTS.includes(id)) return 'plant'
  return 'prop'
}

function moduleFor(id: string): ArchetypeModule {
  return {
    id,
    family: familyFor(id),
    label: id,
    category: 'Catalogo',
    icon: '🏠',
    params: COMMON_PARAMS,
    footprint: (_params, scale) => {
      if (BUILDINGS.includes(id)) {
        return { kind: 'rect', w: 6 * scale, d: 6 * scale }
      }
      if (CHARACTERS.includes(id)) return { kind: 'none' }
      return { kind: 'circle', r: 0.3 * scale }
    },
    build: () => ({
      parts: [],
      joints: {},
      bounds: { min: [0, 0, 0], max: [1, 1, 1] },
    }),
  }
}

const registry = createRegistry()
for (const id of ARCHETYPE_IDS) registry.register(moduleFor(id))

function numberSpec(
  key: string,
  minimum: number,
  maximum: number,
  step: number,
  value: number,
): ParamSpec {
  return {
    key,
    label: key,
    type: 'number',
    min: minimum,
    max: maximum,
    step,
    default: value,
  }
}

function colorSpec(key: string, value = '#aabbcc'): ParamSpec {
  return { key, label: key, type: 'color', default: value }
}

function booleanSpec(key: string, value = false): ParamSpec {
  return { key, label: key, type: 'boolean', default: value }
}

function textSpec(key: string, value: string, maxLength = 20): ParamSpec {
  return { key, label: key, type: 'text', maxLength, default: value }
}

function enumSpec(key: string, values: string[], selected: string): ParamSpec {
  return {
    key,
    label: key,
    type: 'enum',
    options: values.map((value) => ({ value, label: value })),
    default: selected,
  }
}

const FACADE_PARAMS: ParamSpec[] = [
  numberSpec('width', 2, 8, 0.25, 4),
  numberSpec('height', 2, 8, 0.25, 3),
  colorSpec('color', '#d88e62'),
  colorSpec('trim', '#f3d39b'),
  enumSpec('style', ['warm', 'stone', 'wood', 'mediterranean'], 'warm'),
]

function contractParamsFor(id: string): readonly ParamSpec[] {
  if (id === 'house') {
    return [
      ...FACADE_PARAMS,
      enumSpec('roof', ['gable', 'hip', 'flat', 'mansard'], 'gable'),
      booleanSpec('chimney', true),
      booleanSpec('dormer'),
      booleanSpec('balcony'),
      booleanSpec('plants', true),
      booleanSpec('awning'),
      textSpec('sign', 'HOGAR', 18),
    ]
  }
  if (id === 'shop') {
    return [
      ...FACADE_PARAMS,
      booleanSpec('awning', true),
      textSpec('sign', 'MERCADO', 18),
    ]
  }
  if (id === 'tower') {
    return [
      numberSpec('width', 2, 6, 0.25, 3),
      numberSpec('height', 3, 12, 0.5, 7),
      colorSpec('color'),
      enumSpec('top', ['battlements', 'cone'], 'battlements'),
    ]
  }
  if (id === 'pyramid') {
    return [
      numberSpec('width', 2, 12, 0.5, 6),
      numberSpec('height', 2, 12, 0.5, 6),
      numberSpec('sides', 3, 8, 1, 4),
      enumSpec('variant', ['smooth', 'stepped'], 'stepped'),
      colorSpec('color', '#d5a65c'),
    ]
  }
  if (id === 'human') {
    return [
      colorSpec('skin', '#c98158'),
      colorSpec('outfit', '#e77952'),
      colorSpec('hairColor', '#49352d'),
      enumSpec(
        'hair',
        ['auto', 'short', 'long', 'ponytail', 'fringe', 'bun', 'hat', 'bald'],
        'auto',
      ),
      enumSpec('clothes', ['shirt', 'jacket', 'dress'], 'shirt'),
      enumSpec(
        'accessory',
        ['auto', 'none', 'glasses', 'backpack', 'scarf'],
        'auto',
      ),
      booleanSpec('glasses'),
      booleanSpec('backpack'),
      booleanSpec('scarf'),
      booleanSpec('hat'),
      numberSpec('height', 0.8, 1.35, 0.01, 1),
    ]
  }
  if (id === 'camel' || id === 'deer') {
    return [
      colorSpec('coat'),
      colorSpec('accent'),
      numberSpec('size', 0.7, 1.5, 0.05, 1),
      booleanSpec('saddle', id === 'camel'),
      booleanSpec('antlers', id === 'deer'),
    ]
  }
  if (id === 'bird') return [colorSpec('feathers'), colorSpec('belly')]
  if (PLANTS.includes(id)) return plantContractParams(id)
  return propContractParams(id)
}

function plantContractParams(id: string): readonly ParamSpec[] {
  if (id === 'tree') {
    return [
      colorSpec('leaf', '#5c8d59'),
      colorSpec('bark', '#8b6245'),
      enumSpec('form', ['round', 'conical', 'lush'], 'round'),
      numberSpec('height', 1.5, 6, 0.25, 3.5),
    ]
  }
  if (id === 'palm') {
    return [
      colorSpec('leaf', '#4c966b'),
      colorSpec('bark', '#a57849'),
      numberSpec('height', 2, 7, 0.25, 4),
    ]
  }
  if (id === 'cactus') {
    return [colorSpec('leaf', '#4f9368'), numberSpec('height', 1, 4, 0.25, 2.5)]
  }
  return [
    colorSpec('leaf', '#688b55'),
    numberSpec('size', 0.6, 2.5, 0.1, 1.2),
  ]
}

function propContractParams(id: string): readonly ParamSpec[] {
  const colors: Record<string, string> = {
    bench: '#9b6847',
    lamp: '#4b5154',
    planter: '#be7558',
    fence: '#ac8157',
    sign: '#8d5139',
    stall: '#c7614d',
    fountain: '#7babb0',
    obelisk: '#c29a65',
    rock: '#958d80',
    pool: '#54aeb0',
  }
  const params: ParamSpec[] = [
    colorSpec('color', colors[id]),
    colorSpec('accent', '#f1d28f'),
    numberSpec('size', 0.5, 2, 0.1, 1),
  ]
  if (id === 'planter') params.push(booleanSpec('flowers', true))
  if (id === 'fence') params.push(numberSpec('length', 1, 5, 0.25, 2))
  if (id === 'sign') params.push(textSpec('text', 'PLAZA', 20))
  return params
}

const contractRegistry = createRegistry()
for (const id of ARCHETYPE_IDS) {
  contractRegistry.register({
    ...moduleFor(id),
    params: contractParamsFor(id),
  })
}

const TEST_ENVIRONMENT: SceneV2['environment'] = {
  theme: 'Test',
  palette: { sky: '#aabbcc', ground: '#aabbcc', accent: '#aabbcc' },
  ground: { color: '#aabbcc', patches: [] },
  light: {
    ambientColor: '#ffffff',
    ambientIntensity: 0.5,
    sunColor: '#ffffff',
    sunIntensity: 1,
    direction: [0, 1, 0],
  },
  fog: { color: '#ffffff', near: 10, far: 100, density: 0 },
  camera: { target: [0, 0, 0], distance: 20, polar: 1, azimuth: 0 },
}

function emptyScene(): SceneV2 {
  return {
    version: 2,
    name: 'Mundo',
    seed: 7,
    environment: structuredClone(TEST_ENVIRONMENT),
    entities: [],
    waypoints: [],
    routes: [],
    hotspots: [],
  }
}

function entity(
  id: string,
  archetype = 'house',
  position: SceneEntity['position'] = [20, 0, 20],
): SceneEntity {
  return {
    id,
    archetype,
    name: id,
    description: '',
    position,
    rotationY: 0,
    scale: 1,
    params: {},
  }
}

function sceneWithEntity(value = entity('house-a')): SceneV2 {
  const scene = emptyScene()
  scene.entities.push(value)
  return scene
}

function checked(input: unknown) {
  return validateScene(input, registry)
}

function assertInvalid(input: unknown, pattern: RegExp): void {
  const result = checked(input)
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.errors.join('\n'), pattern)
}

function runOperation(scene: SceneV2, operation: unknown) {
  const result = applyOperations(scene, { version: 1, ops: [operation] }, registry)
  assert.equal(result.ok, true, result.ok ? '' : JSON.stringify(result.errors))
  return result.ok ? result.scene : scene
}

test('registry lists all fixed archetypes by family and category', () => {
  assert.equal(registry.list().length, ARCHETYPE_IDS.length)
  assert.equal(registry.listByFamily('building').length, 4)
  assert.equal(registry.listByCategory('Catalogo').length, ARCHETYPE_IDS.length)
})

test('contract registry covers the exact 22 kit archetypes', () => {
  assert.equal(contractRegistry.list().length, 22)
  assert.deepEqual(
    contractRegistry.list().map((module) => module.id),
    ARCHETYPE_IDS,
  )
})

test('registry rejects duplicate archetype ids', () => {
  assert.throws(() => registry.register(moduleFor('house')), /duplicado/)
})

test('registry rejects invalid parameter defaults and ranges', () => {
  const module = moduleFor('house')
  module.params = [{
    key: 'size',
    label: 'Tamano',
    type: 'number',
    min: 2,
    max: 1,
    step: 1,
    default: 1,
  }]
  assert.throws(() => createRegistry().register(module), /rango/)
})

test('registry rejects unknown archetype ids and malformed mesh plans', () => {
  assert.throws(() => createRegistry().register(moduleFor('unknown')), /id de arquetipo/)
  const malformed = moduleFor('house')
  malformed.build = () => ({
    parts: [{
      id: 'part',
      shape: 'box',
      size: [1, 1, 1],
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      color: 'red',
    }],
    joints: {},
    bounds: { min: [0, 0, 0], max: [1, 1, 1] },
  })
  assert.throws(() => createRegistry().register(malformed), /color invalido/)
})

test('registry defaults include every declared parameter', () => {
  assert.deepEqual(defaultParams(registry.get('house')!), {
    size: 1,
    color: '#abcdef',
    material: 'stone',
    enabled: true,
    note: '',
  })
})

test('parameter validation accepts values in range and normalizes defaults', () => {
  const result = validateParams(registry.get('house')!, { size: 2 })
  assert.equal(result.ok, true)
  if (result.ok) assert.equal(result.params.material, 'stone')
})

test('parameter validation rejects values outside numeric ranges', () => {
  assert.equal(validateParams(registry.get('house')!, { size: 4 }).ok, false)
})

test('parameter validation rejects wrong types and unknown keys', () => {
  const module = registry.get('house')!
  assert.equal(validateParams(module, { size: '2' }).ok, false)
  assert.equal(validateParams(module, { size: 1, extra: true }).ok, false)
})

test('parameter validation checks colors, enums, booleans, and text length', () => {
  const module = registry.get('house')!
  for (const value of [
    { color: '#fff' },
    { material: 'plastic' },
    { enabled: 'yes' },
    { note: 'x'.repeat(21) },
  ]) {
    assert.equal(validateParams(module, value).ok, false)
  }
})

test('scene accepts a normalized V2 document', () => {
  const result = checked(emptyScene())
  assert.equal(result.ok, true)
})

test('scene rejects unsupported versions', () => {
  assertInvalid({ ...emptyScene(), version: 1 }, /version/)
})

test('scene rejects unknown fields at the root and within entities', () => {
  assertInvalid({ ...emptyScene(), injected: true }, /clave desconocida/)
  const badEntity = { ...entity('bad'), url: 'https://example.test/model.glb' }
  assertInvalid(sceneWithEntity(badEntity), /clave desconocida/)
})

test('scene rejects prototype pollution keys from parsed JSON', () => {
  const raw = JSON.stringify(emptyScene()).replace(
    '{',
    '{"__proto__":{"x":1},',
  )
  assertInvalid(JSON.parse(raw), /clave no permitida/)
})

test('scene enforces the entity count limit', () => {
  const scene = emptyScene()
  scene.entities = Array.from(
    { length: SCENE_LIMITS.maxEntities + 1 },
    (_, index) => entity(`entity-${index}`),
  )
  assertInvalid(scene, /maximo 400/)
})

test('scene limits the number of moving entities', () => {
  const scene = emptyScene()
  scene.entities = Array.from({ length: SCENE_LIMITS.maxMovers + 1 }, (_, index) => ({
    ...entity(`mover-${index}`, 'human'),
    behavior: { mode: 'loop' as const, route: [[0, 0, 0], [1, 0, 1]] },
  }))
  assertInvalid(scene, /entidades moviles/)
})

test('scene rejects serialized input over the byte limit', () => {
  assertInvalid('x'.repeat(SCENE_LIMITS.maxBytes + 1), /tamano JSON/)
})

test('scene rejects dangling route and hotspot references', () => {
  const routeScene = emptyScene()
  routeScene.routes.push({ id: 'route-a', waypointIds: ['missing'] })
  assertInvalid(routeScene, /waypoint inexistente/)

  const hotspotScene = emptyScene()
  hotspotScene.hotspots.push({
    id: 'hotspot-a',
    entityId: 'missing',
    label: 'Punto',
    text: 'Descripcion',
  })
  assertInvalid(hotspotScene, /entidad inexistente/)
})

test('scene rejects duplicate ids across entities and waypoints', () => {
  const scene = sceneWithEntity(entity('same'))
  scene.waypoints.push({ id: 'same', position: [0, 0, 0] })
  assertInvalid(scene, /ids duplicados/)
})

test('scene rejects an archetype missing from the registry', () => {
  assertInvalid(sceneWithEntity(entity('bad', 'unknown')), /arquetipo desconocido/)
})

test('scene rejects archetype parameters outside their declared range', () => {
  const bad = entity('bad')
  bad.params = { size: 8 }
  assertInvalid(sceneWithEntity(bad), /parametro no valido/)
})

test('scene rejects unsafe URLs and local paths in free text', () => {
  for (const text of [
    'https://example.test',
    'file:///secret',
    'data:text/plain,secret',
    'C:\\private\\file',
    'subdir/../file',
  ]) {
    assertInvalid({ ...emptyScene(), name: text }, /URL o ruta/)
  }
})

test('scene validates finite vectors, colors, and string limits', () => {
  const invalidColor = structuredClone(TEST_ENVIRONMENT)
  invalidColor.palette.sky = 'blue'
  assertInvalid({ ...emptyScene(), environment: invalidColor }, /#rrggbb/)

  const invalidVector = sceneWithEntity(entity('bad', 'house', [Infinity, 0, 0]))
  assertInvalid(invalidVector, /numero finito/)
  assertInvalid({ ...emptyScene(), name: 'a'.repeat(121) }, /demasiado largo/)
})

test('village has required buildings, residents, routes, and valid hotspots', () => {
  const scene = getPreset('village')!
  const buildings = scene.entities.filter((item) => BUILDINGS.includes(item.archetype))
  const people = scene.entities.filter((item) => item.archetype === 'human')
  assert.ok(buildings.length >= 4 && buildings.length <= 6)
  assert.equal(people.length, 3)
  assert.ok(people.every((person) => person.behavior?.route.length === 2))
  assert.equal(scene.hotspots.length, 4)
  const validation = validateScene(scene, contractRegistry)
  assert.equal(validation.ok, true, validation.ok ? '' : validation.errors.join('\n'))
  const styles = buildings
    .filter((building) => building.archetype === 'house')
    .map((building) => building.params.style)
  assert.deepEqual(styles, ['warm', 'stone', 'mediterranean'])
})

test('desert contains three pyramids, moving camels, and valid hotspots', () => {
  const scene = getPreset('desert')!
  assert.equal(
    scene.entities.filter((item) => item.archetype === 'pyramid').length,
    3,
  )
  assert.equal(scene.entities.filter((item) => item.archetype === 'camel').length, 2)
  assert.equal(scene.hotspots.length, 4)
  const validation = validateScene(scene, contractRegistry)
  assert.equal(validation.ok, true, validation.ok ? '' : validation.errors.join('\n'))
  assert.deepEqual(
    scene.entities
      .filter((item) => item.archetype === 'pyramid')
      .map((item) => item.params.variant),
    ['stepped', 'smooth', 'stepped'],
  )
})

test('nature includes trees, shrubs, rocks, deer, birds, a pond, and a cabin', () => {
  const scene = getPreset('nature')!
  assert.ok(scene.entities.some((item) => item.archetype === 'tree'))
  assert.ok(scene.entities.some((item) => item.archetype === 'bush'))
  assert.ok(scene.entities.some((item) => item.archetype === 'rock'))
  assert.ok(scene.entities.some((item) => item.archetype === 'deer'))
  assert.ok(scene.entities.some((item) => item.archetype === 'bird'))
  assert.ok(scene.entities.some((item) => item.archetype === 'pool'))
  assert.ok(scene.entities.some((item) => item.id === 'house-wood'))
  assert.equal(
    scene.entities.find((item) => item.id === 'house-wood')?.params.style,
    'wood',
  )
  assert.equal(scene.hotspots.length, 4)
  const validation = validateScene(scene, contractRegistry)
  assert.equal(validation.ok, true, validation.ok ? '' : validation.errors.join('\n'))
  const forms = scene.entities
    .filter((item) => item.archetype === 'tree')
    .map((item) => item.params.form)
  assert.deepEqual(forms.slice(0, 3), ['round', 'conical', 'lush'])
})

test('preset routes stay clear of building footprints', () => {
  for (const preset of listPresets()) {
    const scene = getPreset(preset.id)!
    const obstacles = buildObstacles(scene.entities, (item) =>
      registry.get(item.archetype)!.footprint(item.params, item.scale),
    ).filter((obstacle) => {
      const source = scene.entities.find((item) => item.id === obstacle.id)
      return !source || !CHARACTERS.includes(source.archetype)
    })

    for (const mover of scene.entities.filter((item) => item.behavior)) {
      const points = mover.behavior!.route.map((point) =>
        typeof point === 'string'
          ? scene.waypoints.find((waypoint) => waypoint.id === point)!.position
          : point,
      )
      for (let index = 0; index < points.length - 1; index++) {
        const start = { x: points[index][0], z: points[index][2] }
        const end = { x: points[index + 1][0], z: points[index + 1][2] }
        assert.ok(!obstacles.some((obstacle) =>
          segmentHitsObstacle(start, end, obstacle),
        ), `${preset.id}/${mover.id} cruza una huella`)
      }
    }
  }
})

test('preset lookup returns an independent copy each time', () => {
  assert.deepEqual(getPreset('desert'), getPreset('desert'))
  assert.deepEqual(listPresets().map((preset) => preset.id), [
    'village', 'desert', 'nature', 'vall-hebron',
  ])
})

test('all preset parameters match the real kit contracts', () => {
  for (const preset of listPresets()) {
    const scene = getPreset(preset.id)!
    const result = validateScene(scene, contractRegistry)
    assert.equal(result.ok, true, result.ok ? '' : result.errors.join('\n'))
  }
})

test('createEntity uses archetype defaults', () => {
  const result = runOperation(emptyScene(), {
    type: 'createEntity',
    id: 'new-house',
    archetype: 'house',
  })
  assert.deepEqual(result.entities[0].params, defaultParams(registry.get('house')!))
})

test('deleteEntity removes the entity and its linked hotspots', () => {
  const scene = sceneWithEntity(entity('house-a'))
  scene.hotspots.push({
    id: 'hotspot-a',
    entityId: 'house-a',
    label: 'Casa',
    text: 'Punto de interes',
  })
  const result = runOperation(scene, { type: 'deleteEntity', id: 'house-a' })
  assert.equal(result.entities.length, 0)
  assert.equal(result.hotspots.length, 0)
})

test('changeArchetype changes house to pyramid and preserves metadata and transform', () => {
  const source = entity('house-a')
  source.name = 'Casa antigua'
  source.position = [4, 0, 6]
  source.rotationY = 1.2
  source.scale = 1.4
  source.params = { size: 2, material: 'wood' }
  const result = runOperation(sceneWithEntity(source), {
    type: 'changeArchetype',
    id: 'house-a',
    archetype: 'pyramid',
  })
  assert.equal(result.entities[0].archetype, 'pyramid')
  assert.equal(result.entities[0].name, 'Casa antigua')
  assert.deepEqual(result.entities[0].position, [4, 0, 6])
  assert.equal(result.entities[0].rotationY, 1.2)
  assert.equal(result.entities[0].scale, 1.4)
  assert.equal(result.entities[0].params.material, 'wood')
})

test('changeArchetype changes human to camel and keeps its transform and name', () => {
  const source = entity('human-a', 'human', [7, 0, 8])
  source.name = 'Caminante'
  source.rotationY = 0.9
  source.scale = 1.3
  const result = runOperation(sceneWithEntity(source), {
    type: 'changeArchetype',
    id: 'human-a',
    archetype: 'camel',
  })
  assert.equal(result.entities[0].archetype, 'camel')
  assert.equal(result.entities[0].name, 'Caminante')
  assert.deepEqual(result.entities[0].position, [7, 0, 8])
  assert.equal(result.entities[0].rotationY, 0.9)
  assert.equal(result.entities[0].scale, 1.3)
})

test('setTransform updates position, rotation, and scale', () => {
  const result = runOperation(sceneWithEntity(), {
    type: 'setTransform',
    id: 'house-a',
    position: [1, 2, 3],
    rotationY: 0.5,
    scale: 2,
  })
  assert.deepEqual(result.entities[0].position, [1, 2, 3])
  assert.equal(result.entities[0].rotationY, 0.5)
  assert.equal(result.entities[0].scale, 2)
})

test('setParams merges parameter data and validates it', () => {
  const result = runOperation(sceneWithEntity(), {
    type: 'setParams',
    id: 'house-a',
    params: { size: 2 },
  })
  assert.equal(result.entities[0].params.size, 2)
})

test('setMeta updates entity name and description', () => {
  const result = runOperation(sceneWithEntity(), {
    type: 'setMeta',
    id: 'house-a',
    name: 'Casa nueva',
    description: 'Junto al camino',
  })
  assert.equal(result.entities[0].name, 'Casa nueva')
  assert.equal(result.entities[0].description, 'Junto al camino')
})

test('duplicateEntity creates a copy at the requested offset', () => {
  const result = runOperation(sceneWithEntity(), {
    type: 'duplicateEntity',
    id: 'house-a',
    newId: 'house-copy',
    offset: [2, 0, 3],
  })
  assert.equal(result.entities.length, 2)
  assert.equal(result.entities[1].id, 'house-copy')
  assert.deepEqual(result.entities[1].position, [22, 0, 23])
})

test('setBehavior attaches an idle behavior and can remove it', () => {
  const scene = sceneWithEntity(entity('human-a', 'human'))
  const added = runOperation(scene, {
    type: 'setBehavior',
    id: 'human-a',
    behavior: { mode: 'idle', route: [] },
  })
  assert.equal(added.entities[0].behavior?.mode, 'idle')
  const removed = runOperation(added, { type: 'setBehavior', id: 'human-a' })
  assert.equal(removed.entities[0].behavior, undefined)
})

test('setRoute assigns waypoint positions to an entity', () => {
  const scene = sceneWithEntity(entity('human-a', 'human'))
  const result = runOperation(scene, {
    type: 'setRoute',
    id: 'human-a',
    waypoints: [[-10, 0, -10], [10, 0, -10]],
    mode: 'pingpong',
    speed: 0.8,
  })
  assert.equal(result.entities[0].behavior?.mode, 'pingpong')
  assert.equal(result.entities[0].behavior?.speed, 0.8)
})

test('createHotspot attaches a hotspot to an entity', () => {
  const result = runOperation(sceneWithEntity(), {
    type: 'createHotspot',
    hotspot: {
      id: 'hotspot-a',
      entityId: 'house-a',
      label: 'Casa',
      text: 'Punto de interes',
    },
  })
  assert.equal(result.hotspots[0].entityId, 'house-a')
})

test('updateHotspot changes its label and text', () => {
  const scene = sceneWithEntity()
  scene.hotspots.push({
    id: 'hotspot-a',
    entityId: 'house-a',
    label: 'Antes',
    text: 'Texto anterior',
  })
  const result = runOperation(scene, {
    type: 'updateHotspot',
    id: 'hotspot-a',
    patch: { label: 'Despues' },
  })
  assert.equal(result.hotspots[0].label, 'Despues')
})

test('deleteHotspot removes the requested hotspot', () => {
  const scene = sceneWithEntity()
  scene.hotspots.push({
    id: 'hotspot-a',
    entityId: 'house-a',
    label: 'Casa',
    text: 'Texto',
  })
  const result = runOperation(scene, { type: 'deleteHotspot', id: 'hotspot-a' })
  assert.equal(result.hotspots.length, 0)
})

test('setEnvironment merges only supplied environment data', () => {
  const result = runOperation(emptyScene(), {
    type: 'setEnvironment',
    patch: { theme: 'Atardecer' },
  })
  assert.equal(result.environment.theme, 'Atardecer')
  assert.equal(result.environment.palette.sky, '#aabbcc')
})

test('setSceneName validates and updates the scene name', () => {
  const batch = { version: 1, ops: [{ type: 'setSceneName', name: 'Valle nuevo' }] }
  assert.equal(validateBatch(batch).ok, true)
  const result = applyOperations(emptyScene(), batch, registry)
  assert.equal(result.ok, true)
  if (result.ok) assert.equal(result.scene.name, 'Valle nuevo')
})

test('setSceneName rejects empty, oversized, URL, path, and control text', () => {
  const invalidNames = [
    '',
    '   ',
    'x'.repeat(121),
    'https://example.com',
    'C:\\world\\scene',
    'mundo\u0001',
  ]
  for (const name of invalidNames) {
    assert.equal(
      validateBatch({ version: 1, ops: [{ type: 'setSceneName', name }] }).ok,
      false,
      `name should be rejected: ${JSON.stringify(name)}`,
    )
  }
})

test('setSceneName is atomic when a later operation fails', () => {
  const scene = emptyScene()
  const before = structuredClone(scene)
  const result = applyOperations(scene, {
    version: 1,
    ops: [
      { type: 'setSceneName', name: 'Cambio temporal' },
      { type: 'deleteEntity', id: 'missing' },
    ],
  }, registry)
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.errors[0].index, 1)
  assert.deepEqual(scene, before)
})

test('setSceneName does not mutate its input scene', () => {
  const scene = emptyScene()
  const before = structuredClone(scene)
  const result = applyOperations(scene, {
    version: 1,
    ops: [{ type: 'setSceneName', name: 'Nombre nuevo' }],
  }, registry)
  assert.equal(result.ok, true)
  assert.deepEqual(scene, before)
})

test('setSceneName can be undone with the scene history', () => {
  const scene = emptyScene()
  const history = createHistory(scene)
  const result = applyOperations(scene, {
    version: 1,
    ops: [{ type: 'setSceneName', name: 'Nombre nuevo' }],
  }, registry)
  assert.equal(result.ok, true)
  if (result.ok) history.commit(result.scene, 'renombrar escena')
  assert.equal(history.undo()?.name, scene.name)
})

test('setSceneName survives an OperationBatch JSON round trip', () => {
  const batch = JSON.parse(JSON.stringify({
    version: 1,
    ops: [{ type: 'setSceneName', name: 'Mundo desde JSON' }],
  })) as unknown
  const validation = validateBatch(batch)
  assert.equal(validation.ok, true)
  const result = applyOperations(emptyScene(), batch, registry)
  assert.equal(result.ok, true)
  if (result.ok) assert.equal(result.scene.name, 'Mundo desde JSON')
})

test('applyPreset returns a validated deterministic scene', () => {
  const batch = { version: 1, ops: [{ type: 'applyPreset', id: 'desert' }] }
  const first = applyOperations(emptyScene(), batch, contractRegistry)
  const second = applyOperations(emptyScene(), batch, contractRegistry)
  assert.deepEqual(first, second)
  assert.equal(first.ok, true)
  if (first.ok) assert.equal(validateScene(first.scene, contractRegistry).ok, true)
})

test('operation batches reject unknown keys and excessive operation counts', () => {
  assert.equal(validateBatch({ version: 1, ops: [], hidden: true }).ok, false)
  const ops = Array.from({ length: 201 }, () => ({
    type: 'deleteEntity',
    id: 'unused',
  }))
  assert.equal(validateBatch({ version: 1, ops }).ok, false)
})

test('operation batches report the failing operation index atomically', () => {
  const scene = emptyScene()
  const result = applyOperations(scene, {
    version: 1,
    ops: [
      { type: 'createEntity', id: 'new', archetype: 'house' },
      { type: 'deleteEntity', id: 'missing' },
    ],
  }, registry)
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.errors[0].index, 1)
  assert.equal(scene.entities.length, 0)
})

test('applyOperations does not mutate its input scene', () => {
  const scene = emptyScene()
  const before = structuredClone(scene)
  runOperation(scene, { type: 'createEntity', archetype: 'house' })
  assert.deepEqual(scene, before)
})

test('generated entity ids are deterministic for an unchanged seed', () => {
  const batch = { version: 1, ops: [{ type: 'createEntity', archetype: 'house' }] }
  const first = applyOperations(emptyScene(), batch, registry)
  const second = applyOperations(emptyScene(), batch, registry)
  assert.deepEqual(first, second)
})

test('same seed and operations produce the same scene result', () => {
  const batch = {
    version: 1,
    ops: [
      { type: 'createEntity', archetype: 'tree' },
      { type: 'createEntity', archetype: 'tree' },
    ],
  }
  const first = applyOperations(emptyScene(), batch, registry)
  const second = applyOperations(emptyScene(), batch, registry)
  assert.deepEqual(first, second)
})

test('history deduplicates identical scenes and supports undo and redo', () => {
  const history = createHistory(emptyScene(), 3)
  history.commit(emptyScene(), 'sin cambios')
  assert.equal(history.canUndo, false)

  const next = emptyScene()
  next.name = 'Nuevo mundo'
  history.commit(next, 'renombrar')
  assert.equal(history.undo()?.name, 'Mundo')
  assert.equal(history.redo()?.name, 'Nuevo mundo')
})

test('history drops redo after a new commit and enforces its limit', () => {
  const history = createHistory(emptyScene(), 2)
  for (const name of ['uno', 'dos', 'tres']) {
    const next = emptyScene()
    next.name = name
    history.commit(next, name)
  }
  history.undo()
  history.undo()
  assert.equal(history.undo(), undefined)

  const replacement = emptyScene()
  replacement.name = 'nuevo'
  history.commit(replacement, 'nuevo')
  assert.equal(history.canRedo, false)
})

test('history reset replaces the current scene and clears both stacks', () => {
  const history = createHistory(emptyScene())
  const next = emptyScene()
  next.name = 'Editado'
  history.commit(next, 'editar')
  history.reset(emptyScene())
  assert.equal(history.current.name, 'Mundo')
  assert.equal(history.canUndo, false)
  assert.equal(history.canRedo, false)
})

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  }
}

test('persistence saves and reloads a scene with stable JSON export', () => {
  const storage = memoryStorage()
  const persistence = createPersistence(registry, storage)
  const saved = persistence.save('slot-a', emptyScene())
  const loaded = persistence.load('slot-a')
  const exported = exportScene(emptyScene(), registry)
  assert.equal(saved.ok, true)
  assert.equal(loaded.ok, true)
  assert.equal(exported.ok, true)
  if (exported.ok) assert.equal(importScene(exported.value, registry).ok, true)
})

test('persistence contains storage adapters that throw', () => {
  const storage = {
    getItem() { throw new Error('get denied') },
    setItem() { throw new Error('set denied') },
    removeItem() { throw new Error('remove denied') },
  }
  const persistence = createPersistence(registry, storage)
  assert.equal(persistence.save('slot', emptyScene()).ok, false)
  assert.equal(persistence.load('slot').ok, false)
  assert.equal(persistence.remove('slot').ok, false)
})

test('persistence discards corrupt slot contents and reports the failure', () => {
  const storage = memoryStorage()
  storage.values.set('crowdflow.worldbuilder.bad', '{broken')
  const result = createPersistence(registry, storage).load('bad')
  assert.equal(result.ok, false)
  assert.equal(storage.values.has('crowdflow.worldbuilder.bad'), false)
})

test('persistence checks oversized slot data before parsing', () => {
  const storage = memoryStorage()
  storage.values.set('crowdflow.worldbuilder.big', '{'.repeat(MAX_SLOT_BYTES + 1))
  const result = createPersistence(registry, storage).load('big')
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.error, /grande/)
})

test('persistence validates slot names and restores the default preset', () => {
  const storage = memoryStorage()
  const persistence = createPersistence(registry, storage)
  assert.equal(persistence.save('../private', emptyScene()).ok, false)
  assert.equal(restoreDefault(contractRegistry).ok, true)
})
