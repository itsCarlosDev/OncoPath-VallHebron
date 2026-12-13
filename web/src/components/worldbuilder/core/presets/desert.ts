import type { SceneV2 } from '../types.ts'

// Intencion visual: arena abierta al atardecer, con piramides al fondo y un oasis en el centro.
const environment: SceneV2['environment'] = {
  theme: 'Desierto',
  palette: {
    sky: '#eab986',
    ground: '#d9aa68',
    accent: '#c65f36',
    foliage: '#55834b',
    wood: '#815231',
    path: '#edc98e',
  },
  ground: {
    color: '#d9aa68',
    patches: [{
      id: 'oasis',
      shape: 'circle',
      center: [0, 0],
      size: [8, 8],
      color: '#62a9a4',
    }],
  },
  light: {
    ambientColor: '#ffd7a1',
    ambientIntensity: 0.55,
    sunColor: '#ffb45e',
    sunIntensity: 1.8,
    direction: [-0.7, 0.7, 0.2],
  },
  fog: { color: '#eab986', near: 100, far: 300, density: 0.001 },
  camera: { target: [0, 0, 0], distance: 48, polar: 0.95, azimuth: 0.7 },
}

type Entity = SceneV2['entities'][number]
const entity = (
  id: string,
  archetype: string,
  position: readonly [number, number, number],
  scale = 1,
  name = archetype,
  behavior?: Entity['behavior'],
): Entity => ({
  id,
  archetype,
  name,
  description: '',
  position,
  rotationY: 0,
  scale,
  params: {},
  ...(behavior ? { behavior } : {}),
})

const entities: Entity[] = [
  {
    ...entity('pyramid-small', 'pyramid', [-18, 0, -12], 0.8),
    params: { width: 4, height: 4, sides: 4, variant: 'stepped' },
  },
  {
    ...entity('pyramid-mid', 'pyramid', [18, 0, -12], 1.15),
    params: { width: 6, height: 7, sides: 4, variant: 'smooth' },
  },
  {
    ...entity('pyramid-large', 'pyramid', [0, 0, 19], 1.55, 'Gran piramide'),
    params: { width: 9, height: 10, sides: 4, variant: 'stepped' },
  },
  entity('obelisk-1', 'obelisk', [0, 0, 0], 1.2, 'Obelisco central'),
  entity('pool-1', 'pool', [0, 0, -5], 1, 'Oasis'),
  {
    ...entity('palm-1', 'palm', [-5, 0, -6]),
    params: { leaf: '#559b69', bark: '#a57743', height: 4.5 },
  },
  {
    ...entity('palm-2', 'palm', [5, 0, -6]),
    params: { leaf: '#367b54', bark: '#8e6645', height: 6 },
  },
  entity('cactus-1', 'cactus', [-12, 0, 5]),
  entity('cactus-2', 'cactus', [12, 0, 5]),
  entity('rock-1', 'rock', [-8, 0, 12]),
  entity('rock-2', 'rock', [8, 0, 12]),
  {
    ...entity('camel-1', 'camel', [-5, 0, 9], 1, 'Camello 1', {
      mode: 'loop',
      route: [[-5, 0, 9], [5, 0, 9]],
      speed: 1,
    }),
    params: { coat: '#c99258', saddle: true, size: 1.1 },
  },
  {
    ...entity('camel-2', 'camel', [5, 0, 12], 1, 'Camello 2', {
      mode: 'loop',
      route: [[5, 0, 12], [-5, 0, 12]],
      speed: 1,
    }),
    params: { coat: '#b97d48', saddle: false, size: 0.9 },
  },
  {
    ...entity('human-1', 'human', [0, 0, 6], 1, 'Explorador', {
      mode: 'pingpong',
      route: [[0, 0, 6], [4, 0, 6]],
      speed: 0.8,
    }),
    params: { clothes: 'jacket', accessory: 'backpack', hair: 'hat' },
  },
]

export const desert: SceneV2 = {
  version: 2,
  name: 'Desierto dorado',
  seed: 41208,
  environment,
  entities,
  waypoints: [],
  routes: [],
  hotspots: [
    {
      id: 'hotspot-piramide',
      entityId: 'pyramid-large',
      label: 'La gran piramide',
      text: 'Piramide principal que domina el horizonte.',
    },
    {
      id: 'hotspot-oasis',
      entityId: 'pool-1',
      label: 'El oasis',
      text: 'Un remanso de agua junto a las palmeras.',
    },
    {
      id: 'hotspot-obelisco',
      entityId: 'obelisk-1',
      label: 'Obelisco',
      text: 'Hito de piedra en el cruce de las rutas.',
    },
    {
      id: 'hotspot-camello',
      entityId: 'camel-1',
      label: 'Camello del oasis',
      text: 'Descansa cerca del agua antes de seguir el camino.',
    },
  ],
}
