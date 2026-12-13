import type { SceneV2 } from '../types.ts'

// Intencion visual: claro de bosque con senderos, arboles, fauna y una cabana junto al estanque.
const environment: SceneV2['environment'] = {
  theme: 'Naturaleza',
  palette: {
    sky: '#b8d8ce',
    ground: '#739d63',
    accent: '#e1bd73',
    foliage: '#3d7547',
    wood: '#76543a',
    path: '#c6b88a',
  },
  ground: {
    color: '#739d63',
    patches: [
      {
        id: 'clearing',
        shape: 'circle',
        center: [0, 0],
        size: [22, 22],
        color: '#b8b080',
      },
      {
        id: 'pond-bank',
        shape: 'circle',
        center: [16, 0],
        size: [9, 9],
        color: '#6ca9a3',
      },
    ],
  },
  light: {
    ambientColor: '#e5f4dc',
    ambientIntensity: 0.7,
    sunColor: '#fff0c9',
    sunIntensity: 1.2,
    direction: [-0.4, 1, 0.2],
  },
  fog: { color: '#b8d8ce', near: 70, far: 220, density: 0.003 },
  camera: { target: [0, 0, 0], distance: 46, polar: 1.05, azimuth: 0.6 },
}

type Entity = SceneV2['entities'][number]
const entity = (
  id: string,
  archetype: string,
  position: readonly [number, number, number],
  scale = 1,
  behavior?: Entity['behavior'],
): Entity => ({
  id,
  archetype,
  name: archetype,
  description: '',
  position,
  rotationY: 0,
  scale,
  params: {},
  ...(behavior ? { behavior } : {}),
})

const treePositions = [
  [-18, -15], [-10, -18], [2, -17], [12, -15], [20, -12],
  [-20, 2], [-15, 13], [8, 17], [20, 12],
] as const
const bushPositions = [[-12, -4], [11, -5], [-8, 9], [9, 8]] as const
const rockPositions = [[-13, 5], [5, -11], [17, 8]] as const
const scattered = (
  kind: string,
  positions: readonly (readonly [number, number])[],
): Entity[] => positions.map(([x, z], index) =>
  entity(`${kind}-${index + 1}`, kind, [x, 0, z]),
)

const entities: Entity[] = [
  {
    ...entity('house-wood', 'house', [-4, 0, 0]),
    params: {
      width: 4.5,
      height: 3.5,
      style: 'wood',
      roof: 'gable',
      chimney: true,
      plants: true,
    },
  },
  ...scattered('tree', treePositions).map((tree, index) => ({
    ...tree,
    params: {
      form: ['round', 'conical', 'lush'][index % 3],
      height: 2.5 + (index % 4),
    },
  })),
  ...scattered('bush', bushPositions),
  ...scattered('rock', rockPositions),
  entity('pool-1', 'pool', [16, 0, 0], 1.3),
  {
    ...entity('deer-1', 'deer', [0, 0, -8], 1, {
      mode: 'loop',
      route: [[0, 0, -8], [5, 0, -8]],
      speed: 1,
    }),
    params: { coat: '#a7663e', antlers: true, size: 1.1 },
  },
  {
    ...entity('deer-2', 'deer', [1, 0, 8], 1, {
      mode: 'pingpong',
      route: [[1, 0, 8], [5, 0, 11]],
      speed: 0.8,
    }),
    params: { coat: '#8f593c', antlers: false, size: 0.9 },
  },
  {
    ...entity('bird-1', 'bird', [8, 3, 0], 1, {
      mode: 'loop',
      route: [[8, 3, 0], [12, 3, 3]],
      speed: 1.5,
    }),
    params: { feathers: '#d88a3d', belly: '#f4dda5' },
  },
  entity('human-1', 'human', [-1, 0, 11], 1, {
    mode: 'loop',
    route: [[-1, 0, 11], [3, 0, 13]],
    speed: 0.8,
  }),
]

export const nature: SceneV2 = {
  version: 2,
  name: 'Sendero natural',
  seed: 7319,
  environment,
  entities,
  waypoints: [],
  routes: [],
  hotspots: [
    {
      id: 'hotspot-cabana',
      entityId: 'house-wood',
      label: 'Cabana del claro',
      text: 'Refugio de madera junto al sendero.',
    },
    {
      id: 'hotspot-estanque',
      entityId: 'pool-1',
      label: 'Estanque',
      text: 'Agua tranquila en el borde del bosque.',
    },
    {
      id: 'hotspot-ciervos',
      entityId: 'deer-1',
      label: 'Claro de los ciervos',
      text: 'Los ciervos recorren el claro entre los arboles.',
    },
    {
      id: 'hotspot-aves',
      entityId: 'bird-1',
      label: 'Vuelo de las aves',
      text: 'Las aves sobrevuelan el camino del bosque.',
    },
  ],
}
