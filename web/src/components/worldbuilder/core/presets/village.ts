import type { SceneV2 } from '../types.ts'

// Intencion visual: plaza mediterranea compacta con fuente como foco y viviendas en los bordes.
const environment: SceneV2['environment'] = {
  theme: 'Pueblo',
  palette: {
    sky: '#a8d7e8',
    ground: '#8eb873',
    accent: '#e58a52',
    foliage: '#46794e',
    wood: '#80583b',
    path: '#d9c39a',
  },
  ground: {
    color: '#8eb873',
    patches: [{
      id: 'plaza',
      shape: 'circle',
      center: [0, 0],
      size: [18, 18],
      color: '#d9c39a',
    }],
  },
  light: {
    ambientColor: '#ffffff',
    ambientIntensity: 0.7,
    sunColor: '#fff0d6',
    sunIntensity: 1.4,
    direction: [-0.5, 1, 0.3],
  },
  fog: { color: '#a8d7e8', near: 80, far: 250, density: 0.002 },
  camera: { target: [0, 0, 0], distance: 42, polar: 1, azimuth: 0.8 },
}

type Entity = SceneV2['entities'][number]
const walkingBehavior = (
  from: readonly [number, number, number],
  to: readonly [number, number, number],
): NonNullable<Entity['behavior']> => ({
  mode: 'loop',
  route: [from, to],
  speed: 1,
})

const entity = (
  id: string,
  archetype: string,
  position: readonly [number, number, number],
  name = archetype,
  behavior?: Entity['behavior'],
): Entity => ({
  id,
  archetype,
  name,
  description: '',
  position,
  rotationY: 0,
  scale: 1,
  params: {},
  ...(behavior ? { behavior } : {}),
})

const entities: Entity[] = [
  {
    ...entity('house-1', 'house', [-14, 0, -14], 'Casa del norte'),
    params: {
      width: 4.5,
      height: 3.5,
      style: 'warm',
      roof: 'gable',
      chimney: true,
      plants: true,
    },
  },
  {
    ...entity('house-2', 'house', [14, 0, -14], 'Casa del este'),
    params: {
      width: 5,
      height: 4,
      style: 'stone',
      roof: 'hip',
      balcony: true,
      dormer: true,
    },
  },
  {
    ...entity('house-3', 'house', [-14, 0, 14], 'Casa del oeste'),
    params: {
      width: 4,
      height: 3,
      style: 'mediterranean',
      roof: 'mansard',
      plants: true,
      awning: true,
    },
  },
  {
    ...entity('shop-1', 'shop', [14, 0, 14], 'Tienda'),
    params: {
      width: 5,
      height: 3.5,
      style: 'warm',
      awning: true,
      sign: 'PANADERIA',
    },
  },
  {
    ...entity('tower-1', 'tower', [0, 0, 19], 'Torre'),
    params: { width: 3.5, height: 9, top: 'cone' },
  },
  entity('fountain-1', 'fountain', [0, 0, 0], 'Fuente central'),
  {
    ...entity('tree-1', 'tree', [-9, 0, 7]),
    params: { form: 'round', height: 3.5 },
  },
  {
    ...entity('tree-2', 'tree', [9, 0, 7]),
    params: { form: 'conical', height: 4 },
  },
  {
    ...entity('tree-3', 'tree', [-9, 0, -7]),
    params: { form: 'lush', height: 4.5 },
  },
  {
    ...entity('tree-4', 'tree', [9, 0, -7]),
    params: { form: 'round', height: 3 },
  },
  entity('bench-1', 'bench', [-4, 0, 4]),
  entity('bench-2', 'bench', [4, 0, 4]),
  entity('lamp-1', 'lamp', [-6, 0, 0]),
  entity('lamp-2', 'lamp', [6, 0, 0]),
  entity('planter-1', 'planter', [0, 0, 6]),
  entity('planter-2', 'planter', [0, 0, -6]),
  entity(
    'human-1',
    'human',
    [-3, 0, -10],
    'Vecino 1',
    walkingBehavior([-3, 0, -10], [3, 0, -10]),
  ),
  entity(
    'human-2',
    'human',
    [-3, 0, 10],
    'Vecina 2',
    walkingBehavior([-3, 0, 10], [3, 0, 10]),
  ),
  entity(
    'human-3',
    'human',
    [-10, 0, 0],
    'Vecino 3',
    walkingBehavior([-10, 0, -3], [-10, 0, 3]),
  ),
]

const waypoints: SceneV2['waypoints'] = entities.flatMap((person) =>
  (person.behavior?.route ?? []).map((point, index) => ({
    id: `${person.id}-wp${index + 1}`,
    position: point as readonly [number, number, number],
  })),
)

for (const person of entities) {
  if (!person.behavior) continue
  person.behavior.route = person.behavior.route.map((_, index) =>
    `${person.id}-wp${index + 1}`,
  )
}

export const village: SceneV2 = {
  version: 2,
  name: 'Pueblo',
  seed: 20260,
  environment,
  entities,
  waypoints,
  routes: [],
  hotspots: [
    {
      id: 'hotspot-fuente',
      entityId: 'fountain-1',
      label: 'La fuente',
      text: 'Punto de encuentro en el centro de la plaza.',
    },
    {
      id: 'hotspot-torre',
      entityId: 'tower-1',
      label: 'Torre del pueblo',
      text: 'La torre marca el perfil de las casas del pueblo.',
    },
    {
      id: 'hotspot-tienda',
      entityId: 'shop-1',
      label: 'La tienda',
      text: 'Pequeño comercio abierto a la plaza.',
    },
    {
      id: 'hotspot-casa',
      entityId: 'house-1',
      label: 'Casa del norte',
      text: 'Una de las viviendas que rodean la plaza.',
    },
  ],
}
