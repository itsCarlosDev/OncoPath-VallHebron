import type { ArchetypeModule, Quality, Shape } from './contract.ts'
import {
  colorParam,
  detail,
  enumParam,
  numberParam,
  part,
  plan,
  rng,
} from './util.ts'

type PlantId = 'tree' | 'palm' | 'cactus' | 'bush'
type AddPlantPart = (
  id: string,
  shape: Shape,
  size: readonly [number, number, number],
  position: readonly [number, number, number],
  color: string,
  quality?: Quality,
  material?: 'foliage',
) => void

const labels: Record<PlantId, string> = {
  tree: 'Árbol',
  palm: 'Palmera',
  cactus: 'Cactus',
  bush: 'Arbusto',
}

const icons: Record<PlantId, string> = {
  tree: '🌳',
  palm: '🌴',
  cactus: '🌵',
  bush: '🌿',
}

function plantParams(id: PlantId) {
  if (id === 'tree') {
    return [
      colorParam('leaf', 'Follaje', '#5c8d59'),
      colorParam('bark', 'Tronco', '#8b6245'),
      enumParam('form', 'Forma', [
        { value: 'round', label: 'Redonda' },
        { value: 'conical', label: 'Cónica' },
        { value: 'lush', label: 'Frondosa' },
      ]),
      numberParam('height', 'Altura', 1.5, 6, 0.25, 3.5),
    ] as const
  }
  if (id === 'palm') {
    return [
      colorParam('leaf', 'Palmas', '#4c966b'),
      colorParam('bark', 'Tronco', '#a57849'),
      numberParam('height', 'Altura', 2, 7, 0.25, 4),
    ] as const
  }
  if (id === 'cactus') {
    return [
      colorParam('leaf', 'Verde', '#4f9368'),
      numberParam('height', 'Altura', 1, 4, 0.25, 2.5),
    ] as const
  }
  return [
    colorParam('leaf', 'Follaje', '#688b55'),
    numberParam('size', 'Tamaño', 0.6, 2.5, 0.1, 1.2),
  ] as const
}

function makePlant(id: PlantId): ArchetypeModule {
  const params = plantParams(id)
  return {
    id,
    family: 'plant',
    label: labels[id],
    category: 'Vegetación',
    icon: icons[id],
    params,

    footprint(values, scale) {
      const size = Number(values.height ?? values.size ?? 3)
      const radius = id === 'tree' ? size * 0.22
        : id === 'palm' ? size * 0.12
          : id === 'cactus' ? size * 0.19 : size * 0.4
      return { kind: 'circle', r: radius * scale }
    },

    build(values, context) {
      const random = rng(context.seed)
      const leaf = String(values.leaf ?? '#5c8d59')
      const bark = String(values.bark ?? '#8b6245')
      const height = Number(values.height ?? values.size ?? 3) * random.range(0.91, 1.09)
      const parts = [] as ReturnType<typeof part>[]
      const add: AddPlantPart = (name, shape, size, position, tint, minQuality = 'low', material) => {
        parts.push(part(name, shape, size, position, tint, { minQuality, material }))
      }

      if (id === 'tree') buildTree(add, values, context.quality, random, leaf, bark, height)
      else if (id === 'palm') buildPalm(add, context.quality, leaf, bark, height)
      else if (id === 'cactus') buildCactus(add, context.quality, random, leaf, height)
      else buildBush(add, context.quality, random, leaf, Number(values.size ?? 1.2))

      return plan(detail(parts, context.quality))
    },
  }
}

function buildTree(
  add: AddPlantPart,
  values: Readonly<Record<string, unknown>>,
  quality: Quality,
  random: ReturnType<typeof rng>,
  leaf: string,
  bark: string,
  height: number,
): void {
  const trunk = height * 0.42
  add('trunk', 'cylinder', [height * 0.13, trunk, height * 0.13], [0, trunk / 2, 0], bark)
  for (let root = 0; root < 6; root++) {
    const angle = root * Math.PI / 3
    add(`root${root}`, 'cone', [0.12, 0.4, 0.12],
      [Math.cos(angle) * 0.18, 0.16, Math.sin(angle) * 0.18], bark, 'medium')
  }
  for (let groove = 0; groove < 4; groove++) {
    add(`barkGroove${groove}`, 'box', [0.035, trunk * 0.72, 0.035],
      [Math.cos(groove * Math.PI / 2) * height * 0.07, trunk * 0.52,
        Math.sin(groove * Math.PI / 2) * height * 0.07], '#6e4e3c', 'high')
  }

  const form = String(values.form ?? 'round')
  if (form === 'conical') {
    const layers = quality === 'low' ? 3 : quality === 'medium' ? 4 : 6
    for (let layer = 0; layer < layers; layer++) {
      const crown = height * (0.75 - layer * 0.1)
      add(`bough${layer}`, 'cone', [crown, height * 0.42, crown],
        [0, trunk + layer * height * 0.16, 0], layer % 2 ? '#6d9d62' : leaf, 'low', 'foliage')
    }
  } else {
    const count = form === 'lush' ? quality === 'high' ? 9 : quality === 'medium' ? 6 : 4
      : quality === 'high' ? 6 : quality === 'medium' ? 4 : 4
    for (let crown = 0; crown < count; crown++) {
      const angle = crown * 2.4 + random.range(-0.2, 0.2)
      const radius = form === 'lush' ? height * 0.2 : height * 0.14
      const size = height * (form === 'lush' ? 0.38 : 0.44)
      add(`crown${crown}`, 'sphere', [size, size * 0.95, size],
        [Math.cos(angle) * radius, trunk + height * (0.16 + random.next() * 0.04),
          Math.sin(angle) * radius], crown % 2 ? leaf : '#65965c', 'low', 'foliage')
    }
  }
  if (quality === 'high') {
    for (let fruit = 0; fruit < 5; fruit++) {
      add(`fruit${fruit}`, 'sphere', [0.12, 0.12, 0.12],
        [Math.cos(fruit * 1.6) * 0.42, trunk + 0.5 + fruit % 2 * 0.2,
          Math.sin(fruit * 1.6) * 0.42], '#dda94e', 'high')
    }
  }
}

function buildPalm(
  add: AddPlantPart,
  quality: Quality,
  leaf: string,
  bark: string,
  height: number,
): void {
  const trunk = height * 0.7
  add('trunk', 'cylinder', [0.28, trunk, 0.28], [0, trunk / 2, 0], bark)
  for (let ring = 0; ring < 5; ring++) {
    add(`trunkRing${ring}`, 'torus', [0.3, 0.025, 0.3],
      [0, 0.5 + ring * trunk / 6, 0], '#c3915d', 'high')
  }
  const fronds = quality === 'high' ? 10 : 8
  for (let frond = 0; frond < fronds; frond++) {
    const angle = frond * Math.PI * 2 / fronds
    const x = Math.cos(angle) * 0.29
    const z = Math.sin(angle) * 0.29
    add(`frond${frond}`, 'cone', [0.3, height * 0.42, 0.3],
      [x, trunk + 0.1, z], frond % 2 ? leaf : '#68a678', 'low', 'foliage')
    const tipQuality = frond % 2 ? 'high' : 'medium'
    add(`frondTip${frond}`, 'box', [0.13, 0.12, 0.55],
      [x * 1.05, trunk - 0.06, z * 1.05], leaf, tipQuality, 'foliage')
  }
  for (let coconut = 0; coconut < 3; coconut++) {
    const angle = coconut * 2.1
    add(`coconut${coconut}`, 'sphere', [0.24, 0.24, 0.24],
      [Math.cos(angle) * 0.16, trunk - 0.12, Math.sin(angle) * 0.16], '#9c7046', 'medium')
  }
  if (quality === 'high') {
    for (let seedpod = 0; seedpod < 4; seedpod++) {
      add(`seedpod${seedpod}`, 'sphere', [0.1, 0.14, 0.1],
        [Math.cos(seedpod * 1.5) * 0.1, trunk + 0.04, Math.sin(seedpod * 1.5) * 0.1],
        '#d8a958', 'high')
    }
  }
}

function buildCactus(
  add: AddPlantPart,
  quality: Quality,
  random: ReturnType<typeof rng>,
  leaf: string,
  height: number,
): void {
  add('body', 'cylinder', [0.48, height, 0.48], [0, height / 2, 0], leaf)
  const arms = 1 + random.int(0, 2)
  for (let arm = 0; arm < arms; arm++) {
    const side = arm % 2 ? -1 : 1
    const y = height * (0.3 + random.next() * 0.38)
    add(`arm${arm}`, 'cylinder', [0.24, height * 0.38, 0.24], [side * 0.38, y, 0], leaf)
    add(`armTip${arm}`, 'cylinder', [0.22, height * 0.22, 0.22],
      [side * 0.6, y + height * 0.16, 0], leaf, 'medium')
  }
  const spines = quality === 'low' ? 3 : quality === 'medium' ? 8 : 14
  const spineQuality = quality === 'low' ? 'low' : 'medium'
  for (let spine = 0; spine < spines; spine++) {
    const angle = spine * 2.4
    add(`spine${spine}`, 'cone', [0.035, 0.14, 0.035],
      [Math.cos(angle) * 0.24, height * (0.15 + spine % 5 * 0.14), Math.sin(angle) * 0.24],
      '#e9d8ae', spineQuality)
  }
  if (quality === 'high') {
    for (let bloom = 0; bloom < 5; bloom++) {
      add(`cactusBloom${bloom}`, 'sphere', [0.14, 0.12, 0.14],
        [Math.cos(bloom * 1.2) * 0.25, height * 0.82, Math.sin(bloom * 1.2) * 0.25],
        bloom % 2 ? '#f3cc76' : '#e78d78', 'high')
    }
  }
}

function buildBush(
  add: AddPlantPart,
  quality: Quality,
  random: ReturnType<typeof rng>,
  leaf: string,
  size: number,
): void {
  const count = quality === 'low' ? 5 : quality === 'medium' ? 8 : 9
  for (let clump = 0; clump < count; clump++) {
    const angle = clump * 2.4 + random.range(-0.2, 0.2)
    const radius = size * 0.23
    const tint = clump % 2 ? leaf : '#74945d'
    add(`clump${clump}`, 'sphere', [size * 0.58, size * 0.52, size * 0.58],
      [Math.cos(angle) * radius, size * (0.22 + random.next() * 0.08), Math.sin(angle) * radius],
      tint, 'low', 'foliage')
  }
  if (quality === 'high') {
    for (let berry = 0; berry < 6; berry++) {
      const angle = berry * Math.PI / 3
      add(`berry${berry}`, 'sphere', [0.08, 0.08, 0.08],
        [Math.cos(angle) * size * 0.3, size * 0.52, Math.sin(angle) * size * 0.3],
        '#cc7355', 'high')
    }
  }
}

export const plants: readonly ArchetypeModule[] = ['tree', 'palm', 'cactus', 'bush']
  .map((id) => makePlant(id as PlantId))
