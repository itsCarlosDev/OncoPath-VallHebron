import type { ArchetypeModule, JointDef, Pose, Quality, Shape } from './contract.ts'
import {
  boolParam,
  colorParam,
  detail,
  enumParam,
  mix,
  n,
  numberParam,
  part,
  plan,
  rect,
  rng,
} from './util.ts'

const hairOptions = [
  { value: 'auto', label: 'Variado por semilla' },
  { value: 'short', label: 'Corto' },
  { value: 'long', label: 'Largo' },
  { value: 'ponytail', label: 'Coleta' },
  { value: 'fringe', label: 'Flequillo' },
  { value: 'bun', label: 'Moño' },
  { value: 'hat', label: 'Gorro' },
  { value: 'bald', label: 'Calvo' },
] as const

const accessoryOptions = [
  { value: 'auto', label: 'Variado por semilla' },
  { value: 'none', label: 'Ninguno' },
  { value: 'glasses', label: 'Gafas' },
  { value: 'backpack', label: 'Mochila' },
  { value: 'scarf', label: 'Bufanda' },
] as const

const params = [
  colorParam('skin', 'Piel', '#c98158'),
  colorParam('outfit', 'Ropa', '#e77952'),
  colorParam('hairColor', 'Cabello', '#49352d'),
  enumParam('hair', 'Peinado', hairOptions, 'auto'),
  enumParam('clothes', 'Vestuario', [
    { value: 'shirt', label: 'Camiseta' },
    { value: 'jacket', label: 'Chaqueta' },
    { value: 'dress', label: 'Vestido' },
  ]),
  enumParam('accessory', 'Accesorio', accessoryOptions, 'auto'),
  boolParam('glasses', 'Gafas'),
  boolParam('backpack', 'Mochila'),
  boolParam('scarf', 'Bufanda'),
  boolParam('hat', 'Sombrero'),
  numberParam('height', 'Altura', 0.8, 1.35, 0.01, 1),
] as const

const joints: Readonly<Record<string, JointDef>> = {
  root: { pivot: [0, 0, 0] },
  hip: { pivot: [0, 0.49, 0], parent: 'root' },
  torso: { pivot: [0, 0.74, 0], parent: 'hip' },
  head: { pivot: [0, 1.22, 0], parent: 'torso' },
  shoulderL: { pivot: [0.18, 0.99, 0], parent: 'torso' },
  elbowL: { pivot: [0.2, 0.76, 0], parent: 'shoulderL' },
  shoulderR: { pivot: [-0.18, 0.99, 0], parent: 'torso' },
  elbowR: { pivot: [-0.2, 0.76, 0], parent: 'shoulderR' },
  legL: { pivot: [0.09, 0.48, 0], parent: 'hip' },
  kneeL: { pivot: [0.09, 0.25, 0], parent: 'legL' },
  legR: { pivot: [-0.09, 0.48, 0], parent: 'hip' },
  kneeR: { pivot: [-0.09, 0.25, 0], parent: 'legR' },
  footL: { pivot: [0.09, 0.08, 0.03], parent: 'kneeL' },
  footR: { pivot: [-0.09, 0.08, 0.03], parent: 'kneeR' },
}

type Builder = (id: string, shape: Shape, size: readonly [number, number, number],
  position: readonly [number, number, number], color: string, quality?: Quality,
  joint?: string) => void
type JointDelta = {
  rotation?: readonly [number, number, number]
  position?: readonly [number, number, number]
}

function face(add: Builder, skin: string, hair: string, smiling: boolean): void {
  add('earL', 'sphere', [0.08, 0.12, 0.07], [0.19, 1.22, 0], skin, 'medium', 'head')
  add('earR', 'sphere', [0.08, 0.12, 0.07], [-0.19, 1.22, 0], skin, 'medium', 'head')
  add('earInsetL', 'sphere', [0.035, 0.06, 0.02], [0.205, 1.22, 0.035], '#a85e4d', 'high', 'head')
  add('earInsetR', 'sphere', [0.035, 0.06, 0.02], [-0.205, 1.22, 0.035], '#a85e4d', 'high', 'head')
  add('eyeWhiteL', 'sphere', [0.065, 0.08, 0.035], [0.09, 1.27, 0.15], '#fff4df', 'medium', 'head')
  add('eyeWhiteR', 'sphere', [0.065, 0.08, 0.035], [-0.09, 1.27, 0.15], '#fff4df', 'medium', 'head')
  add('pupilL', 'sphere', [0.034, 0.047, 0.025], [0.09, 1.27, 0.18], '#342b27', 'medium', 'head')
  add('pupilR', 'sphere', [0.034, 0.047, 0.025], [-0.09, 1.27, 0.18], '#342b27', 'medium', 'head')
  add('eyeShineL', 'sphere', [0.018, 0.02, 0.014], [0.098, 1.29, 0.2], '#ffffff', 'medium', 'head')
  add('eyeShineR', 'sphere', [0.018, 0.02, 0.014], [-0.082, 1.29, 0.2], '#ffffff', 'medium', 'head')
  add('browL', 'box', [0.1, 0.025, 0.025], [0.09, 1.35, 0.16], hair, 'medium', 'head')
  add('browR', 'box', [0.1, 0.025, 0.025], [-0.09, 1.35, 0.16], hair, 'medium', 'head')
  add('nose', 'sphere', [0.07, 0.09, 0.09], [0, 1.21, 0.17], '#d99370', 'medium', 'head')
  const mouthWidth = smiling ? 0.1 : 0.07
  const mouthHeight = smiling ? 0.018 : 0.012
  add('mouth', 'box', [mouthWidth, mouthHeight, 0.02],
    [0, 1.14, 0.17], '#873f40', 'medium', 'head')
  add('cheekL', 'sphere', [0.075, 0.045, 0.025], [0.13, 1.18, 0.145], '#d88e79', 'high', 'head')
  add('cheekR', 'sphere', [0.075, 0.045, 0.025], [-0.13, 1.18, 0.145], '#d88e79', 'high', 'head')
  add('nostrilL', 'sphere', [0.012, 0.012, 0.01], [0.018, 1.2, 0.216], '#854e45', 'high', 'head')
  add('nostrilR', 'sphere', [0.012, 0.012, 0.01], [-0.018, 1.2, 0.216], '#854e45', 'high', 'head')
}

function hair(add: Builder, style: string, color: string): void {
  if (style === 'bald') return
  add('hairCap', 'sphere', [0.38, 0.18, 0.35], [0, 1.38, -0.015], color)
  if (style === 'long') {
    add('hairBack', 'sphere', [0.4, 0.36, 0.18], [0, 1.18, -0.14], color, 'medium', 'head')
    add('lockL', 'cylinder', [0.08, 0.34, 0.08], [0.16, 1.18, -0.01], color, 'medium', 'head')
    add('lockR', 'cylinder', [0.08, 0.34, 0.08], [-0.16, 1.18, -0.01], color, 'medium', 'head')
  }
  if (style === 'ponytail' || style === 'bun') {
    const shape = style === 'bun' ? 'sphere' : 'cylinder'
    const size: readonly [number, number, number] = style === 'bun'
      ? [0.18, 0.2, 0.18]
      : [0.1, 0.28, 0.1]
    add('hairTie', shape, size, [0, 1.18, -0.23], color, 'medium', 'head')
  }
  if (style === 'fringe') {
    for (let index = 0; index < 3; index++) {
      const x = (index - 1) * 0.11
      add(`fringe${index}`, 'sphere', [0.15, 0.14, 0.12], [x, 1.31, 0.12], color, 'medium', 'head')
    }
  }
  if (style === 'hat') {
    add('knitHat', 'sphere', [0.38, 0.22, 0.35], [0, 1.47, 0], '#4c7581', 'medium', 'head')
    add('hatBand', 'cylinder', [0.4, 0.08, 0.4], [0, 1.4, 0], '#e4be74', 'high', 'head')
  }
}

function clothing(add: Builder, style: string, color: string): void {
  add('collar', 'torus', [0.22, 0.12, 0.23], [0, 0.99, 0.02], '#f4d8ad', 'high', 'torso')
  add('belt', 'box', [0.34, 0.06, 0.25], [0, 0.57, 0.01], '#664c39', 'high', 'hip')
  add('beltBuckle', 'box', [0.07, 0.07, 0.03], [0, 0.57, 0.15], '#e6bf70', 'high', 'hip')
  for (const side of [-1, 1]) {
    const arm = side > 0 ? 'shoulderL' : 'shoulderR'
    add(`cuff${side}`, 'cylinder', [0.125, 0.055, 0.125],
      [side * 0.22, 0.77, 0], '#f4d8ad', 'high', arm)
  }
  if (style === 'jacket') {
    add('lapelL', 'wedge', [0.11, 0.25, 0.06], [0.08, 0.84, 0.14], '#f4c979', 'high', 'torso')
    add('lapelR', 'wedge', [0.11, 0.25, 0.06], [-0.08, 0.84, 0.14], '#f4c979', 'high', 'torso')
  }
  if (style === 'dress') {
    add('dressSkirt', 'cone', [0.48, 0.32, 0.38], [0, 0.54, 0], color, 'medium', 'hip')
    add('dressHem', 'torus', [0.46, 0.035, 0.37], [0, 0.38, 0], '#f2d49a', 'high', 'hip')
  }
}

function accessories(add: Builder, options: {
  glasses: boolean
  backpack: boolean
  scarf: boolean
  hat: boolean
}): void {
  if (options.glasses) {
    add('glassesL', 'torus', [0.12, 0.1, 0.02], [0.09, 1.27, 0.175], '#493c35', 'medium', 'head')
    add('glassesR', 'torus', [0.12, 0.1, 0.02], [-0.09, 1.27, 0.175], '#493c35', 'medium', 'head')
    add('glassesBridge', 'box', [0.08, 0.025, 0.025], [0, 1.27, 0.18], '#493c35', 'high', 'head')
  }
  if (options.backpack) {
    add('backpack', 'box', [0.28, 0.31, 0.15], [0, 0.77, -0.17], '#d79748', 'medium', 'torso')
    add('packPocket', 'box', [0.18, 0.12, 0.025], [0, 0.72, -0.25], '#805642', 'high', 'torso')
  }
  if (options.scarf) {
    add('scarf', 'box', [0.32, 0.09, 0.29], [0, 1.02, 0.02], '#559b91', 'medium', 'torso')
    add('scarfTail', 'box', [0.08, 0.25, 0.05], [0.13, 0.88, 0.13], '#559b91', 'high', 'torso')
  }
  if (options.hat) {
    add('hatCrown', 'cylinder', [0.3, 0.24, 0.3], [0, 1.48, -0.02], '#b87b49', 'medium', 'head')
    add('hatBrim', 'cylinder', [0.48, 0.055, 0.42], [0, 1.37, 0.02], '#e2bc76', 'medium', 'head')
  }
}

function makePose(state: string, time: number, seed: number): Pose {
  const phase = (seed >>> 0) % 628 / 100
  const wave = (frequency: number, offset = 0) => Math.sin(time * frequency + phase + offset)
  const neutral = (): readonly [number, number, number] => [0, 0, 0]
  const pose: Record<string, JointDelta> = {}
  for (const joint of Object.keys(joints)) pose[joint] = { rotation: neutral() }

  if (state === 'walk') {
    pose.legL = { rotation: [wave(5.2) * 0.48, 0, 0] }
    pose.legR = { rotation: [-wave(5.2) * 0.48, 0, 0] }
    pose.shoulderL = { rotation: [-wave(5.2) * 0.42, 0, 0] }
    pose.shoulderR = { rotation: [wave(5.2) * 0.42, 0, 0] }
    pose.torso = { rotation: [0.035, 0, wave(2.6) * 0.035] }
    pose.hip = { position: [0, Math.abs(Math.cos(time * 5.2 + phase)) * 0.045, 0] }
    pose.kneeL = { rotation: [Math.max(0, -wave(5.2)) * 0.3, 0, 0] }
    pose.kneeR = { rotation: [Math.max(0, wave(5.2)) * 0.3, 0, 0] }
  } else if (state === 'idle') {
    pose.torso = { rotation: [wave(1.8) * 0.012, 0, 0] }
    pose.head = { rotation: [wave(0.6) * 0.07, wave(0.9) * 0.14, 0] }
    pose.shoulderL = { rotation: [0, 0, 0.035 + wave(1.8) * 0.02] }
    pose.shoulderR = { rotation: [0, 0, -0.035 - wave(1.8) * 0.02] }
  } else if (state === 'look') {
    pose.head = { rotation: [wave(1.1) * 0.08, wave(0.75) * 0.62, 0] }
    pose.torso = { rotation: [0, wave(0.75) * 0.16, 0] }
  } else if (state === 'wave') {
    pose.shoulderR = { rotation: [0, 0, -2.35] }
    pose.elbowR = { rotation: [wave(7) * 0.55, 0, 0] }
    pose.head = { rotation: [0, wave(3) * 0.12, 0] }
    pose.torso = { rotation: [0, 0, -0.08] }
  } else {
    pose.shoulderR = { rotation: [-0.55, 0, -1.15] }
    pose.elbowR = { rotation: [0.25, 0, 0] }
    pose.head = { rotation: [0.1, 0.25, 0] }
    pose.torso = { rotation: [-0.08, 0, 0] }
  }
  return pose
}

export const human: ArchetypeModule = {
  id: 'human',
  family: 'character',
  label: 'Viajero',
  category: 'Personajes',
  icon: '🧑',
  params,
  footprint: (_values, scale) => rect(0.42, 0.38, scale),
  walkSpeed: () => 0.25,

  build(values, context) {
    const random = rng(context.seed)
    const height = n(params, 'height', 1) * random.range(0.94, 1.06)
    const skin = mix(String(values.skin ?? '#c98158'), '#ffffff', random.range(0, 0.05))
    const outfitBase = String(values.outfit ?? '#e77952')
    const cloth = mix(outfitBase, ['#ffffff', '#e4c18a', '#546d80'][random.int(0, 2)], random.range(0.05, 0.17))
    const hairColor = mix(String(values.hairColor ?? '#49352d'), '#ffffff', random.range(0, 0.08))
    const hairValue = String(values.hair ?? 'auto')
    const hairstyles = ['short', 'long', 'ponytail', 'fringe', 'bun', 'hat', 'bald']
    const hairstyle = hairValue === 'auto' ? hairstyles[random.int(0, hairstyles.length - 1)] : hairValue
    const accessory = String(values.accessory ?? 'auto')
    const useGlasses = Boolean(values.glasses) || accessory === 'glasses'
      || (accessory === 'auto' && random.chance(0.22))
    const useBackpack = Boolean(values.backpack) || accessory === 'backpack'
      || (accessory === 'auto' && random.chance(0.25))
    const useScarf = Boolean(values.scarf) || accessory === 'scarf'
      || (accessory === 'auto' && random.chance(0.2))
    const parts = [] as ReturnType<typeof part>[]
    const add: Builder = (id, shape, size, position, color, minQuality = 'low', joint) => {
      const scaledPosition = [position[0], position[1] * height, position[2]] as const
      parts.push(part(id, shape, size, scaledPosition, color, { minQuality, joint }))
    }

    add('contactShadow', 'cylinder', [0.48, 0.018, 0.38], [0, 0.015, 0], '#6d594c', 'medium')
    add('body', 'sphere', [0.38, 0.39, 0.24], [0, 0.77, 0], cloth, 'low', 'torso')
    add('pelvis', 'sphere', [0.32, 0.16, 0.22], [0, 0.51, 0], '#415777', 'low', 'hip')
    add('head', 'sphere', [0.36, 0.38, 0.33], [0, 1.24, 0], skin, 'low', 'head')
    add('eyeL', 'sphere', [0.055, 0.075, 0.035], [0.09, 1.27, 0.15], '#302727', 'low', 'head')
    add('eyeR', 'sphere', [0.055, 0.075, 0.035], [-0.09, 1.27, 0.15], '#302727', 'low', 'head')
    add('legL', 'cylinder', [0.13, 0.25, 0.13], [0.09, 0.36, 0], '#415777', 'low', 'legL')
    add('legR', 'cylinder', [0.13, 0.25, 0.13], [-0.09, 0.36, 0], '#415777', 'low', 'legR')
    add('shinL', 'cylinder', [0.11, 0.2, 0.11], [0.09, 0.17, 0], '#415777', 'low', 'kneeL')
    add('shinR', 'cylinder', [0.11, 0.2, 0.11], [-0.09, 0.17, 0], '#415777', 'low', 'kneeR')
    add('armL', 'cylinder', [0.12, 0.2, 0.12], [0.22, 0.88, 0.015], cloth, 'low', 'shoulderL')
    add('armR', 'cylinder', [0.12, 0.2, 0.12], [-0.22, 0.88, 0.015], cloth, 'low', 'shoulderR')
    add('forearmL', 'cylinder', [0.1, 0.19, 0.1], [0.22, 0.66, 0.015], skin, 'low', 'elbowL')
    add('forearmR', 'cylinder', [0.1, 0.19, 0.1], [-0.22, 0.66, 0.015], skin, 'low', 'elbowR')
    add('shoeL', 'box', [0.15, 0.09, 0.23], [0.09, 0.07, 0.06], '#533a35', 'low', 'footL')
    add('shoeR', 'box', [0.15, 0.09, 0.23], [-0.09, 0.07, 0.06], '#533a35', 'low', 'footR')
    add('handL', 'sphere', [0.1, 0.11, 0.1], [0.22, 0.55, 0.02], skin, 'high', 'elbowL')
    add('handR', 'sphere', [0.1, 0.11, 0.1], [-0.22, 0.55, 0.02], skin, 'high', 'elbowR')
    add('soleL', 'box', [0.16, 0.035, 0.25], [0.09, 0.035, 0.06], '#302d2c', 'high', 'footL')
    add('soleR', 'box', [0.16, 0.035, 0.25], [-0.09, 0.035, 0.06], '#302d2c', 'high', 'footR')

    hair(add, hairstyle, hairColor)
    face(add, skin, hairColor, random.chance(0.72))
    clothing(add, String(values.clothes ?? 'shirt'), cloth)
    accessories(add, {
      glasses: useGlasses,
      backpack: useBackpack,
      scarf: useScarf,
      hat: Boolean(values.hat),
    })

    const colors = ['#f8dfaa', '#e7bf72', '#f4d8ad']
    for (let index = 0; index < 4; index++) {
      add(`button${index}`, 'sphere', [0.025, 0.025, 0.02],
        [0.02, 0.85 - index * 0.07, 0.13], colors[index % colors.length], 'high', 'torso')
    }
    add('shirtPocket', 'box', [0.09, 0.08, 0.02], [-0.1, 0.75, 0.13], '#d9a15e', 'high', 'torso')
    add('dressHemDetail', 'box', [0.4, 0.035, 0.03], [0, 0.4, 0.1], '#f2d49a', 'high', 'hip')

    return plan(detail(parts, context.quality), joints)
  },

  pose: (_values, state, time, seed) => makePose(state, time, seed),
}
