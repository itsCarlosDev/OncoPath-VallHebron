import type { AnimState, ArchetypeModule, JointDef, Pose, Quality, Shape } from './contract.ts'
import { boolParam, colorParam, detail, numberParam, part, plan, rect, rng, shade } from './util.ts'

export type QuadSpec = {
  id: string
  label: string
  icon: string
  coat: string
  accent: string
  humps?: number
  antlers?: boolean
  saddle?: boolean
  neck: number
  body: readonly [number, number, number]
  leg: number
}

type AddPart = (
  id: string,
  shape: Shape,
  size: readonly [number, number, number],
  position: readonly [number, number, number],
  color: string,
  quality?: Quality,
  joint?: string,
  rotation?: readonly [number, number, number],
) => void
type JointDelta = {
  rotation?: readonly [number, number, number]
  position?: readonly [number, number, number]
}

function makeJoints(spec: QuadSpec): Readonly<Record<string, JointDef>> {
  const bodyCenterY = spec.leg + spec.body[1] / 2
  const kneeY = spec.leg * 0.52
  const joints: Record<string, JointDef> = {
    root: { pivot: [0, 0, 0] },
    spine: { pivot: [0, bodyCenterY, 0], parent: 'root' },
    neck: { pivot: [0, bodyCenterY + 0.04, spec.body[2] * 0.28], parent: 'spine' },
    head: { pivot: [0, bodyCenterY + spec.neck, spec.body[2] * 0.58], parent: 'neck' },
    tail: { pivot: [0, bodyCenterY, -spec.body[2] * 0.5], parent: 'spine' },
  }

  for (const side of ['L', 'R']) {
    for (const end of ['Front', 'Back']) {
      const x = side === 'L' ? 0.18 : -0.18
      const z = end === 'Front' ? spec.body[2] * 0.3 : -spec.body[2] * 0.3
      const key = `${end.toLowerCase()}${side}`
      joints[key] = { pivot: [x, spec.leg, z], parent: 'spine' }
      joints[`${key}Knee`] = { pivot: [x, kneeY, z], parent: key }
    }
  }
  return joints
}

function gaitPose(
  state: AnimState,
  time: number,
  seed: number,
  spec: QuadSpec,
  joints: Readonly<Record<string, JointDef>>,
): Pose {
  const phase = (seed >>> 0) % 628 / 100
  const wave = (frequency: number, offset = 0) => Math.sin(time * frequency + phase + offset)
  const pose: Record<string, JointDelta> = {}
  for (const key of Object.keys(joints)) pose[key] = { rotation: [0, 0, 0] }

  if (state === 'walk') {
    const frequency = 3.7
    const steps = [
      ['frontL', 0],
      ['backR', 0],
      ['frontR', Math.PI],
      ['backL', Math.PI],
    ] as const
    for (const [leg, offset] of steps) {
      pose[leg] = { rotation: [wave(frequency, offset) * 0.42, 0, 0] }
      pose[`${leg}Knee`] = { rotation: [Math.max(0, -wave(frequency, offset)) * 0.35, 0, 0] }
    }
    if (spec.id === 'camel') {
      pose.backL = { rotation: [wave(frequency, Math.PI * 0.68) * 0.38, 0, 0] }
      pose.backR = { rotation: [wave(frequency, Math.PI * 1.68) * 0.38, 0, 0] }
    }
    pose.root = { position: [0, Math.abs(Math.sin(time * frequency * 2 + phase)) * 0.035, 0] }
    pose.spine = { rotation: [wave(frequency / 2, Math.PI / 2) * 0.035, 0, wave(frequency / 2) * 0.045] }
  } else if (state === 'idle') {
    pose.spine = { rotation: [wave(1.5) * 0.015, 0, wave(1) * 0.02] }
    pose.neck = { rotation: [wave(1) * 0.08, wave(0.5) * 0.12, 0] }
    pose.tail = { rotation: [wave(2) * 0.25, 0, wave(1.5) * 0.18] }
  } else if (state === 'look') {
    pose.neck = { rotation: [0, wave(0.7) * 0.18, 0] }
    pose.head = { rotation: [wave(1) * 0.08, wave(0.8) * 0.48, 0] }
  } else if (state === 'interact') {
    pose.neck = { rotation: [0.35 + wave(1.3) * 0.08, 0, 0] }
    pose.head = { rotation: [0.18 + wave(1.3) * 0.09, 0, 0] }
  } else {
    pose.neck = { rotation: [-0.12, 0, 0] }
    pose.head = { rotation: [-0.15 + wave(2) * 0.1, 0, 0] }
    pose.frontL = { rotation: [-0.55 + wave(5) * 0.18, 0, 0] }
  }
  return pose
}

function addFaceDetails(add: AddPart, spec: QuadSpec, baseY: number, z: number): void {
  add('earL', 'cone', [0.12, 0.22, 0.12], [0.15, baseY + 0.12, z - 0.08], spec.accent, 'medium', 'head')
  add('earR', 'cone', [0.12, 0.22, 0.12], [-0.15, baseY + 0.12, z - 0.08], spec.accent, 'medium', 'head')
  add('eyeShineL', 'sphere', [0.025, 0.03, 0.02], [0.11, baseY, z + 0.12], '#fff4dc', 'medium', 'head')
  add('eyeShineR', 'sphere', [0.025, 0.03, 0.02], [-0.11, baseY, z + 0.12], '#fff4dc', 'medium', 'head')
  add('nostrilL', 'sphere', [0.025, 0.025, 0.025], [0.05, baseY - 0.06, z + 0.16], '#50392e', 'medium', 'head')
  add('nostrilR', 'sphere', [0.025, 0.025, 0.025], [-0.05, baseY - 0.06, z + 0.16], '#50392e', 'medium', 'head')
  add('tailTuft', 'sphere', [0.14, 0.18, 0.13], [0, baseY - 0.2, z - 0.28], spec.accent, 'medium', 'tail')
}

export function makeQuadruped(spec: QuadSpec): ArchetypeModule {
  const params = [
    colorParam('coat', 'Pelaje', spec.coat),
    colorParam('accent', 'Detalles', spec.accent),
    numberParam('size', 'Tamaño', 0.7, 1.5, 0.05, 1),
    boolParam('saddle', 'Silla', spec.saddle ?? false),
    boolParam('antlers', 'Astas', spec.antlers ?? false),
  ] as const
  const joints = makeJoints(spec)

  return {
    id: spec.id,
    family: 'animal',
    label: spec.label,
    category: 'Animales',
    icon: spec.icon,
    params,
    footprint: (_values, scale) => rect(spec.body[0] + 0.4, spec.body[2] + 0.65, scale),
    walkSpeed: () => spec.id === 'camel' ? 0.23 : 0.26,

    build(values, context) {
      const random = rng(context.seed)
      const color = String(values.coat ?? spec.coat)
      const accent = String(values.accent ?? spec.accent)
      const size = Number(values.size ?? 1) * random.range(0.96, 1.04)
      const [length, bodyHeight, width] = spec.body
      const shoulderY = spec.leg + bodyHeight / 2
      const kneeY = spec.leg * 0.52
      const parts = [] as ReturnType<typeof part>[]
      const add: AddPart = (id, shape, dimensions, position, tint, minQuality = 'low', joint, rotation) => {
        const scaledSize = dimensions.map((value) => value * size) as unknown as readonly [number, number, number]
        const scaledPosition = position.map((value) => value * size) as unknown as readonly [number, number, number]
        parts.push(part(id, shape, scaledSize, scaledPosition, tint, {
          minQuality,
          joint,
          rotation,
        }))
      }

      add('contactShadow', 'cylinder', [length * 0.95, 0.018, width * 0.9], [0, 0.015, 0], '#655446', 'medium')
      add('barrel', 'sphere', spec.body, [0, shoulderY, 0], color, 'low', 'spine')
      add('chest', 'sphere', [width * 0.68, bodyHeight * 0.78, width * 0.58],
        [0, shoulderY, width * 0.2], accent, 'medium', 'spine')

      for (const side of ['L', 'R']) {
        for (const end of ['Front', 'Back']) {
          const x = side === 'L' ? 0.16 : -0.16
          const z = end === 'Front' ? width * 0.3 : -width * 0.3
          const key = `${end.toLowerCase()}${side}`
          const upperLength = spec.leg - kneeY + 0.09
          const lowerLength = kneeY - 0.09 + 0.08
          add(`${key}Upper`, 'cylinder', [0.12, upperLength, 0.12],
            [x, (spec.leg + kneeY) / 2, z], accent, 'low', key)
          add(`${key}Lower`, 'cylinder', [0.085, lowerLength, 0.085],
            [x, (kneeY + 0.09) / 2, z], color, 'medium', `${key}Knee`)
          add(`${key}Hoof`, 'sphere', [0.13, 0.09, 0.16], [x, 0.045, z + 0.025], '#55463a')
        }
      }

      add('neckBase', 'cylinder', [0.22, spec.neck * 0.72, 0.22],
        [0, shoulderY + spec.neck * 0.28, width * 0.4], color, 'low', 'neck', [0.48, 0, 0])
      add('neckSwell', 'sphere', [0.2, 0.22, 0.22],
        [0, shoulderY + spec.neck * 0.48, width * 0.47], accent, 'medium', 'neck')
      add('neckTop', 'cylinder', [0.17, spec.neck * 0.58, 0.17],
        [0, shoulderY + spec.neck * 0.7, width * 0.53], color, 'medium', 'neck', [-0.18, 0, 0])
      add('head', 'sphere', [0.24, 0.24, 0.23],
        [0, shoulderY + spec.neck, width * 0.6], color, 'low', 'head')
      add('muzzle', 'sphere', [0.2, 0.15, 0.27],
        [0, shoulderY + spec.neck - 0.035, width * 0.75], accent, 'low', 'head')
      add('eyeL', 'sphere', [0.045, 0.05, 0.04],
        [0.105, shoulderY + spec.neck + 0.04, width * 0.69], '#30251e', 'low', 'head')
      add('eyeR', 'sphere', [0.045, 0.05, 0.04],
        [-0.105, shoulderY + spec.neck + 0.04, width * 0.69], '#30251e', 'low', 'head')
      add('tail', 'cylinder', [0.07, 0.26, 0.07],
        [0, shoulderY - 0.06, -width * 0.54], accent, 'low', 'tail', [-0.48, 0, 0])

      if (spec.humps) {
        for (let index = 0; index < spec.humps; index++) {
          const offset = (index - (spec.humps - 1) / 2) * 0.38
          add(`hump${index}`, 'sphere', [length * 0.38, 0.38, width * 0.42],
            [0, shoulderY + bodyHeight * 0.48, offset], accent, index === 0 ? 'low' : 'medium', 'spine')
        }
      }

      addFaceDetails(add, spec, shoulderY + spec.neck + 0.04, width * 0.6)
      if (spec.id === 'camel' && values.saddle) {
        addCamelSaddle(add, width, shoulderY + bodyHeight * 0.48 + 0.13)
      }
      if (spec.antlers && values.antlers) {
        addAntlers(add, shoulderY + spec.neck + 0.04, width, accent)
      }
      addFurDetails(add, context.quality, length, bodyHeight, width, shoulderY, color, accent)

      return plan(detail(parts, context.quality), joints)
    },

    pose: (_values, state, time, seed) => gaitPose(state, time, seed, spec, joints),
  }
}

function addCamelSaddle(add: AddPart, width: number, centerY: number): void {
  add('saddleBlanket', 'box', [0.52, 0.14, width * 0.82],
    [0, centerY, 0], '#a34f36', 'medium', 'spine')
  for (let stripe = 0; stripe < 5; stripe++) {
    const z = (stripe - 2) * 0.11
    add(`saddleStripe${stripe}`, 'box', [0.55, 0.03, 0.035],
      [0, centerY + 0.085, z], stripe % 2 ? '#edc46d' : '#f4ddab', 'high', 'spine')
  }
  add('saddleRoll', 'cylinder', [0.14, 0.18, 0.14],
    [0.2, centerY + 0.08, 0], '#9d6848', 'high', 'spine')
}

function addAntlers(add: AddPart, baseY: number, width: number, color: string): void {
  for (const side of [-1, 1]) {
    const x = side * 0.1
    const antlerY = baseY + 0.2
    const z = width * 0.56
    add(`antlerStem${side}`, 'cylinder', [0.08, 0.34, 0.08],
      [x + side * 0.06, antlerY + 0.06, z], color, 'medium', 'head', [0, 0, side * -0.16])
    for (let branch = 0; branch < 2; branch++) {
      const y = antlerY - 0.02 + branch * 0.12
      add(`antlerBranch${side}_${branch}`, 'cylinder', [0.055, 0.31, 0.055],
        [x + side * (0.12 + branch * 0.035), y, z], color, 'high',
        'head', [0, 0, side * -0.68])
    }
    add(`antlerTip${side}`, 'cone', [0.07, 0.14, 0.07],
      [x + side * 0.07, antlerY + 0.23, z], shade(color, 1.08), 'high', 'head')
  }
}

function addFurDetails(
  add: AddPart,
  quality: Quality,
  length: number,
  bodyHeight: number,
  width: number,
  shoulderY: number,
  color: string,
  accent: string,
): void {
  if (quality === 'low') return
  for (let spot = 0; spot < 8; spot++) {
    const side = spot % 2 ? 1 : -1
    const z = (Math.floor(spot / 2) - 1.5) * width * 0.18
    add(`coatSpot${spot}`, 'sphere', [0.08, 0.055, 0.07],
      [side * length * 0.13, shoulderY + (spot % 3) * 0.08, z], shade(color, spot % 2 ? 1.06 : 0.92),
      'high', 'spine')
  }
  add('mane', 'sphere', [width * 0.55, bodyHeight * 0.9, width * 0.3],
    [0, shoulderY + 0.04, width * 0.34], accent, 'high', 'spine')
  for (let stripe = 0; stripe < 6; stripe++) {
    const x = (stripe - 2.5) * 0.11
    add(`coatStripe${stripe}`, 'box', [0.025, bodyHeight * 0.6, width * 0.32],
      [x, shoulderY, 0], shade(color, stripe % 2 ? 1.08 : 0.9), 'high', 'spine')
  }
}
