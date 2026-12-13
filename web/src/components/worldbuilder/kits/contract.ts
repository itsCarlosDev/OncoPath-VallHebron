export type Vec3 = readonly [number, number, number]
export type Quality = 'low' | 'medium' | 'high'
export type ParamValue = number | string | boolean
export type Params = Readonly<Record<string, ParamValue>>

export type ParamSpec =
  | { key: string; label: string; type: 'number'; min: number; max: number; step: number; default: number }
  | { key: string; label: string; type: 'color'; default: string }
  | { key: string; label: string; type: 'enum'; options: readonly { value: string; label: string }[]; default: string }
  | { key: string; label: string; type: 'boolean'; default: boolean }
  | { key: string; label: string; type: 'text'; maxLength: number; default: string }

/** Formas base: el renderer tiene UNA geometria unitaria compartida por forma
 * y la escala con `size`.
 */
export type Shape = 'box' | 'cylinder' | 'cone' | 'sphere' | 'pyramid' | 'prism' | 'torus' | 'wedge'
export type PartMaterial = 'matte' | 'glossy' | 'emissive' | 'glass' | 'foliage'

export interface Part {
  id: string // unico dentro del plan
  shape: Shape
  // dimensiones finales en unidades de mundo (la geometria unitaria mide 1x1x1;
  // cylinder/cone: diametro x alto x diametro)
  size: Vec3
  position: Vec3 // relativa al origen de la entidad (suelo en y=0, +y arriba, frente = +z)
  rotation: Vec3 // radianes XYZ
  color: string // '#rrggbb'
  material?: PartMaterial // por defecto 'matte'
  joint?: string // id de articulacion de `MeshPlan.joints` que mueve esta parte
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

// para colisiones/rutas, ya multiplicado por `scale`
export type Footprint = { kind: 'rect'; w: number; d: number } | { kind: 'circle'; r: number } | { kind: 'none' }

export type AnimState = 'idle' | 'walk' | 'wave' | 'look' | 'interact'
export type JointPose = { rotation?: Vec3; position?: Vec3 } // delta respecto al reposo, rotacion alrededor del pivot
export type Pose = Readonly<Record<string, JointPose>> // clave = id de joint

export type Family = 'building' | 'character' | 'animal' | 'prop' | 'plant'

export interface ArchetypeModule {
  id: string // estable y unico: 'house', 'pyramid', 'human', 'camel'...
  family: Family
  label: string // en espanol, para el catalogo del editor
  category: string // en espanol: 'Edificios', 'Personajes', 'Animales', 'Vegetacion', 'Mobiliario', 'Decoracion'
  icon: string // emoji (1-2 caracteres) para el catalogo
  params: readonly ParamSpec[]
  footprint(params: Params, scale: number): Footprint
  build(params: Params, ctx: { seed: number; quality: Quality }): MeshPlan // PURA y determinista
  pose?(
    params: Params,
    state: AnimState,
    t: number,
    seed: number,
  ): Pose // solo character/animal; t en segundos; determinista y continua
  walkSpeed?(params: Params): number // unidades de mundo por segundo recomendadas para su ciclo de paso
}
