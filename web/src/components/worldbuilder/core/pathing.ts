import type {
  Footprint,
  SceneEntity,
  SceneRoute,
  Vec3,
  Waypoint,
} from './types.ts'

export type RectObstacle = {
  kind: 'rect'
  id: string
  x: number
  z: number
  hw: number
  hd: number
}
export type CircleObstacle = {
  kind: 'circle'
  id: string
  x: number
  z: number
  r: number
}
export type Obstacle = RectObstacle | CircleObstacle

const EPS = 1e-9

export function buildObstacles(
  entities: readonly SceneEntity[],
  getFootprint: (entity: SceneEntity) => Footprint,
): Obstacle[] {
  const obstacles: Obstacle[] = []

  for (const entity of entities) {
    const footprint = getFootprint(entity)
    const [x, , z] = entity.position

    if (footprint.kind === 'rect') {
      obstacles.push({
        kind: 'rect',
        id: entity.id,
        x,
        z,
        hw: footprint.w / 2,
        hd: footprint.d / 2,
      })
    } else if (footprint.kind === 'circle') {
      obstacles.push({ kind: 'circle', id: entity.id, x, z, r: footprint.r })
    }
  }

  return obstacles
}

export function pointInObstacle(
  point: { x: number; z: number },
  obstacle: Obstacle,
): boolean {
  if (obstacle.kind === 'rect') {
    const insideX = Math.abs(point.x - obstacle.x) < obstacle.hw - EPS
    const insideZ = Math.abs(point.z - obstacle.z) < obstacle.hd - EPS
    return insideX && insideZ
  }

  return Math.hypot(point.x - obstacle.x, point.z - obstacle.z)
    < obstacle.r - EPS
}

export function segmentHitsObstacle(
  start: { x: number; z: number },
  end: { x: number; z: number },
  obstacle: Obstacle,
): boolean {
  const dx = end.x - start.x
  const dz = end.z - start.z

  if (obstacle.kind === 'circle') {
    return segmentHitsCircle(start, dx, dz, obstacle)
  }

  return segmentHitsRectangle(start, dx, dz, obstacle)
}

function segmentHitsCircle(
  start: { x: number; z: number },
  dx: number,
  dz: number,
  obstacle: CircleObstacle,
): boolean {
  const lengthSquared = dx * dx + dz * dz
  const projection = lengthSquared < EPS
    ? 0
    : ((obstacle.x - start.x) * dx + (obstacle.z - start.z) * dz)
      / lengthSquared
  const t = Math.min(1, Math.max(0, projection))
  const closestX = start.x + dx * t
  const closestZ = start.z + dz * t

  return Math.hypot(closestX - obstacle.x, closestZ - obstacle.z)
    < obstacle.r - EPS
}

function segmentHitsRectangle(
  start: { x: number; z: number },
  dx: number,
  dz: number,
  obstacle: RectObstacle,
): boolean {
  let lower = 0
  let upper = 1
  const axes = [
    [start.x, dx, obstacle.x, obstacle.hw],
    [start.z, dz, obstacle.z, obstacle.hd],
  ]

  for (const [position, delta, center, halfSize] of axes) {
    if (Math.abs(delta) < 1e-12) {
      if (Math.abs(position - center) >= halfSize - EPS) return false
      continue
    }

    const first = (center - halfSize - position) / delta
    const second = (center + halfSize - position) / delta
    lower = Math.max(lower, Math.min(first, second))
    upper = Math.min(upper, Math.max(first, second))
  }

  return upper - lower > EPS
}

export function validateRoute(
  points: readonly Vec3[],
  mode: 'loop' | 'pingpong',
  obstacles: readonly Obstacle[],
  half = 48,
): string[] {
  const errors: string[] = []

  points.forEach((point, index) => {
    const [x, , z] = point
    if (Math.abs(x) > half || Math.abs(z) > half) {
      errors.push(`punto ${index + 1} fuera del area`)
    }

    const hit = obstacles.find((obstacle) => pointInObstacle({ x, z }, obstacle))
    if (hit) errors.push(`punto ${index + 1} dentro de "${hit.id}"`)
  })

  const segmentCount = mode === 'loop' && points.length > 2
    ? points.length
    : points.length - 1

  for (let index = 0; index < segmentCount; index++) {
    const start = pointXZ(points[index])
    const end = pointXZ(points[(index + 1) % points.length])
    const hit = obstacles.find((obstacle) =>
      segmentHitsObstacle(start, end, obstacle),
    )

    if (hit) errors.push(`tramo ${index + 1} atraviesa "${hit.id}"`)
  }

  return errors
}

function pointXZ(point: Vec3): { x: number; z: number } {
  return { x: point[0], z: point[2] }
}

export function resolveRoute(
  route: SceneRoute,
  waypoints: readonly Waypoint[],
): Vec3[] {
  const positions = new Map(waypoints.map((waypoint) => [waypoint.id, waypoint.position]))
  return route.waypointIds
    .map((id) => positions.get(id))
    .filter((position): position is Vec3 => position !== undefined)
}

export function entityRoute(
  entity: SceneEntity,
  waypoints: readonly Waypoint[],
  _routes: readonly SceneRoute[],
): Vec3[] {
  const positions = new Map(waypoints.map((waypoint) => [waypoint.id, waypoint.position]))
  return (entity.behavior?.route ?? [])
    .map((point) => typeof point === 'string' ? positions.get(point) : point)
    .filter((point): point is Vec3 => point !== undefined)
}
