export type Vec3 = readonly [number, number, number]
export type Quality = 'low' | 'medium' | 'high'
export type ParamValue = number | string | boolean
export type Params = Readonly<Record<string, ParamValue>>

export type ParamSpec =
  | { key: string; label: string; type: 'number'; min: number; max: number; step: number; default: number }
  | { key: string; label: string; type: 'color'; default: string } // '#rrggbb'
  | { key: string; label: string; type: 'enum'; options: readonly { value: string; label: string }[]; default: string }
  | { key: string; label: string; type: 'boolean'; default: boolean }
  | { key: string; label: string; type: 'text'; maxLength: number; default: string }

/** Formas base: el renderer comparte una geometria unitaria por forma y la escala con `size`. */
export type Shape = 'box' | 'cylinder' | 'cone' | 'sphere' | 'pyramid' | 'prism' | 'torus' | 'wedge'
export type PartMaterial = 'matte' | 'glossy' | 'emissive' | 'glass' | 'foliage'

export interface Part {
  id: string // unico dentro del plan
  shape: Shape
  size: Vec3 // Dimensiones finales en mundo; cylinder/cone: diametro x alto x diametro.
  position: Vec3 // Relativa al origen; suelo en y=0, +y arriba, frente = +z.
  rotation: Vec3 // radianes XYZ
  color: string // '#rrggbb'
  material?: PartMaterial // por defecto 'matte'
  joint?: string // Articulacion de MeshPlan.joints que mueve la parte; sin joint, es rigida en el cuerpo raiz.
  cast?: boolean // proyecta sombra
  minQuality?: Quality // solo se dibuja en esa calidad o superior (LOD); por defecto 'low' (siempre)
}

export interface JointDef {
  pivot: Vec3 // punto de giro en coordenadas de la entidad
  parent?: string // otra articulacion (jerarquia: el brazo sigue al torso)
}

export interface MeshPlan {
  parts: readonly Part[]
  joints: Readonly<Record<string, JointDef>>
  bounds: { min: Vec3; max: Vec3 } // caja que contiene todas las partes en reposo
}

// Para colisiones y rutas, las medidas ya estan multiplicadas por scale.
export type Footprint =
  | { kind: 'rect'; w: number; d: number }
  | { kind: 'circle'; r: number }
  | { kind: 'none' }

export type AnimState = 'idle' | 'walk' | 'wave' | 'look' | 'interact'
// Delta respecto al reposo; la rotacion ocurre alrededor del pivot.
export type JointPose = { rotation?: Vec3; position?: Vec3 }
export type Pose = Readonly<Record<string, JointPose>> // clave = id de joint

export type Family = 'building' | 'character' | 'animal' | 'prop' | 'plant'

export interface ArchetypeModule {
  id: string // estable y unico: 'house', 'pyramid', 'human', 'camel'...
  family: Family
  label: string // en espanol, para el catalogo del editor
  category: string // en espanol: 'Edificios', 'Personajes', 'Animales', 'Vegetacion', 'Mobiliario', 'Decoracion'
  icon: string // emoji (1-2 caracteres) para el catalogo del editor
  params: readonly ParamSpec[]
  footprint(params: Params, scale: number): Footprint
  build(params: Params, ctx: { seed: number; quality: Quality }): MeshPlan // PURA y determinista.
  /** solo character/animal; t en segundos; determinista y continua. */
  pose?(params: Params, state: AnimState, t: number, seed: number): Pose
  walkSpeed?(params: Params): number // Velocidad recomendada en unidades de mundo por segundo.
}

export type Vec2 = readonly [number, number]
export type TerrainPatch = {
  id: string
  shape: 'circle' | 'rect'
  center: Vec2
  size: Vec2
  color: string
  density?: number
}
export type Environment = {
  theme: string
  palette: {
    sky: string
    ground: string
    accent: string
    foliage?: string
    wood?: string
    path?: string
  }
  ground: { color: string; patches: readonly TerrainPatch[] }
  light: {
    ambientColor: string
    ambientIntensity: number
    sunColor: string
    sunIntensity: number
    direction: Vec3
  }
  fog: { color: string; near: number; far: number; density: number }
  camera: { target: Vec3; distance: number; polar: number; azimuth: number }
}
export type Waypoint = {
  id: string
  position: Vec3
  wait?: number
}
export type SceneRoute = {
  id: string
  waypointIds: readonly string[]
}
export type Behavior = {
  mode: 'idle' | 'loop' | 'pingpong'
  route: readonly (string | Vec3)[]
  speed?: number
  startState?: AnimState
}
export type SceneHotspot = {
  id: string
  entityId?: string
  position?: Vec3
  label: string
  text: string
}
export type SceneEntity = {
  id: string
  archetype: string
  name: string
  description: string
  position: Vec3
  rotationY: number
  scale: number
  params: Params
  behavior?: Behavior
  hotspot?: { label: string; text: string }
}
export type SceneV2 = {
  version: 2
  name: string
  seed: number
  environment: Environment
  entities: SceneEntity[]
  waypoints: Waypoint[]
  routes: SceneRoute[]
  hotspots: SceneHotspot[]
}
