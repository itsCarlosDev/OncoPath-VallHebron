import type { ArchetypeModule, Quality, Shape } from './contract.ts'
import {
  boolParam,
  colorParam,
  detail,
  enumParam,
  numberParam,
  part,
  plan,
  rect,
  rng,
  shade,
  textParam,
} from './util.ts'

type AddPart = (
  id: string,
  shape: Shape,
  size: readonly [number, number, number],
  position: readonly [number, number, number],
  color: string,
  quality?: Quality,
  rotation?: readonly [number, number, number],
) => void

const paletteStyles = [
  { value: 'warm', label: 'Cálido' },
  { value: 'stone', label: 'Piedra' },
  { value: 'wood', label: 'Madera' },
  { value: 'mediterranean', label: 'Mediterráneo' },
] as const

const roofStyles = [
  { value: 'gable', label: 'A dos aguas' },
  { value: 'hip', label: 'A cuatro aguas' },
  { value: 'flat', label: 'Plano con pretil' },
  { value: 'mansard', label: 'Mansarda' },
] as const

const baseFacadeParams = [
  numberParam('width', 'Ancho', 2, 8, 0.25, 4),
  numberParam('height', 'Altura', 2, 8, 0.25, 3),
  colorParam('color', 'Color principal', '#d88e62'),
  colorParam('trim', 'Color secundario', '#f3d39b'),
  enumParam('style', 'Estilo', paletteStyles, 'warm'),
]

function buildingParams(id: 'house' | 'tower' | 'pyramid' | 'shop') {
  if (id === 'pyramid') {
    return [
      numberParam('width', 'Base', 2, 12, 0.5, 6),
      numberParam('height', 'Altura', 2, 12, 0.5, 6),
      numberParam('sides', 'Lados', 3, 8, 1, 4),
      enumParam('variant', 'Forma', [
        { value: 'smooth', label: 'Lisa' },
        { value: 'stepped', label: 'Escalonada' },
      ], 'stepped'),
      colorParam('color', 'Arenisca', '#d5a65c'),
    ] as const
  }
  if (id === 'tower') {
    return [
      numberParam('width', 'Diámetro', 2, 6, 0.25, 3),
      numberParam('height', 'Altura', 3, 12, 0.5, 7),
      colorParam('color', 'Piedra', '#c9a57e'),
      enumParam('top', 'Remate', [
        { value: 'battlements', label: 'Almenas' },
        { value: 'cone', label: 'Tejado cónico' },
      ], 'battlements'),
    ] as const
  }
  if (id === 'shop') {
    return [
      ...baseFacadeParams,
      boolParam('awning', 'Toldo a rayas', true),
      textParam('sign', 'Rótulo', 'MERCADO', 18),
    ] as const
  }
  return [
    ...baseFacadeParams,
    enumParam('roof', 'Tejado', roofStyles, 'gable'),
    boolParam('chimney', 'Chimenea', true),
    boolParam('dormer', 'Buhardilla'),
    boolParam('balcony', 'Balcón'),
    boolParam('plants', 'Jardineras', true),
    boolParam('awning', 'Toldo'),
    textParam('sign', 'Cartel', 'HOGAR', 18),
  ] as const
}

function addFacadeBase(add: AddPart, values: Record<string, unknown>, width: number,
  height: number, depth: number, color: string, trim: string): void {
  add('foundation', 'box', [width + 0.35, 0.35, depth + 0.35], [0, 0.18, 0], '#9f8066')
  add('facade', 'box', [width, height, depth], [0, height / 2 + 0.35, 0], color)
  for (let buttress = 0; buttress < 4; buttress++) {
    const x = (buttress - 1.5) * width * 0.25
    add(`facadeButtress${buttress}`, 'box', [0.16, 0.64, 0.18],
      [x, 0.38, depth / 2 + 0.08], shade(color, buttress % 2 ? 0.88 : 1.08))
  }
  add('corniceLower', 'box', [width + 0.3, 0.12, depth + 0.25],
    [0, height + 0.35, 0], shade(trim, 0.9))
  add('corniceUpper', 'box', [width + 0.24, 0.12, depth + 0.2],
    [0, height + 0.48, 0], trim, 'medium')

  const doorHeight = Math.min(1.55, height * 0.52)
  add('entry', 'box', [0.78, doorHeight, 0.11],
    [0, doorHeight / 2 + 0.35, depth / 2 + 0.07], '#644638')
  add('doorPanel', 'box', [0.62, doorHeight * 0.72, 0.035],
    [0, doorHeight * 0.41 + 0.35, depth / 2 + 0.14], '#a45f43', 'medium')
  add('doorHandle', 'sphere', [0.045, 0.045, 0.035],
    [0.22, 0.86, depth / 2 + 0.17], '#e6c779', 'medium')
  add('doorLintel', 'box', [0.98, 0.12, 0.2],
    [0, doorHeight + 0.42, depth / 2 + 0.12], trim, 'medium')
  add('stepLower', 'box', [1.2, 0.13, 0.42], [0, 0.08, depth / 2 + 0.22], '#d3b88f')
  add('stepUpper', 'box', [1.0, 0.1, 0.3], [0, 0.18, depth / 2 + 0.18], '#ead2a6', 'medium')

  if (values.roof !== undefined) {
    for (const side of [-1, 1]) {
      add(`cornerPilaster${side}`, 'box', [0.16, height * 0.72, 0.16],
        [side * (width / 2 - 0.08), height * 0.39 + 0.35, depth / 2 + 0.08], trim)
      add(`doorJamb${side}`, 'box', [0.12, doorHeight + 0.12, 0.14],
        [side * 0.43, doorHeight / 2 + 0.35, depth / 2 + 0.1], trim)
    }
    for (const side of [-1, 1]) {
      const x = side * width * 0.28
      const y = height * 0.57 + 0.35
      add(`windowTopTrim${side}`, 'box', [0.9, 0.08, 0.12],
        [x, y + 0.48, depth / 2 + 0.09], trim)
      add(`windowBaseTrim${side}`, 'box', [0.82, 0.06, 0.12],
        [x, y - 0.5, depth / 2 + 0.09], trim)
    }
    add('roofEaveFront', 'box', [width + 0.38, 0.12, 0.14],
      [0, height + 0.43, depth / 2], trim)
    add('roofEaveBack', 'box', [width + 0.38, 0.12, 0.14],
      [0, height + 0.43, -depth / 2], trim)
  }

  for (const side of [-1, 1]) {
    const x = side * width * 0.28
    const y = height * 0.57 + 0.35
    add(`window${side}`, 'box', [0.72, 0.78, 0.08], [x, y, depth / 2 + 0.05], '#5b8990')
    add(`windowFrame${side}`, 'box', [0.9, 0.1, 0.16],
      [x, y + 0.43, depth / 2 + 0.09], trim, 'medium')
    add(`windowSill${side}`, 'box', [1.0, 0.1, 0.2],
      [x, y - 0.44, depth / 2 + 0.1], trim, 'medium')
    add(`mullion${side}`, 'box', [0.06, 0.74, 0.04],
      [x, y, depth / 2 + 0.11], trim, 'medium')
    for (const shutterSide of [-1, 1]) {
      const shutterX = x + shutterSide * 0.49
      const shutterQuality = values.roof === undefined ? 'high' : 'medium'
      add(`shutter${side}_${shutterSide}`, 'box', [0.12, 0.84, 0.12],
        [shutterX, y, depth / 2 + 0.12], '#61765e', shutterQuality)
    }
  }

  for (const side of [-1, 1]) {
    const x = side * (width / 2 - 0.12)
    for (let row = 0; row < 3; row++) {
      const quality = values.roof === undefined || row > 0 ? 'high' : 'medium'
      add(`cornerStone${side}_${row}`, 'box', [0.2, 0.18, depth + 0.08],
        [x, 0.52 + row * 0.2, 0], shade(color, row % 2 ? 1.1 : 0.88), quality)
    }
  }
  addFacadeAccents(add, values, width, height, depth, color, trim)
}

function addFacadeAccents(
  add: AddPart,
  values: Record<string, unknown>,
  width: number,
  height: number,
  depth: number,
  color: string,
  trim: string,
): void {
  const bricks = [
    { x: -0.72, y: 0.62 }, { x: -0.2, y: 0.62 }, { x: 0.34, y: 0.62 },
    { x: 0.8, y: 0.62 }, { x: -0.72, y: 1.04 }, { x: 0.8, y: 1.04 },
    { x: -0.72, y: 1.46 }, { x: 0.8, y: 1.46 }, { x: -0.72, y: 1.88 },
    { x: 0.8, y: 1.88 }, { x: -0.72, y: 2.3 }, { x: 0.8, y: 2.3 },
  ]
  bricks.forEach((brick, index) => {
    const y = Math.min(height * 0.77, brick.y)
    const quality = index < 4 ? 'medium' : 'high'
    add(`brick${index}`, 'box', [0.42, 0.09, 0.035],
      [brick.x, y, depth / 2 + 0.025], shade(color, index % 2 ? 1.08 : 0.92), quality)
  })

  if (values.dormer) {
    add('dormerFace', 'box', [0.72, 0.55, 0.28], [0, height + 0.75, depth * 0.2], '#ecd3aa', 'medium')
    add('dormerWindow', 'box', [0.38, 0.28, 0.08], [0, height + 0.76, depth * 0.36], '#648a91', 'medium')
    add('dormerRoof', 'wedge', [0.95, 0.28, 0.48], [0, height + 1.12, depth * 0.2], '#984f3c', 'high')
  }
  if (values.balcony) addBalcony(add, height, depth, trim)
  if (values.roof !== undefined && values.awning) addAwning(add, width, height, depth, color)
  if (values.roof !== undefined && values.plants) addWindowPlanters(add, width, depth)
  if (typeof values.sign === 'string' && values.sign.length > 0) {
    add('signBoard', 'box', [1.2, 0.26, 0.09], [0, height + 0.05, depth / 2], '#76503a', 'medium')
    add('signInset', 'box', [1.05, 0.17, 0.025], [0, height + 0.05, depth / 2 + 0.06], trim, 'high')
  }
}

function addAwning(add: AddPart, width: number, height: number, depth: number, color: string): void {
  add('awningCanopy', 'wedge', [width * 0.72, 0.3, 0.55],
    [0, height * 0.72, depth / 2 + 0.25], '#d65d46', 'medium')
  for (let stripe = 0; stripe < 5; stripe++) {
    add(`awningStripe${stripe}`, 'box', [0.16, 0.32, 0.56],
      [(stripe - 2) * 0.2, height * 0.71, depth / 2 + 0.28],
      stripe % 2 ? '#f5dfad' : color, 'high')
  }
  for (let scallop = 0; scallop < 5; scallop++) {
    add(`awningScallop${scallop}`, 'sphere', [0.18, 0.11, 0.12],
      [(scallop - 2) * 0.19, height * 0.56, depth / 2 + 0.47],
      scallop % 2 ? '#f5dfad' : '#d65d46', 'high')
  }
}

function addWindowPlanters(add: AddPart, width: number, depth: number): void {
  for (const side of [-1, 1]) {
    const x = side * width * 0.28
    add(`flowerBox${side}`, 'box', [0.65, 0.13, 0.23], [x, 0.98, depth / 2 + 0.08], '#a85f42', 'medium')
    for (let bloom = 0; bloom < 3; bloom++) {
      add(`flower${side}_${bloom}`, 'sphere', [0.13, 0.13, 0.13],
        [x + (bloom - 1) * 0.18, 1.12, depth / 2 + 0.22],
        bloom % 2 ? '#e9c45f' : '#d97768', 'high')
    }
  }
}

function addBalcony(add: AddPart, height: number, depth: number, trim: string): void {
  add('balconyDeck', 'box', [1.3, 0.12, 0.55], [0, height * 0.58, depth / 2 + 0.3], '#8b634c', 'medium')
  add('balconyRail', 'box', [1.4, 0.08, 0.08], [0, height * 0.58 + 0.42, depth / 2 + 0.55], trim, 'medium')
  for (let post = 0; post < 5; post++) {
    add(`baluster${post}`, 'cylinder', [0.055, 0.38, 0.055],
      [(post - 2) * 0.3, height * 0.58 + 0.23, depth / 2 + 0.54], trim, 'high')
  }
}

function addRoof(
  add: AddPart,
  roof: string,
  width: number,
  height: number,
  depth: number,
  quality: Quality,
): void {
  const roofColor = '#984f3c'
  if (roof === 'flat') {
    add('roofDeck', 'box', [width + 0.5, 0.2, depth + 0.4], [0, height + 0.52, 0], '#bd7854')
    add('parapetFront', 'box', [width + 0.4, 0.35, 0.18],
      [0, height + 0.78, depth / 2], '#f0d5a4', 'medium')
    add('parapetBack', 'box', [width + 0.4, 0.35, 0.18],
      [0, height + 0.78, -depth / 2], '#f0d5a4', 'medium')
    add('parapetLeft', 'box', [0.18, 0.35, depth],
      [-width / 2, height + 0.78, 0], '#f0d5a4', 'medium')
    add('parapetRight', 'box', [0.18, 0.35, depth],
      [width / 2, height + 0.78, 0], '#f0d5a4', 'medium')
    return
  }

  const shape = roof === 'hip' ? 'pyramid' : 'prism'
  add('roofShell', shape, [width * 1.2, height * 0.35, depth * 1.2],
    [0, height + 0.58, 0], roofColor)
  for (let rafter = 0; rafter < 4; rafter++) {
    const side = rafter % 2 ? 1 : -1
    const z = rafter < 2 ? depth * 0.38 : -depth * 0.38
    add(`roofRafter${rafter}`, 'box', [0.12, height * 0.2, 0.12],
      [side * width * 0.4, height + 0.44, z], '#81503e')
  }
  if (roof === 'mansard') {
    add('mansardLower', 'wedge', [width * 1.15, height * 0.2, depth * 1.18],
      [0, height + 0.48, 0], '#b75d42', 'medium')
    add('mansardRidge', 'box', [width * 0.52, 0.18, depth * 0.26],
      [0, height + 0.88, 0], '#763f36', 'medium')
  }

  if (quality !== 'low') {
    for (let row = 0; row < 4; row++) {
      for (let tile = 0; tile < 4; tile++) {
        const x = (tile - 1.5) * width * 0.22
        const z = (row - 1.5) * depth * 0.16
        add(`roofTile${row}_${tile}`, 'box', [width * 0.19, 0.035, 0.07],
          [x, height + 0.48 + row * 0.09, z],
          shade('#bc6948', (row + tile) % 2 ? 1.08 : 0.92), row < 2 ? 'medium' : 'high')
      }
    }
  }
  if (quality === 'high') {
    for (let ridge = 0; ridge < 7; ridge++) {
      add(`ridgeCap${ridge}`, 'cylinder', [0.13, width * 0.13, 0.13],
        [0, height + 0.78, (ridge - 3) * depth * 0.1], '#d38b58', 'high',
        [Math.PI / 2, 0, 0])
    }
  }
}

function addPyramid(
  add: AddPart,
  values: Record<string, unknown>,
  context: { quality: Quality; seed: number },
  width: number,
  height: number,
  color: string,
): void {
  const depth = width
  const stepped = values.variant !== 'smooth'
  const tierCount = context.quality === 'low' ? 4 : context.quality === 'medium' ? 8 : 12

  if (stepped) {
    for (let row = 0; row < tierCount; row++) {
      const scale = 1 - row / tierCount
      const tierHeight = height / tierCount
      const centerY = tierHeight * (row + 0.5)
      add(`stepTier${row}`, 'box', [width * scale, tierHeight, depth * scale],
        [0, centerY, 0], shade(color, row % 2 ? 1.035 : 0.965))
      if (context.quality !== 'low' && row % 2 === 0) {
        for (let face = 0; face < 4; face++) {
          const z = face < 2 ? (face === 0 ? 1 : -1) * width * scale * 0.49 : 0
          const x = face >= 2 ? (face === 2 ? 1 : -1) * width * scale * 0.49 : 0
          const blockWidth = width * scale * 0.46
          add(`course${row}_${face}`, 'box', [blockWidth, 0.1, 0.1], [x, centerY, z],
            shade(color, (row + face) % 2 ? 1.1 : 0.9), 'medium', [0, face >= 2 ? Math.PI / 2 : 0, 0])
        }
      }
    }
  } else {
    add('smoothPyramid', 'pyramid', [width, height, depth], [0, height / 2, 0], color)
  }

  add('entryPortal', 'box', [width * 0.2, height * 0.27, 0.12],
    [0, height * 0.14, depth * (1 - 0.14) / 2 + 0.06], '#704a35', 'low', [-0.46, 0, 0])
  add('lintel', 'box', [width * 0.28, 0.15, 0.24],
    [0, height * 0.29, depth * (1 - 0.29) / 2 + 0.1], '#d9b475', 'medium', [-0.46, 0, 0])
  add('goldCapstone', 'pyramid', [width * 0.16, height * 0.11, depth * 0.16],
    [0, height * 0.94, 0], '#e5bf68', 'medium')

  const sides = Math.max(3, Math.min(8, Number(values.sides ?? 4)))
  for (let marker = 0; marker < sides; marker++) {
    const angle = marker * Math.PI * 2 / sides
    add(`facetMarker${marker}`, 'box', [0.08, 0.24, 0.08],
      [Math.cos(angle) * width * 0.42, 0.16, Math.sin(angle) * width * 0.42],
      '#c29554', 'low', [0, angle, 0])
  }
  add('entryStep', 'box', [width * 0.28, 0.12, 0.35],
    [0, 0.06, depth * 0.47 + 0.22], '#c5a36c')
  for (let stairBlock = 0; stairBlock < 5; stairBlock++) {
    const x = (stairBlock - 2) * width * 0.18
    add(`stairBlock${stairBlock}`, 'box', [width * 0.16, 0.12, 0.14],
      [x, 0.08, depth * 0.48 + 0.16], shade('#c5a36c', stairBlock % 2 ? 1.08 : 0.92))
  }
  add('entryBorder', 'box', [width * 0.26, height * 0.26, 0.08],
    [0, height * 0.14, depth * (1 - 0.14) / 2 + 0.13], '#b58b4f', 'low', [-0.46, 0, 0])
  for (let baseStone = 0; baseStone < 4; baseStone++) {
    const x = (baseStone % 2 ? 1 : -1) * width * 0.32
    const z = baseStone < 2 ? depth * 0.48 : -depth * 0.48
    add(`baseStone${baseStone}`, 'box', [width * 0.16, 0.16, width * 0.12],
      [x, 0.08, z], shade(color, baseStone % 2 ? 1.1 : 0.9))
  }

  if (context.quality === 'high') {
    const random = rng(context.seed)
    for (let block = 0; block < 16; block++) {
      const row = Math.floor(block / 4)
      const column = block % 4
      const y = 0.55 + row * height * 0.12
      const faceScale = Math.max(0.2, 1 - y / height)
      const faceX = (column - 1.5) * width * 0.18 * faceScale
      const faceZ = depth * faceScale / 2 + 0.012
      add(`frontBlock${block}`, 'box', [width * 0.16, 0.08, 0.035],
        [faceX, y, faceZ], shade(color, random.range(0.88, 1.12)), 'high')
    }
  }
}

function addTower(
  add: AddPart,
  values: Record<string, unknown>,
  context: { seed: number; quality: Quality },
  width: number,
  height: number,
  color: string,
): void {
  const cylindrical = context.seed % 2 === 0
  const bodyShape: Shape = cylindrical ? 'cylinder' : 'box'
  add('plinth', bodyShape, [width * 1.12, 0.5, width * 1.12], [0, 0.25, 0], shade(color, 0.8))
  add('shaft', bodyShape, [width, height, width], [0, height / 2 + 0.5, 0], color)
  add('cornice', bodyShape, [width * 1.12, 0.2, width * 1.12],
    [0, height + 0.5, 0], '#e7ca94')

  if (values.top === 'cone') {
    add('spire', 'cone', [width * 1.1, height * 0.28, width * 1.1],
      [0, height + 0.75 + height * 0.14, 0], '#8c6653')
  } else {
    for (let crenel = 0; crenel < 8; crenel++) {
      const angle = crenel * Math.PI / 4
      add(`crenel${crenel}`, 'box', [0.22, 0.32, 0.22],
        [Math.cos(angle) * width * 0.42, height + 0.73, Math.sin(angle) * width * 0.42], '#e7ca94')
    }
  }
  for (let floor = 0; floor < 4; floor++) {
    const y = 0.8 + floor * height / 4
    add(`window${floor}`, 'box', [0.35, 0.65, 0.08], [0, y, width / 2 + 0.05], '#3d6271')
    add(`windowFrame${floor}`, 'box', [0.48, 0.08, 0.12],
      [0, y + 0.34, width / 2 + 0.08], '#ead3a6', 'medium')
  }
  add('clockFace', 'cylinder', [0.48, 0.08, 0.48],
    [0, height - 0.1, width / 2 + 0.1], '#f8e5b6', 'medium', [Math.PI / 2, 0, 0])
  if (context.quality === 'high') {
    for (let brick = 0; brick < 12; brick++) {
      add(`towerStone${brick}`, 'box', [0.24, 0.1, 0.04],
        [(brick % 3 - 1) * 0.36, 0.62 + Math.floor(brick / 3) * 0.38,
          width / 2 + 0.04], shade(color, brick % 2 ? 1.08 : 0.9), 'high')
    }
  }
}

function addShop(add: AddPart, width: number, height: number, depth: number, color: string): void {
  for (let post = 0; post < 4; post++) {
    const x = (post - 1.5) * width * 0.22
    add(`awningPost${post}`, 'cylinder', [0.12, height * 0.72, 0.12],
      [x, height * 0.36, depth / 2 + 0.24], post % 2 ? '#80573e' : '#a8754d')
  }
  for (let display = 0; display < 6; display++) {
    const x = (display - 2.5) * width * 0.13
    add(`displayCrate${display}`, 'box', [width * 0.12, 0.34, 0.18],
      [x, 0.2, depth / 2 + 0.38], shade(color, display % 2 ? 0.9 : 1.08))
  }
  add('awning', 'wedge', [width * 0.72, 0.42, 0.68],
    [0, height * 0.7 + 0.35, depth / 2 + 0.28], '#d65d46', 'low')
  for (let stripe = 0; stripe < 5; stripe++) {
    add(`awningStripe${stripe}`, 'box', [0.16, 0.43, 0.7],
      [(stripe - 2) * 0.24, height * 0.7 + 0.35, depth / 2 + 0.3],
      stripe % 2 ? '#f5dfad' : '#d65d46', 'medium')
  }
  add('counter', 'box', [width * 0.65, 0.65, 0.55], [0, 0.38, depth / 2 + 0.35], '#a86e46', 'medium')
  for (let crate = 0; crate < 4; crate++) {
    add(`produce${crate}`, 'sphere', [0.18, 0.18, 0.18],
      [(crate - 1.5) * 0.22, 0.82, depth / 2 + 0.35], crate % 2 ? '#e2b54f' : '#d76c51', 'high')
  }
  if (color === '#bdad98') add('stoneLintel', 'box', [width * 0.9, 0.12, 0.18],
    [0, height * 0.75, depth / 2 + 0.32], '#e8d6b7', 'medium')
}

function createBuilding(id: 'house' | 'tower' | 'pyramid' | 'shop'): ArchetypeModule {
  const params = buildingParams(id)
  const labels = { house: 'Casa', tower: 'Torre', pyramid: 'Pirámide', shop: 'Tienda' }
  const icons = { house: '🏠', tower: '🗼', pyramid: '🔺', shop: '🏪' }

  return {
    id,
    family: 'building',
    label: labels[id],
    category: 'Edificios',
    icon: icons[id],
    params,

    footprint(values, scale) {
      const width = Number(values.width ?? 4)
      const depth = id === 'pyramid' || id === 'tower' ? width : width * 0.9
      const extension = id === 'house' ? 1.2 : 1
      return rect(width * extension, depth * extension, scale)
    },

    build(values, context) {
      const random = rng(context.seed)
      const color = String(values.color ?? '#d88e62')
      const trim = String(values.trim ?? '#f3d39b')
      const width = Number(values.width ?? 4) * random.range(0.98, 1.02)
      const height = Number(values.height ?? 3)
      const depth = id === 'pyramid' || id === 'tower' ? width : width * 0.78
      const parts = [] as ReturnType<typeof part>[]
      const add: AddPart = (name, shape, size, position, tint, minQuality = 'low', rotation) => {
        parts.push(part(name, shape, size, position, tint, { minQuality, rotation }))
      }

      if (id === 'pyramid') {
        addPyramid(add, values, context, width, height, color)
      } else if (id === 'tower') {
        addTower(add, values, context, width, height, color)
      } else {
        const isShop = id === 'shop'
        const floors = isShop ? 1 : Math.max(1, Math.round(height / 2.8))
        const facade = values.style === 'stone' ? '#bdad98'
          : values.style === 'wood' ? '#bd8557'
            : values.style === 'mediterranean' ? '#f1d8ac' : color
        const floorHeight = height / floors
        addFacadeBase(add, values, width, height, depth, facade, trim)

        if (isShop) addShop(add, width, height, depth, facade)
        else {
          addRoof(add, String(values.roof ?? 'gable'), width, height, depth, context.quality)
          if (values.chimney) {
            add('chimney', 'box', [0.38, 0.9, 0.38],
              [width * 0.31, height + 0.9, -depth * 0.25], '#98573f', 'medium')
            add('chimneyCap', 'box', [0.52, 0.12, 0.5],
              [width * 0.31, height + 1.39, -depth * 0.25], trim, 'high')
          }
          if (values.roof === 'mansard') add('roofWindow', 'box', [0.42, 0.5, 0.25],
            [0, height + 0.72, depth * 0.32], '#5b8990', 'high')
          if (floorHeight > 0) add('floorDivider', 'box', [width + 0.12, 0.08, depth + 0.1],
            [0, floorHeight + 0.35, 0], trim, 'high')
        }
      }

      if (context.quality === 'high') {
        for (let masonry = 0; masonry < 8; masonry++) {
          const row = Math.floor(masonry / 4)
          const column = masonry % 4
          const y = 0.55 + row * 0.7
          const faceScale = Math.max(0.2, 1 - y / height)
          add(`masonry${masonry}`, 'box', [0.28, 0.08, 0.03],
            [(column - 1.5) * 0.65 * faceScale, y, depth * faceScale / 2 + 0.012],
            shade(color, masonry % 2 ? 1.12 : 0.86), 'high')
        }
      }
      return plan(detail(parts, context.quality))
    },
  }
}

export const house = createBuilding('house')
export const tower = createBuilding('tower')
export const pyramid = createBuilding('pyramid')
export const shop = createBuilding('shop')
export const buildings = [house, tower, pyramid, shop] as const
