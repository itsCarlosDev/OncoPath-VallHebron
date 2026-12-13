import assert from 'node:assert/strict'
import test from 'node:test'
import {
  allArchetypes,
  contactSheetSvg,
  makeQuadruped,
  planToSvg,
} from '../../web/src/components/worldbuilder/kits/index.ts'
import type {
  ArchetypeModule,
  Quality,
} from '../../web/src/components/worldbuilder/kits/contract.ts'

const fixedIds = [
  'house', 'tower', 'pyramid', 'shop', 'human', 'camel', 'deer', 'bird',
  'bench', 'lamp', 'planter', 'fence', 'sign', 'stall', 'fountain',
  'obelisk', 'rock', 'pool', 'tree', 'palm', 'cactus', 'bush',
]
const qualities: Quality[] = ['low', 'medium', 'high']
const defaults = (module: ArchetypeModule) => Object.fromEntries(
  module.params.map((param) => [param.key, param.default]),
)
const stable = (value: unknown) => JSON.stringify(value)

function assertPlan(module: ArchetypeModule, quality: Quality, seed: number) {
  const mesh = module.build(defaults(module), { seed, quality })
  const ids = new Set<string>()

  for (const item of mesh.parts) {
    assert.ok(!ids.has(item.id), `${module.id}: id duplicado ${item.id}`)
    ids.add(item.id)
    assert.match(item.color, /^#[0-9a-fA-F]{6}$/)
    assert.ok(item.size.every((value) => Number.isFinite(value) && value > 0))
    assert.ok([...item.position, ...item.rotation].every(Number.isFinite))
    if (item.joint) assert.ok(mesh.joints[item.joint], `${module.id}: joint ${item.joint}`)
    const actualBounds = posedBounds(module, mesh, item, {})
    for (let axis = 0; axis < 3; axis++) {
      assert.ok(actualBounds.min[axis] >= mesh.bounds.min[axis] - 1e-7)
      assert.ok(actualBounds.max[axis] <= mesh.bounds.max[axis] + 1e-7)
    }
  }

  for (const [id, joint] of Object.entries(mesh.joints)) {
    assert.ok(joint.pivot.every(Number.isFinite), `${module.id}: pivot ${id}`)
    const chain = new Set([id])
    let parent = joint.parent
    while (parent) {
      assert.ok(mesh.joints[parent], `${module.id}: parent ${parent}`)
      assert.ok(!chain.has(parent), `${module.id}: ciclo ${parent}`)
      chain.add(parent)
      parent = mesh.joints[parent].parent
    }
  }
  assert.ok([...mesh.bounds.min, ...mesh.bounds.max].every(Number.isFinite))
  return mesh
}

function parameterVariants(module: ArchetypeModule): readonly Record<string, number | string | boolean>[] {
  const base = defaults(module)
  const variants: Record<string, number | string | boolean>[] = [base]
  for (const spec of module.params) {
    if (spec.type === 'enum') {
      for (const option of spec.options) variants.push({ ...base, [spec.key]: option.value })
    } else if (spec.type === 'boolean') {
      variants.push({ ...base, [spec.key]: !spec.default })
    } else if (spec.type === 'number') {
      variants.push({ ...base, [spec.key]: spec.min })
      variants.push({ ...base, [spec.key]: spec.max })
    }
  }
  return variants
}

function assertWellFormedSvg(svg: string): void {
  assert.match(svg, /^<svg\b/)
  assert.ok(svg.endsWith('</svg>'))
  assert.ok(!/NaN|undefined|<script|href=|src=|url\(/i.test(svg))
  const stack: string[] = []
  const tags = svg.matchAll(/<\/?([a-zA-Z][\w:-]*)\b[^>]*>/g)
  for (const match of tags) {
    const token = match[0]
    const tag = match[1]
    if (token.startsWith('</')) assert.equal(stack.pop(), tag, `cierre ${tag}`)
    else if (!token.endsWith('/>')) stack.push(tag)
  }
  assert.deepEqual(stack, [])
}

type Point3 = readonly [number, number, number]

function rotatePoint(point: Point3, rotation: Point3): Point3 {
  const x1 = point[0]
  const y1 = point[1] * Math.cos(rotation[0]) - point[2] * Math.sin(rotation[0])
  const z1 = point[1] * Math.sin(rotation[0]) + point[2] * Math.cos(rotation[0])
  const x2 = x1 * Math.cos(rotation[1]) + z1 * Math.sin(rotation[1])
  const z2 = -x1 * Math.sin(rotation[1]) + z1 * Math.cos(rotation[1])
  return [
    x2 * Math.cos(rotation[2]) - y1 * Math.sin(rotation[2]),
    x2 * Math.sin(rotation[2]) + y1 * Math.cos(rotation[2]),
    z2,
  ]
}

function posedPoint(point: Point3, jointId: string | undefined, module: ArchetypeModule,
  mesh: ReturnType<ArchetypeModule['build']>, pose: NonNullable<ReturnType<NonNullable<ArchetypeModule['pose']>>>,
  seen = new Set<string>()): Point3 {
  if (!jointId || seen.has(jointId)) return point
  const joint = mesh.joints[jointId]
  if (!joint) return point
  const path = new Set(seen).add(jointId)
  const parentPoint = posedPoint(point, joint.parent, module, mesh, pose, path)
  const pivot = posedPoint(joint.pivot, joint.parent, module, mesh, pose, path)
  const delta = pose[jointId] ?? {}
  const relative = parentPoint.map((value, axis) => value - pivot[axis]) as unknown as Point3
  const turned = rotatePoint(relative, delta.rotation ?? [0, 0, 0])
  const offset = delta.position ?? [0, 0, 0]
  return turned.map((value, axis) => pivot[axis] + value + offset[axis]) as unknown as Point3
}

function posedBounds(module: ArchetypeModule, mesh: ReturnType<ArchetypeModule['build']>,
  item: ReturnType<ArchetypeModule['build']>['parts'][number],
  pose: NonNullable<ReturnType<NonNullable<ArchetypeModule['pose']>>>): { min: Point3; max: Point3 } {
  const corners: Point3[] = []
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const local = rotatePoint([
      sx * item.size[0] / 2,
      sy * item.size[1] / 2,
      sz * item.size[2] / 2,
    ], item.rotation)
    corners.push(posedPoint(item.position.map((value, axis) => value + local[axis]) as unknown as Point3,
      item.joint, module, mesh, pose))
  }
  return {
    min: [0, 1, 2].map((axis) => Math.min(...corners.map((point) => point[axis]))) as unknown as Point3,
    max: [0, 1, 2].map((axis) => Math.max(...corners.map((point) => point[axis]))) as unknown as Point3,
  }
}

// No hay excepciones: chorros, luces, frutos y detalles permanecen unidos dentro de su AABB.
const detachedDecorations: Readonly<Record<string, readonly string[]>> = {}

function assertConnected(module: ArchetypeModule, mesh: ReturnType<ArchetypeModule['build']>,
  pose: NonNullable<ReturnType<NonNullable<ArchetypeModule['pose']>>>): void {
  const ignored = new Set(detachedDecorations[module.id] ?? [])
  const boxes = mesh.parts.filter((item) => !ignored.has(item.id))
    .map((item) => ({ item, ...posedBounds(module, mesh, item, pose) }))
  const tolerance = 0.05 * Math.max(...mesh.bounds.max.map((value, axis) => value - mesh.bounds.min[axis]))
  const visited = new Set<number>([0])
  const queue = [0]
  while (queue.length > 0) {
    const current = queue.pop()!
    for (let next = 0; next < boxes.length; next++) {
      if (visited.has(next)) continue
      const gaps = [0, 1, 2].map((axis) => Math.max(
        0,
        boxes[current].min[axis] - boxes[next].max[axis],
        boxes[next].min[axis] - boxes[current].max[axis],
      ))
      if (Math.hypot(...gaps) <= tolerance) {
        visited.add(next)
        queue.push(next)
      }
    }
  }
  assert.equal(visited.size, boxes.length,
    `${module.id}: piezas aisladas ${boxes.filter((_, index) => !visited.has(index))
      .map(({ item }) => item.id).join(', ')}`)
}

test('el catálogo cubre exactamente los 22 ids del contrato', () => {
  assert.deepEqual(allArchetypes.map((item) => item.id).sort(), [...fixedIds].sort())
  assert.equal(new Set(allArchetypes.map((item) => item.id)).size, fixedIds.length)
})

test('los defaults tienen rangos, etiquetas y opciones completas', () => {
  for (const module of allArchetypes) {
    const keys = new Set<string>()
    for (const spec of module.params) {
      assert.ok(spec.label.length > 0)
      assert.ok(!keys.has(spec.key))
      keys.add(spec.key)
      if (spec.type === 'number') assert.ok(spec.default >= spec.min && spec.default <= spec.max)
      if (spec.type === 'color') assert.match(spec.default, /^#[0-9a-fA-F]{6}$/)
      if (spec.type === 'enum') assert.ok(spec.options.some((option) => option.value === spec.default))
    }
  }
})

test('todos los ids cumplen el registro en cada calidad, seed y variante de parámetros', () => {
  const seeds = [0, 1, 17, 42, -1, 987654]
  const idPattern = /^[a-zA-Z0-9_-]{1,64}$/
  for (const module of allArchetypes) {
    for (const params of parameterVariants(module)) {
      for (const quality of qualities) {
        for (const seed of seeds) {
          const mesh = module.build(params, { seed, quality })
          const ids = new Set<string>()
          for (const item of mesh.parts) {
            assert.match(item.id, idPattern, `${module.id}: id ${item.id}`)
            assert.ok(!ids.has(item.id), `${module.id}: id duplicado ${item.id}`)
            ids.add(item.id)
            if (item.joint) assert.ok(mesh.joints[item.joint], `${module.id}: joint ${item.joint}`)
          }
        }
      }
    }
  }
})

test('construir el mismo seed produce exactamente el mismo plan', () => {
  for (const module of allArchetypes) {
    const first = module.build(defaults(module), { seed: 812, quality: 'high' })
    const second = module.build(defaults(module), { seed: 812, quality: 'high' })
    assert.equal(stable(first), stable(second), module.id)
  }
})

test('las jerarquías de joints no tienen referencias ausentes ni ciclos', () => {
  for (const module of allArchetypes) assertPlan(module, 'high', 17)
})

test('la huella de colisión escala de forma lineal', () => {
  for (const module of allArchetypes) {
    const one = module.footprint(defaults(module), 1)
    const two = module.footprint(defaults(module), 2)
    assert.equal(one.kind, two.kind)
    if (one.kind === 'circle' && two.kind === 'circle') assert.ok(Math.abs(two.r - one.r * 2) < 1e-8)
    if (one.kind === 'rect' && two.kind === 'rect') {
      assert.ok(Math.abs(two.w - one.w * 2) < 1e-8)
      assert.ok(Math.abs(two.d - one.d * 2) < 1e-8)
    }
  }
})

for (const module of allArchetypes) {
  test(`${module.id}: bounds, geometría y colores válidos en las tres calidades`, () => {
    for (const quality of qualities) assertPlan(module, quality, 28)
  })

  test(`${module.id}: LOD creciente y dentro de presupuesto`, () => {
    const counts = qualities.map((quality) =>
      assertPlan(module, quality, 91).parts.length,
    )
    assert.ok(counts[0] < counts[1] && counts[1] < counts[2], `${module.id}: ${counts}`)
    const budget = module.id === 'human' ? 90
      : ['camel', 'deer', 'bird'].includes(module.id) ? 80
        : ['house', 'tower', 'pyramid', 'shop'].includes(module.id) ? 130 : 60
    assert.ok(counts[2] <= budget, `${module.id}: ${counts[2]} > ${budget}`)
    const mediumRatio = counts[1] / counts[2]
    assert.ok(mediumRatio >= 0.45 && mediumRatio <= 0.75, `${module.id}: ratio ${mediumRatio}`)
  })

  test(`${module.id}: huella finita, positiva y válida`, () => {
    const footprint = module.footprint(defaults(module), 1.5)
    if (footprint.kind === 'rect') assert.ok(footprint.w > 0 && footprint.d > 0)
    if (footprint.kind === 'circle') assert.ok(footprint.r > 0)
    if (footprint.kind === 'none') assert.equal(module.family, 'prop')
  })
}

test('las variantes de peinado ofrecen seis siluetas y accesorios configurables', () => {
  const human = allArchetypes.find((item) => item.id === 'human')!
  const hair = human.params.find((item) => item.key === 'hair')
  const accessory = human.params.find((item) => item.key === 'accessory')
  assert.equal(hair?.type, 'enum')
  assert.ok(hair?.type === 'enum' && hair.options.length >= 6)
  assert.equal(accessory?.type, 'enum')
})

test('ocho semillas producen ocho planes humanos distintos', () => {
  const human = allArchetypes.find((item) => item.id === 'human')!
  const builds = Array.from({ length: 8 }, (_, seed) =>
    stable(human.build(defaults(human), { seed, quality: 'high' })),
  )
  assert.equal(new Set(builds).size, 8)
})

test('semillas distintas varían animales y vegetación', () => {
  const variable = ['camel', 'deer', 'bird', 'tree', 'palm', 'cactus', 'bush']
  for (const id of variable) {
    const module = allArchetypes.find((item) => item.id === id)!
    const a = stable(module.build(defaults(module), { seed: 6, quality: 'high' }))
    const b = stable(module.build(defaults(module), { seed: 7, quality: 'high' }))
    assert.notEqual(a, b, id)
  }
})

test('humano y camello tienen esqueletos propios con patas diferentes', () => {
  const human = allArchetypes.find((item) => item.id === 'human')!
  const camel = allArchetypes.find((item) => item.id === 'camel')!
  const humanJoints = human.build({}, { seed: 1, quality: 'low' }).joints
  const camelJoints = camel.build({}, { seed: 1, quality: 'low' }).joints
  assert.ok('legL' in humanJoints && !('frontL' in humanJoints))
  assert.ok('frontL' in camelJoints && 'backR' in camelJoints && !('legL' in camelJoints))
})

test('humano y camello alternan los apoyos al caminar', () => {
  const human = allArchetypes.find((item) => item.id === 'human')!
  const camel = allArchetypes.find((item) => item.id === 'camel')!
  const humanPose = human.pose!(defaults(human), 'walk', 0.21, 0)
  const camelPose = camel.pose!(defaults(camel), 'walk', 0.21, 0)
  assert.ok(humanPose.legL.rotation![0] * humanPose.legR.rotation![0] < 0)
  assert.ok(camelPose.frontL.rotation![0] * camelPose.frontR.rotation![0] < 0)
  assert.ok(human.walkSpeed!(defaults(human)) > 0)
  assert.ok(camel.walkSpeed!(defaults(camel)) > 0)
})

test('los ciclos idle y walk son periódicos y acotados', () => {
  for (const module of allArchetypes.filter((item) => item.pose)) {
    for (const state of ['idle', 'walk'] as const) {
      const frequency = state === 'walk'
        ? module.id === 'human' ? 2.6 : module.id === 'bird' ? 4 : 1.85
        : module.id === 'human' ? 0.3 : module.id === 'bird' ? 0.5 : 0.5
      const period = Math.PI * 2 / frequency
      const first = module.pose!(defaults(module), state, 0.4, 17)
      const next = module.pose!(defaults(module), state, 0.4 + period, 17)
      for (const key of Object.keys(first)) {
        for (const channel of ['rotation', 'position'] as const) {
          const a = first[key][channel] ?? []
          const b = next[key][channel] ?? []
          assert.equal(a.length, b.length)
          a.forEach((value, index) => assert.ok(Math.abs(value - b[index]) < 1e-6))
          assert.ok(a.every((value) => Number.isFinite(value) && Math.abs(value) < 4))
        }
      }
    }
  }
})

test('la pirámide tiene su geometría y no reutiliza puertas ni ventanas de casa', () => {
  const pyramid = allArchetypes.find((item) => item.id === 'pyramid')!
  for (const variant of ['smooth', 'stepped']) {
    const params = { ...defaults(pyramid), variant }
    const parts = pyramid.build(params, { seed: 0, quality: 'high' }).parts
    assert.ok(parts.some((item) => item.shape === 'pyramid'))
    assert.ok(parts.every((item) => !/window|door|pyramidCore/i.test(item.id)))
    const width = Number(params.width)
    const height = Number(params.height)
    const body = parts.filter((item) => variant === 'smooth'
      ? item.id === 'smoothPyramid'
      : item.id.startsWith('stepTier'))
    const widths = [0.25, 0.5, 0.85].map((fraction) => {
      if (variant === 'smooth') return width * (1 - fraction)
      const y = height * fraction
      const tier = body.find((item) => y >= item.position[1] - item.size[1] / 2
        && y <= item.position[1] + item.size[1] / 2)
      assert.ok(tier, `${variant}: no tier at ${fraction}`)
      return tier!.size[0]
    })
    assert.ok(widths[0] > widths[1] && widths[1] > widths[2], `${variant}: ${widths}`)
    assert.ok(widths[2] < width * 0.35, `${variant}: ${widths[2]}`)
    for (const item of parts.filter((part) => part.id !== 'smoothPyramid')) {
      if (item.size[1] > height * 0.4) {
        assert.ok(Math.max(item.size[0], item.size[2]) <= width * 0.8, item.id)
      }
    }
  }
})

test('las partes de cada kit forman un conjunto conectado en reposo y poses', () => {
  for (const module of allArchetypes) {
    const mesh = module.build(defaults(module), { seed: 17, quality: 'high' })
    for (const item of mesh.parts) {
      const bounds = posedBounds(module, mesh, item, {})
      for (let axis = 0; axis < 3; axis++) {
        assert.ok(bounds.min[axis] >= mesh.bounds.min[axis] - 1e-7,
          `${module.id}: ${item.id} min fuera de bounds`)
        assert.ok(bounds.max[axis] <= mesh.bounds.max[axis] + 1e-7,
          `${module.id}: ${item.id} max fuera de bounds`)
      }
    }
    const states = module.pose ? ['idle', 'walk', 'wave'] as const : ['idle'] as const
    for (const state of states) {
      const pose = module.pose?.(defaults(module), state, 0.37, 17) ?? {}
      assertConnected(module, mesh, pose)
    }
    const lowest = Math.min(...mesh.parts.map((item) => item.position[1] - item.size[1] / 2))
    assert.ok(Math.abs(lowest) <= 0.05, `${module.id}: y mínimo ${lowest}`)
  }
})

test('perro de ejemplo añade un cuadrúpedo con una configuración pequeña', () => {
  const dog = makeQuadruped({
    id: 'dog', label: 'Perro', icon: '🐕', coat: '#926b4d', accent: '#d8b995',
    neck: 0.25, body: [0.55, 0.32, 0.55], leg: 0.38,
  })
  assert.equal(dog.family, 'animal')
  assert.ok(dog.build({}, { seed: 4, quality: 'medium' }).parts.length > 0)
})

test('las vistas SVG front, side y top son válidas y deterministas', () => {
  const module = allArchetypes.find((item) => item.id === 'human')!
  const mesh = module.build(defaults(module), { seed: 3, quality: 'high' })
  for (const view of ['front', 'side', 'top'] as const) {
    const svg = planToSvg(mesh, { view })
    assertWellFormedSvg(svg)
    assert.equal(svg, planToSvg(mesh, { view }))
  }
})

test('la pose articulada mueve la vista previa sin WebGL', () => {
  const module = allArchetypes.find((item) => item.id === 'human')!
  const mesh = module.build(defaults(module), { seed: 3, quality: 'high' })
  const resting = planToSvg(mesh)
  const waving = planToSvg(mesh, { pose: module.pose!(defaults(module), 'wave', 0.5, 3) })
  assert.notEqual(resting, waving)
  assertWellFormedSvg(waving)
})

test('la vista previa conserva la orientación de las partes rotadas', () => {
  const deer = allArchetypes.find((item) => item.id === 'deer')!
  const mesh = deer.build(defaults(deer), { seed: 3, quality: 'high' })
  assert.match(planToSvg(mesh, { view: 'front' }), /data-part="antlerBranch-1_0" points=/)
})

test('la hoja presenta vistas grandes y poses laterales de animales y edificios', () => {
  const views = ['front', 'side', 'top'] as const
  const svg = contactSheetSvg(allArchetypes, { quality: 'high', seeds: [3, 19], views })
  assertWellFormedSvg(svg)
  for (const id of fixedIds) assert.ok(svg.includes(`data-archetype="${id}"`), id)
  for (const id of ['human', 'camel', 'deer', 'bird', 'house', 'pyramid']) {
    for (const view of views) assert.ok(svg.includes(`data-archetype="${id}" data-view="${view}"`))
  }
  assert.ok(svg.includes('data-seed="19"'))
  assert.ok(svg.includes('data-view="side" data-state="walk"'))
  assert.ok(svg.includes('data-view="side" data-state="wave"'))
  assert.match(svg, /data-cell-width="320" data-cell-height="320"/)
})

test('vista previa y hoja no incluyen scripts ni cargas externas', () => {
  const module = allArchetypes.find((item) => item.id === 'shop')!
  const plan = module.build(defaults(module), { seed: 10, quality: 'medium' })
  const svg = planToSvg(plan) + contactSheetSvg([module], { quality: 'medium', seeds: [0] })
  assert.doesNotMatch(svg, /<script|href=|src=|url\(/i)
  assert.doesNotMatch(svg, /NaN|undefined/)
})

test('la cuadrícula cambia por semilla y conserva orden determinista', () => {
  const modules = allArchetypes.filter((item) => item.id === 'human' || item.id === 'camel')
  const one = contactSheetSvg(modules, { quality: 'medium', seeds: [1, 2] })
  const two = contactSheetSvg(modules, { quality: 'medium', seeds: [1, 2] })
  assert.equal(one, two)
  assert.notEqual(one, contactSheetSvg(modules, { quality: 'medium', seeds: [5, 6] }))
})
