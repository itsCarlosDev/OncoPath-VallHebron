import {
  buildObstacles,
  entityRoute,
  segmentHitsObstacle,
  type Obstacle,
} from '../core/pathing.ts'
import type {
  AnimState,
  ArchetypeModule,
  SceneEntity,
  SceneV2,
  Vec3,
} from '../core/types.ts'

export type NpcState = {
  entityId: string
  position: Vec3
  rotationY: number
  routeIndex: number
  direction: 1 | -1
  wait: number
  elapsed: number
  distance: number
  phase: number
  state: AnimState
}

export type NpcSimulation = {
  states: Map<string, NpcState>
  seed: number
  obstacles: Obstacle[]
  obstacleById: Map<string, Obstacle>
  routes: Map<string, Vec3[]>
  waypointWaits: Map<string, number>
  prepared: boolean
}

type ArchetypeRegistry = {
  get(id: string): ArchetypeModule | undefined
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

function hash(text: string): number {
  let value = 2166136261
  for (let index = 0; index < text.length; index++) {
    value = Math.imul(value ^ text.charCodeAt(index), 16777619)
  }
  return value >>> 0
}

export function createNpcSimulation(scene: SceneV2): NpcSimulation {
  const states = new Map<string, NpcState>()
  for (const entity of scene.entities) {
    if (!entity.behavior || entity.behavior.mode === 'idle') continue
    states.set(entity.id, {
      entityId: entity.id,
      position: entity.position,
      rotationY: entity.rotationY,
      routeIndex: 0,
      direction: 1,
      wait: 0,
      elapsed: 0,
      distance: 0,
      phase: hash(`${scene.seed}/${entity.id}`) % 628 / 100,
      state: entity.behavior.startState ?? 'idle',
    })
  }
  return {
    seed: scene.seed >>> 0,
    states,
    obstacles: [],
    obstacleById: new Map(),
    routes: new Map(),
    waypointWaits: new Map(),
    prepared: false,
  }
}

function prepareSimulation(
  simulation: NpcSimulation,
  scene: SceneV2,
  registry: ArchetypeRegistry,
): void {
  if (simulation.prepared) return
  simulation.obstacles = buildObstacles(
    scene.entities,
    (entity) => registry.get(entity.archetype)
      ?.footprint(entity.params, entity.scale) ?? { kind: 'none' },
  )
  for (const obstacle of simulation.obstacles) {
    simulation.obstacleById.set(obstacle.id, obstacle)
  }
  for (const entity of scene.entities) {
    simulation.routes.set(
      entity.id,
      entityRoute(entity, scene.waypoints, scene.routes),
    )
  }
  for (const waypoint of scene.waypoints) {
    simulation.waypointWaits.set(waypoint.id, waypoint.wait ?? 0)
  }
  simulation.prepared = true
}

export function stepNpcSimulation(
  simulation: NpcSimulation,
  scene: SceneV2,
  registry: ArchetypeRegistry,
  dt: number,
): NpcSimulation {
  const delta = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1)
  prepareSimulation(simulation, scene, registry)

  for (const entity of scene.entities) {
    const state = simulation.states.get(entity.id)
    if (!state) continue
    updateNpc(state, entity, registry, simulation, delta)
  }
  return simulation
}

function updateNpc(
  state: NpcState,
  entity: SceneEntity,
  registry: ArchetypeRegistry,
  simulation: NpcSimulation,
  delta: number,
): void {
  const module = registry.get(entity.archetype)
  const route = simulation.routes.get(entity.id) ?? []
  const behavior = entity.behavior
  if (!module || !behavior || route.length === 0) {
    state.state = 'idle'
    return
  }

  state.elapsed += delta
  if (advanceWait(state, simulation.seed, delta)) return
  const targetIndex = chooseTarget(state, entity, route, simulation)
  if (targetIndex === null) return
  const target = route[targetIndex]
  const dx = target[0] - state.position[0]
  const dz = target[2] - state.position[2]
  const distance = Math.hypot(dx, dz)
  const speed = Math.max(0, behavior.speed ?? module.walkSpeed?.(entity.params) ?? 1)
  const travel = Math.min(distance, speed * delta)
  if (distance <= 1e-6 || travel <= 0) {
    state.state = idleState(simulation.seed, entity.id, state.elapsed)
    return
  }
  tryMove(state, entity, module, simulation, dx, dz, distance, travel, delta)
}

function advanceWait(state: NpcState, seed: number, delta: number): boolean {
  if (state.wait <= 0) return false
  state.wait = Math.max(0, state.wait - delta)
  state.state = idleState(seed, state.entityId, state.elapsed)
  return true
}

function chooseTarget(
  state: NpcState,
  entity: SceneEntity,
  route: readonly Vec3[],
  simulation: NpcSimulation,
): number | null {
  if (distanceXZ(state.position, route[state.routeIndex]) >= 0.08) {
    return state.routeIndex
  }
  const behavior = entity.behavior
  if (!behavior) return null
  const waypointId = typeof behavior.route[state.routeIndex] === 'string'
    ? behavior.route[state.routeIndex] as string
    : undefined
  state.wait = waypointId ? simulation.waypointWaits.get(waypointId) ?? 0 : 0

  if (behavior.mode === 'pingpong') {
    if (state.routeIndex >= route.length - 1) state.direction = -1
    else if (state.routeIndex <= 0) state.direction = 1
    state.routeIndex += state.direction
  } else {
    state.routeIndex = (state.routeIndex + 1) % route.length
  }
  if (state.wait > 0) {
    state.state = idleState(simulation.seed, entity.id, state.elapsed)
    return null
  }
  return state.routeIndex
}

function tryMove(
  state: NpcState,
  entity: SceneEntity,
  module: ArchetypeModule,
  simulation: NpcSimulation,
  dx: number,
  dz: number,
  distance: number,
  travel: number,
  delta: number,
): void {
  const x = state.position[0] + dx / distance * travel
  const z = state.position[2] + dz / distance * travel
  let blocked = Math.abs(x) > 48 || Math.abs(z) > 48
  for (const obstacle of simulation.obstacles) {
    if (blocked) break
    if (obstacle.id === entity.id) continue
    blocked = segmentHitsObstacle(
      { x: state.position[0], z: state.position[2] },
      { x, z },
      obstacle,
    )
  }
  if (blocked) {
    state.state = idleState(simulation.seed, entity.id, state.elapsed)
    return
  }

  state.position = [x, state.position[1], z]
  state.distance += travel
  const stride = Math.max(0.01, module.walkSpeed?.(entity.params) ?? 1)
  state.phase += travel / stride * Math.PI * 2
  state.state = 'walk'
  state.rotationY = approachAngle(
    state.rotationY,
    Math.atan2(dx, dz),
    Math.min(1, delta * 5),
  )
  const obstacle = simulation.obstacleById.get(entity.id)
  if (obstacle) {
    obstacle.x = x
    obstacle.z = z
  }
}

export function simulatedEntity(
  entity: SceneEntity,
  state: NpcState | undefined,
): SceneEntity & { _state?: AnimState; _time?: number } {
  if (!state) return { ...entity, _state: 'idle', _time: 0 }
  return {
    ...entity,
    position: state.position,
    rotationY: state.rotationY,
    _state: state.state,
    _time: state.phase,
  }
}

function distanceXZ(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[2] - b[2])
}

function approachAngle(from: number, to: number, amount: number): number {
  const delta = Math.atan2(Math.sin(to - from), Math.cos(to - from))
  return from + delta * amount
}

function idleState(seed: number, id: string, elapsed: number): AnimState {
  const tick = Math.floor(elapsed * 1.3)
  const value = hash(`${seed}/${id}/${tick}`) % 8
  if (value === 0) return 'wave'
  if (value < 3) return 'look'
  return 'idle'
}
