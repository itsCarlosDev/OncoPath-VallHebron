import type { AnimState, ArchetypeModule, Pose } from './contract.ts'
import { detail, mix, part, plan, rng } from './util.ts'
import { makeQuadruped } from './quadruped.ts'

export const camel = makeQuadruped({
  id: 'camel',
  label: 'Camello',
  icon: '🐪',
  coat: '#c99258',
  accent: '#e6bd81',
  humps: 1,
  saddle: true,
  neck: 0.48,
  body: [0.62, 0.42, 0.62],
  leg: 0.48,
})

export const deer = makeQuadruped({
  id: 'deer',
  label: 'Ciervo',
  icon: '🦌',
  coat: '#a7663e',
  accent: '#e9cf9e',
  antlers: true,
  neck: 0.38,
  body: [0.46, 0.38, 0.72],
  leg: 0.55,
})

const birdParams = [
  { key: 'feathers', label: 'Plumaje', type: 'color', default: '#e9a945' },
  { key: 'belly', label: 'Pecho', type: 'color', default: '#f6e0ad' },
] as const

const birdJoints = {
  root: { pivot: [0, 0, 0] as const },
  body: { pivot: [0, 0.4, 0] as const, parent: 'root' },
  head: { pivot: [0, 0.6, 0.1] as const, parent: 'body' },
  wingL: { pivot: [0.18, 0.48, 0] as const, parent: 'body' },
  wingR: { pivot: [-0.18, 0.48, 0] as const, parent: 'body' },
  legL: { pivot: [0.08, 0.2, 0] as const, parent: 'body' },
  legR: { pivot: [-0.08, 0.2, 0] as const, parent: 'body' },
}

function birdPose(state: AnimState, time: number, seed: number): Pose {
  const phase = (seed >>> 0) % 628 / 100
  const wave = (frequency: number, offset = 0) => Math.sin(time * frequency + phase + offset)
  const neutral = { rotation: [0, 0, 0] as const }

  if (state === 'walk') {
    return {
      root: { position: [0, Math.abs(wave(8)) * 0.08, 0] },
      body: { rotation: [wave(4) * 0.08, 0, 0] },
      head: { rotation: [wave(4, Math.PI) * 0.15, 0, 0] },
      wingL: { rotation: [0, 0, wave(8) * 0.12] },
      wingR: { rotation: [0, 0, -wave(8) * 0.12] },
      legL: { rotation: [wave(8) * 0.4, 0, 0] },
      legR: { rotation: [-wave(8) * 0.4, 0, 0] },
    }
  }
  if (state === 'idle') {
    return {
      root: neutral,
      body: { rotation: [wave(2) * 0.025, 0, 0] },
      head: { rotation: [wave(1) * 0.12, wave(0.5) * 0.18, 0] },
      wingL: neutral,
      wingR: neutral,
      legL: neutral,
      legR: neutral,
    }
  }
  if (state === 'look') {
    return {
      body: neutral,
      head: { rotation: [0, wave(0.8) * 0.65, 0] },
      wingL: neutral,
      wingR: neutral,
      legL: neutral,
      legR: neutral,
    }
  }

  const flap = state === 'wave' ? 0.65 + wave(12) * 0.5 : 0.4 + wave(8) * 0.32
  return {
    body: neutral,
    head: { rotation: [state === 'interact' ? 0.4 + wave(3) * 0.1 : 0, 0, 0] },
    wingL: { rotation: [0, 0, flap] },
    wingR: { rotation: [0, 0, -flap] },
    legL: neutral,
    legR: neutral,
  }
}

function birdDetails(
  parts: ReturnType<typeof part>[],
  context: { seed: number; quality: 'low' | 'medium' | 'high' },
  feather: string,
): void {
  if (context.quality === 'low') return
  for (const side of [-1, 1]) {
    for (let row = 0; row < 4; row++) {
      const y = 0.36 + row * 0.045
      const z = -0.16 + row * 0.07
      parts.push(part(`wingFeather${side}_${row}`, 'wedge', [0.12, 0.1, 0.24],
      [side * (0.12 + row * 0.025), y, z], row % 2 ? feather : '#f1c66e', {
          minQuality: 'medium',
          joint: side > 0 ? 'wingL' : 'wingR',
        }))
    }
  }
  for (let index = 0; index < 3; index++) {
    const x = (index - 1) * 0.1
    parts.push(part(`tailFeather${index}`, 'cone', [0.12, 0.1, 0.28],
      [x, 0.39, -0.32], index % 2 ? feather : '#e77e54', {
        minQuality: 'medium',
        rotation: [-0.35, 0, 0],
      }))
  }
  if (context.quality !== 'high') return
  const random = rng(context.seed)
  for (let index = 0; index < 18; index++) {
    const side = index % 2 ? 1 : -1
    const row = Math.floor(index / 2)
    parts.push(part(`barb${index}`, 'wedge', [0.055, 0.055, 0.16],
      [side * (0.23 + random.next() * 0.04), 0.35 + row * 0.025, -0.12 + row * 0.025],
      index % 3 ? feather : '#fff0c4', {
        minQuality: 'high',
        joint: side > 0 ? 'wingL' : 'wingR',
      }))
  }
}

export const bird: ArchetypeModule = {
  id: 'bird',
  family: 'animal',
  label: 'Pájaro',
  category: 'Animales',
  icon: '🐦',
  params: birdParams,
  footprint: (_values, scale) => ({ kind: 'circle', r: 0.2 * scale }),
  walkSpeed: () => 0.75,

  build(values, context) {
    const random = rng(context.seed)
    const feather = mix(String(values.feathers ?? '#e9a945'), '#8fbac3', random.range(0, 0.2))
    const belly = String(values.belly ?? '#f6e0ad')
    const parts = [
      part('shadow', 'cylinder', [0.44, 0.018, 0.38], [0, 0.015, 0], '#6d594c'),
      part('body', 'sphere', [0.42, 0.38, 0.5], [0, 0.42, random.range(-0.015, 0.015)], feather),
      part('belly', 'sphere', [0.34, 0.25, 0.38], [0, 0.38, 0.07], belly),
      part('head', 'sphere', [0.28, 0.27, 0.28], [0, 0.67, 0.14], feather),
      part('beak', 'cone', [0.18, 0.16, 0.18], [0, 0.63, 0.35], '#e8873d'),
      part('eyeL', 'sphere', [0.04, 0.05, 0.035], [0.12, 0.7, 0.25], '#292421'),
      part('eyeR', 'sphere', [0.04, 0.05, 0.035], [-0.12, 0.7, 0.25], '#292421'),
      part('wingL', 'sphere', [0.19, 0.25, 0.43], [0.14, 0.43, 0], '#ce7940', { joint: 'wingL' }),
      part('wingR', 'sphere', [0.19, 0.25, 0.43], [-0.14, 0.43, 0], '#ce7940', { joint: 'wingR' }),
      part('legL', 'cylinder', [0.045, 0.22, 0.045], [0.08, 0.12, 0.04], '#b75f37', { joint: 'legL' }),
      part('legR', 'cylinder', [0.045, 0.22, 0.045], [-0.08, 0.12, 0.04], '#b75f37', { joint: 'legR' }),
    ]

    for (const side of [-1, 1]) {
      parts.push(part(`eyeShine${side}`, 'sphere', [0.016, 0.018, 0.012],
        [side * 0.13, 0.72, 0.28], '#fff7dc', { minQuality: 'medium' }))
      parts.push(part(`toe${side}`, 'cylinder', [0.12, 0.035, 0.035],
        [side * 0.08, 0.03, 0.09], '#b75f37', { minQuality: 'medium' }))
    }
    birdDetails(parts, context, feather)
    return plan(detail(parts, context.quality), birdJoints)
  },

  pose: (_values, state, time, seed) => birdPose(state, time, seed),
}

export const animals: readonly ArchetypeModule[] = [camel, deer, bird]
