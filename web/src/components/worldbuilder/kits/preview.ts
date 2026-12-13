import type {
  ArchetypeModule,
  JointPose,
  MeshPlan,
  Part,
  Pose,
  Quality,
  Vec3,
} from './contract.ts'

type View = 'front' | 'side' | 'top'
type Point2 = { x: number; y: number; depth: number }
type Bounds2 = {
  minX: number
  minY: number
  maxX: number
  maxY: number
  polygon: readonly { x: number; y: number }[]
  cap?: Point2
}

export type SvgOptions = {
  view?: View
  pose?: Pose
  width?: number
  height?: number
}

export type SheetOptions = {
  quality: Quality
  seeds: readonly number[]
  views?: readonly View[]
}

const rotateX = (point: Vec3, angle: number): Vec3 => [
  point[0],
  point[1] * Math.cos(angle) - point[2] * Math.sin(angle),
  point[1] * Math.sin(angle) + point[2] * Math.cos(angle),
]

const rotateY = (point: Vec3, angle: number): Vec3 => [
  point[0] * Math.cos(angle) + point[2] * Math.sin(angle),
  point[1],
  -point[0] * Math.sin(angle) + point[2] * Math.cos(angle),
]

const rotateZ = (point: Vec3, angle: number): Vec3 => [
  point[0] * Math.cos(angle) - point[1] * Math.sin(angle),
  point[0] * Math.sin(angle) + point[1] * Math.cos(angle),
  point[2],
]

function rotate(point: Vec3, rotation: Vec3): Vec3 {
  return rotateZ(rotateY(rotateX(point, rotation[0]), rotation[1]), rotation[2])
}

function add(first: Vec3, second: Vec3): Vec3 {
  return [first[0] + second[0], first[1] + second[1], first[2] + second[2]]
}

function subtract(first: Vec3, second: Vec3): Vec3 {
  return [first[0] - second[0], first[1] - second[1], first[2] - second[2]]
}

function jointTransform(
  point: Vec3,
  jointId: string | undefined,
  plan: MeshPlan,
  pose: Pose,
  visiting = new Set<string>(),
): Vec3 {
  if (!jointId) return point
  const joint = plan.joints[jointId]
  if (!joint || visiting.has(jointId)) return point

  const path = new Set(visiting).add(jointId)
  const parentPoint = jointTransform(point, joint.parent, plan, pose, path)
  const pivot = jointTransform(joint.pivot, joint.parent, plan, pose, path)
  const delta: JointPose = pose[jointId] ?? {}
  const relative = subtract(parentPoint, pivot)
  const turned = rotate(relative, delta.rotation ?? [0, 0, 0])
  return add(add(pivot, turned), delta.position ?? [0, 0, 0])
}

function project(point: Vec3, view: View): Point2 {
  if (view === 'side') return { x: point[2], y: -point[1], depth: point[0] }
  if (view === 'top') return { x: point[0], y: -point[2], depth: point[1] }
  return { x: point[0], y: -point[1], depth: point[2] }
}

function cross(first: Point2, second: Point2, third: Point2): number {
  return (second.x - first.x) * (third.y - first.y)
    - (second.y - first.y) * (third.x - first.x)
}

function convexHull(points: readonly Point2[]): Point2[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  const lower: Point2[] = []
  for (const point of sorted) {
    while (lower.length > 1 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) {
      lower.pop()
    }
    lower.push(point)
  }
  const upper: Point2[] = []
  for (const point of sorted.reverse()) {
    while (upper.length > 1 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) {
      upper.pop()
    }
    upper.push(point)
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

function projectedBounds(part: Part, plan: MeshPlan, pose: Pose, view: View): Bounds2 & { depth: number } {
  const localVertices: Vec3[] = []
  if (part.shape === 'cone' || part.shape === 'pyramid') {
    for (let corner = 0; corner < 8; corner++) {
      const x = corner & 1 ? 0.5 : -0.5
      const z = corner & 2 ? 0.5 : -0.5
      localVertices.push([x, -0.5, z])
    }
    localVertices.push([0, 0.5, 0])
  } else {
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      localVertices.push([sx / 2, sy / 2, sz / 2])
    }
  }
  const points = localVertices.map((vertex) => {
    const local = rotate([
      vertex[0] * part.size[0],
      vertex[1] * part.size[1],
      vertex[2] * part.size[2],
    ], part.rotation)
    const world = add(part.position, local)
    return project(jointTransform(world, part.joint, plan, pose), view)
  })
  const polygon = convexHull(points)
  const minX = Math.min(...polygon.map((point) => point.x))
  const maxX = Math.max(...polygon.map((point) => point.x))
  const minY = Math.min(...polygon.map((point) => point.y))
  const maxY = Math.max(...polygon.map((point) => point.y))
  const center = project(jointTransform(part.position, part.joint, plan, pose), view)
  const topWorld = add(part.position, rotate([0, part.size[1] / 2, 0], part.rotation))
  const cap = part.shape === 'cylinder'
    ? project(jointTransform(topWorld, part.joint, plan, pose), view)
    : undefined
  return {
    minX,
    maxX,
    minY,
    maxY,
    depth: center.depth,
    polygon,
    cap,
  }
}

function shapeSvg(part: Part, bounds: Bounds2): string {
  const x = bounds.minX
  const y = bounds.minY
  const width = Math.max(0.01, bounds.maxX - bounds.minX)
  const height = Math.max(0.01, bounds.maxY - bounds.minY)
  const color = /^#[0-9a-fA-F]{6}$/.test(part.color) ? part.color : '#777777'
  const id = escapeXml(part.id)
  const common = `fill="${color}" data-part="${id}"`
  const points = bounds.polygon.map((point) => `${point.x},${point.y}`).join(' ')

  if (part.shape === 'sphere') {
    return `<ellipse ${common} cx="${x + width / 2}" cy="${y + height / 2}" rx="${width / 2}" ry="${height / 2}"/>`
  }
  if (part.shape === 'torus') {
    return `<ellipse fill="none" stroke="${color}" stroke-width="${Math.max(0.03, height * 0.18)}" `
      + `cx="${x + width / 2}" cy="${y + height / 2}" rx="${width / 2}" ry="${height / 2}"/>`
  }
  if (part.shape === 'box') return `<polygon ${common} points="${points}"/>`
  if (part.shape === 'cylinder') {
    const cap = bounds.cap ?? { x: x + width / 2, y }
    const rx = Math.max(0.02, Math.min(width, height) * 0.16)
    const ry = Math.max(0.02, Math.min(width, height) * 0.07)
    return `<polygon ${common} points="${points}"/><ellipse ${common} `
      + `cx="${cap.x}" cy="${cap.y}" rx="${rx}" ry="${ry}"/>`
  }
  if (part.shape === 'cone' || part.shape === 'pyramid') {
    return `<polygon ${common} points="${points}"/>`
  }
  if (part.shape === 'wedge' || part.shape === 'prism') {
    const points = `${x},${y + height} ${x + width * 0.18},${y + height * 0.22} `
      + `${x + width * 0.78},${y} ${x + width},${y + height}`
    return `<polygon ${common} points="${points}"/>`
  }
  return `<rect ${common} x="${x}" y="${y}" width="${width}" height="${height}"/>`
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  })[char] ?? char)
}

function drawParts(
  plan: MeshPlan,
  view: View,
  pose: Pose,
  area: { x: number; y: number; width: number; height: number; padding: number },
): string {
  const projected = plan.parts.map((part) => ({
    part,
    bounds: projectedBounds(part, plan, pose, view),
  })).sort((a, b) => a.bounds.depth - b.bounds.depth || a.part.id.localeCompare(b.part.id))
  if (projected.length === 0) return ''

  const minX = Math.min(...projected.map((item) => item.bounds.minX))
  const maxX = Math.max(...projected.map((item) => item.bounds.maxX))
  const minY = Math.min(...projected.map((item) => item.bounds.minY))
  const maxY = Math.max(...projected.map((item) => item.bounds.maxY))
  const sourceWidth = Math.max(0.1, maxX - minX)
  const sourceHeight = Math.max(0.1, maxY - minY)
  const scale = Math.min(
    (area.width - area.padding * 2) / sourceWidth,
    (area.height - area.padding * 2) / sourceHeight,
  )
  const offsetX = area.x + (area.width - sourceWidth * scale) / 2 - minX * scale
  const offsetY = area.y + (area.height - sourceHeight * scale) / 2 - minY * scale

  return projected.map(({ part, bounds }) => {
    const scaled = {
      minX: bounds.minX * scale + offsetX,
      maxX: bounds.maxX * scale + offsetX,
      minY: bounds.minY * scale + offsetY,
      maxY: bounds.maxY * scale + offsetY,
      polygon: bounds.polygon.map((point) => ({
        x: point.x * scale + offsetX,
        y: point.y * scale + offsetY,
      })),
      cap: bounds.cap
        ? { ...bounds.cap, x: bounds.cap.x * scale + offsetX, y: bounds.cap.y * scale + offsetY }
        : undefined,
    }
    return shapeSvg(part, scaled)
  }).join('')
}

export function planToSvg(plan: MeshPlan, options: SvgOptions = {}): string {
  const width = options.width ?? 320
  const height = options.height ?? 320
  const view = options.view ?? 'front'
  const pose = options.pose ?? {}
  const body = drawParts(plan, view, pose, {
    x: 0,
    y: 0,
    width,
    height,
    padding: 14,
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" `
    + `role="img" aria-label="Vista previa procedural">${body}</svg>`
}

function defaultParams(module: ArchetypeModule): Record<string, number | string | boolean> {
  return Object.fromEntries(module.params.map((spec) => [spec.key, spec.default]))
}

type PreviewItem = {
  module: ArchetypeModule
  seed: number
  state?: 'idle' | 'walk' | 'wave'
  view: View
}

function previewItems(
  modules: readonly ArchetypeModule[],
  seeds: readonly number[],
  views: readonly View[],
): PreviewItem[] {
  const items: PreviewItem[] = []
  const allViews = ['human', 'camel', 'deer', 'bird', 'house', 'pyramid']
  for (const module of modules) {
    const variable = ['human', 'camel', 'deer', 'bird', 'tree', 'palm', 'cactus', 'bush']
      .includes(module.id)
    const moduleViews = allViews.includes(module.id) ? views : ['front' as const]
    for (const seed of variable ? seeds : seeds.slice(0, 1)) {
      for (const view of moduleViews) items.push({ module, seed, view })
    }
  }
  for (const state of ['walk', 'wave'] as const) {
    for (const id of ['human', 'camel']) {
      const module = modules.find((candidate) => candidate.id === id)
      if (module) items.push({ module, seed: seeds[0] ?? 0, state, view: 'side' })
    }
  }
  return items
}

export function contactSheetSvg(
  modules: readonly ArchetypeModule[],
  options: SheetOptions,
): string {
  const seeds = options.seeds.length > 0 ? options.seeds : [0]
  const views = options.views ?? ['front', 'side', 'top']
  const items = previewItems(modules, seeds, views)
  const columns = 4
  const cellWidth = 320
  const cellHeight = 320
  const rows = Math.ceil(items.length / columns)
  const width = columns * cellWidth
  const height = rows * cellHeight
  const cells = items.map((item, index) => {
    const x = (index % columns) * cellWidth
    const y = Math.floor(index / columns) * cellHeight
    const params = defaultParams(item.module)
    const mesh = item.module.build(params, { seed: item.seed, quality: options.quality })
    const pose = item.state && item.module.pose
      ? item.module.pose(params, item.state, 0.7, item.seed)
      : {}
    const title = `${item.module.label} · ${item.view} · ${item.state ?? `semilla ${item.seed}`}`
    const render = drawParts(mesh, item.view, pose, {
      x: x + 8,
      y: y + 34,
      width: cellWidth - 16,
      height: cellHeight - 42,
      padding: 18,
    })
    return `<g data-archetype="${escapeXml(item.module.id)}" data-view="${item.view}" `
      + `data-state="${item.state ?? 'rest'}" data-seed="${item.seed}" `
      + `data-cell-width="${cellWidth}" data-cell-height="${cellHeight}">`
      + `<rect x="${x + 2}" y="${y + 2}" width="${cellWidth - 4}" height="${cellHeight - 4}" `
      + `rx="12" fill="#fff8eb" stroke="#d7c6a7"/>`
      + `<text x="${x + cellWidth / 2}" y="${y + 24}" text-anchor="middle" `
      + `font-family="sans-serif" font-size="15" fill="#42362e">${escapeXml(title)}</text>`
      + render + '</g>'
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" `
    + `role="img" aria-label="Catálogo de kits procedurales">${cells}</svg>`
}
