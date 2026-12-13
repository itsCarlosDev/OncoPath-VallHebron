import type { ArchetypeModule, Quality, Shape } from './contract.ts'
import {
  boolParam,
  colorParam,
  detail,
  numberParam,
  part,
  plan,
  rect,
  rng,
  textParam,
} from './util.ts'

type PropId = 'bench' | 'lamp' | 'planter' | 'fence' | 'sign' | 'stall'
  | 'fountain' | 'obelisk' | 'rock' | 'pool'

type AddPart = (
  id: string,
  shape: Shape,
  size: readonly [number, number, number],
  position: readonly [number, number, number],
  color: string,
  quality?: Quality,
  material?: 'emissive' | 'glass' | 'foliage',
) => void

const propColors: Record<PropId, string> = {
  bench: '#9b6847',
  lamp: '#4b5154',
  planter: '#be7558',
  fence: '#ac8157',
  sign: '#8d5139',
  stall: '#c7614d',
  fountain: '#7babb0',
  obelisk: '#c29a65',
  rock: '#958d80',
  pool: '#54aeb0',
}

const labels: Record<PropId, string> = {
  bench: 'Banco',
  lamp: 'Farola',
  planter: 'Jardinera floral',
  fence: 'Valla',
  sign: 'Cartel',
  stall: 'Puesto',
  fountain: 'Fuente',
  obelisk: 'Obelisco',
  rock: 'Roca',
  pool: 'Estanque',
}

const icons: Record<PropId, string> = {
  bench: '🪑',
  lamp: '🏮',
  planter: '🪴',
  fence: '🪵',
  sign: '🪧',
  stall: '⛺',
  fountain: '⛲',
  obelisk: '🗿',
  rock: '🪨',
  pool: '💧',
}

function propParams(id: PropId) {
  const params = [
    colorParam('color', 'Color principal', propColors[id]),
    colorParam('accent', 'Color secundario', '#f1d28f'),
    numberParam('size', 'Tamaño', 0.5, 2, 0.1, 1),
  ]
  if (id === 'sign') params.push(textParam('text', 'Texto', 'PLAZA', 20))
  if (id === 'fence') params.push(numberParam('length', 'Tramo', 1, 5, 0.25, 2))
  if (id === 'planter') params.push(boolParam('flowers', 'Flores', true))
  return params
}

function propFootprint(id: PropId, values: Readonly<Record<string, unknown>>, scale: number) {
  const size = Number(values.size ?? 1) * scale
  if (id === 'rock' || id === 'lamp' || id === 'obelisk') {
    return { kind: 'circle' as const, r: (id === 'rock' ? 0.3 : 0.22) * size }
  }
  if (id === 'pool') return { kind: 'circle' as const, r: 0.8 * size }
  const width = id === 'fence' ? Number(values.length ?? 2) : id === 'bench' || id === 'stall' ? 1.8 : 1
  const depth = id === 'fence' ? 0.22 : id === 'bench' || id === 'stall' ? 0.6 : 1
  return rect(width * size, depth * size, 1)
}

function makeProp(id: PropId): ArchetypeModule {
  const params = propParams(id)
  return {
    id,
    family: 'prop',
    label: labels[id],
    category: id === 'sign' || id === 'stall' ? 'Decoración' : 'Mobiliario',
    icon: icons[id],
    params,
    footprint: (values, scale) => propFootprint(id, values, scale),

    build(values, context) {
      const random = rng(context.seed)
      const color = String(values.color ?? propColors[id])
      const accent = String(values.accent ?? '#f1d28f')
      const scale = Number(values.size ?? 1) * random.range(0.95, 1.05)
      const parts = [] as ReturnType<typeof part>[]
      const add: AddPart = (name, shape, size, position, tint, minQuality = 'low', material) => {
        const scaledSize = size.map((value) => value * scale) as unknown as readonly [number, number, number]
        const scaledPosition = position.map((value) => value * scale) as unknown as readonly [number, number, number]
        parts.push(part(name, shape, scaledSize, scaledPosition, tint, { minQuality, material }))
      }

      if (id === 'bench') buildBench(add, color, accent, context.quality)
      else if (id === 'lamp') buildLamp(add, color, accent, context.quality)
      else if (id === 'planter') buildPlanter(add, color, values.flowers !== false, random, context.quality)
      else if (id === 'fence') buildFence(add, color, accent, Number(values.length ?? 2), context.quality)
      else if (id === 'sign') {
        buildSign(add, color, accent, String(values.text ?? ''), context.quality)
      }
      else if (id === 'stall') buildStall(add, color, context.quality)
      else if (id === 'fountain') buildFountain(add, color, accent, context.quality)
      else if (id === 'obelisk') buildObelisk(add, color, accent, context.quality)
      else if (id === 'rock') buildRock(add, color, accent, context.quality)
      else buildPool(add, color, context.quality)

      return plan(detail(parts, context.quality))
    },
  }
}

function buildBench(add: AddPart, color: string, accent: string, quality: Quality): void {
  for (const [index, x] of [-0.35, 0.35].entries()) {
    const side = index === 0 ? 'L' : 'R'
    add(`leg${side}`, 'box', [0.12, 0.5, 0.12], [x, 0.25, 0], '#554536')
    add(`backPost${side}`, 'box', [0.12, 0.95, 0.12], [x, 0.58, -0.28], '#554536', 'medium')
  }
  for (let slat = 0; slat < 3; slat++) {
    add(`seatSlat${slat}`, 'box', [0.62, 0.09, 1.7], [(slat - 1) * 0.14, 0.53, 0], color)
  }
  for (let slat = 0; slat < 2; slat++) {
    add(`backSlat${slat}`, 'box', [0.72, 0.18, 0.12], [0, 0.72 + slat * 0.2, -0.35], color, 'medium')
  }
  if (quality === 'high') {
    for (let bolt = 0; bolt < 8; bolt++) {
      add(`bolt${bolt}`, 'sphere', [0.04, 0.04, 0.04],
        [bolt % 2 ? 0.35 : -0.35, 0.55 + Math.floor(bolt / 2) * 0.14, -0.2], accent, 'high')
    }
    for (const [index, x] of [-0.37, 0.37].entries()) {
      const side = index === 0 ? 'L' : 'R'
      add(`endCap${side}`, 'sphere', [0.11, 0.11, 0.11], [x, 0.53, 0.7], accent, 'high')
    }
  }
}

function buildLamp(add: AddPart, color: string, accent: string, quality: Quality): void {
  add('foot', 'cylinder', [0.55, 0.22, 0.55], [0, 0.11, 0], color)
  add('post', 'cylinder', [0.16, 2.2, 0.16], [0, 1.25, 0], color)
  add('cap', 'cone', [0.65, 0.3, 0.65], [0, 2.55, 0], accent)
  add('lantern', 'box', [0.48, 0.58, 0.48], [0, 2.18, 0], '#f6d68e', 'low', 'emissive')
  for (const side of [-1, 1]) {
    add(`brace${side}`, 'cylinder', [0.08, 0.24, 0.08], [side * 0.3, 2.08, 0], color, 'medium')
  }
  if (quality === 'high') {
    for (const side of [-1, 1]) {
      add(`glassPanel${side}`, 'box', [0.03, 0.4, 0.34], [side * 0.24, 2.18, 0], '#fff1c8', 'high', 'glass')
      add(`postBolt${side}`, 'sphere', [0.07, 0.07, 0.07], [side * 0.12, 1.95, 0.11], accent, 'high')
    }
    add('lightCore', 'sphere', [0.24, 0.3, 0.24], [0, 2.18, 0], '#fff4bb', 'high', 'emissive')
  }
}

function buildPlanter(
  add: AddPart,
  color: string,
  flowers: boolean,
  random: ReturnType<typeof rng>,
  quality: Quality,
): void {
  add('pot', 'cylinder', [0.95, 0.58, 0.95], [0, 0.29, 0], color)
  add('soil', 'cylinder', [0.78, 0.08, 0.78], [0, 0.61, 0], '#634b36', 'medium')
  const count = quality === 'low' ? 2 : quality === 'medium' ? 5 : 8
  for (let stem = 0; stem < count; stem++) {
    const x = (stem - (count - 1) / 2) * 0.14
    const z = (random.next() - 0.5) * 0.36
    add(`leaf${stem}`, 'cone', [0.24, 0.7 + random.next() * 0.3, 0.24],
      [x, 0.9, z], stem % 2 ? '#578256' : '#71985d', 'low', 'foliage')
    if (flowers && quality !== 'low') {
      add(`flower${stem}`, 'sphere', [0.16, 0.16, 0.16], [x, 1.23, z],
        ['#e07b61', '#e9c96e', '#d58ca9'][stem % 3], 'medium')
    }
    if (flowers && quality === 'high') {
      add(`flowerCenter${stem}`, 'sphere', [0.06, 0.06, 0.06], [x, 1.25, z + 0.04], '#f8e7b1', 'high')
    }
  }
}

function buildFence(
  add: AddPart,
  color: string,
  accent: string,
  length: number,
  quality: Quality,
): void {
  const count = Math.ceil(length * 2)
  add('railTop', 'box', [0.12, 0.13, length], [0, 0.8, 0], color)
  add('railBottom', 'box', [0.12, 0.12, length], [0, 0.3, 0], color)
  for (let picket = 0; picket <= count; picket++) {
    const z = (picket / count - 0.5) * length
    const minQuality = picket % 2 ? 'medium' : 'low'
    add(`picket${picket}`, 'box', [0.15, 0.9, 0.13], [0, 0.45, z], accent, minQuality)
    if (quality === 'high') {
      add(`picketCap${picket}`, 'cone', [0.18, 0.15, 0.18], [0, 0.98, z], accent, 'high')
    }
  }
}

function buildSign(
  add: AddPart,
  color: string,
  accent: string,
  text: string,
  quality: Quality,
): void {
  add('post', 'cylinder', [0.14, 1.6, 0.14], [0, 0.8, 0], color)
  add('board', 'box', [1.5, 0.65, 0.14], [0, 1.5, 0.08], accent)
  add('boardInset', 'box', [1.3, 0.46, 0.035], [0, 1.5, 0.17], color, 'medium')
  if (quality !== 'low') {
    for (let letter = 0; letter < 5; letter++) {
      add(`glyphMark${letter}`, 'box', [0.1, 0.26, 0.04],
        [(letter - 2) * 0.21, 1.5, 0.2], '#f6e7c0', 'medium')
    }
  }
  if (quality === 'high') {
    for (const [index, x] of [-0.56, 0.56].entries()) {
      const side = index === 0 ? 'L' : 'R'
      add(`nail${side}`, 'sphere', [0.05, 0.05, 0.035], [x, 1.72, 0.2], '#e6c779', 'high')
    }
    const glyphs = text.toUpperCase().slice(0, 6)
    glyphs.split('').forEach((letter, index) => {
      const bits = letter.charCodeAt(0)
      for (let stroke = 0; stroke < 3; stroke++) {
        if ((bits & (1 << stroke)) === 0) continue
        add(`letter${index}Stroke${stroke}`, 'box', [0.035, 0.16, 0.035],
          [(index - (glyphs.length - 1) / 2) * 0.17 + (stroke - 1) * 0.025,
            1.5 + (stroke - 1) * 0.08, 0.21], '#fff2cf', 'high')
      }
    })
  }
}

function buildStall(add: AddPart, color: string, quality: Quality): void {
  add('counter', 'box', [1.9, 0.72, 1], [0, 0.36, 0], color)
  add('canopy', 'prism', [2.2, 0.3, 1.35], [0, 1.65, 0], '#e1b96e')
  for (let stripe = 0; stripe < 6; stripe++) {
    add(`stripe${stripe}`, 'box', [0.28, 0.38, 1.3], [(stripe - 2.5) * 0.31, 1.48, 0],
      stripe % 2 ? '#f5dda8' : color, 'medium')
  }
  for (const [index, x] of [-0.8, 0.8].entries()) {
    const side = index === 0 ? 'L' : 'R'
    add(`post${side}`, 'cylinder', [0.09, 1.5, 0.09], [x, 0.95, -0.4], '#684a38')
  }
  add('goods', 'sphere', [0.5, 0.35, 0.48], [0, 0.93, 0.1], '#db9a48', 'medium')
  if (quality === 'high') {
    for (let basket = 0; basket < 6; basket++) {
      add(`marketItem${basket}`, 'sphere', [0.16, 0.14, 0.16],
        [(basket - 2.5) * 0.2, 0.97, 0.16], basket % 2 ? '#e68a4e' : '#719358', 'high')
    }
  }
}

function buildFountain(add: AddPart, color: string, accent: string, quality: Quality): void {
  add('basin', 'cylinder', [2, 0.35, 2], [0, 0.18, 0], '#a7b6ad')
  add('rim', 'torus', [2.1, 0.16, 2.1], [0, 0.36, 0], accent)
  add('water', 'cylinder', [1.7, 0.08, 1.7], [0, 0.35, 0], '#53b9c5', 'low', 'glass')
  add('column', 'cylinder', [0.42, 0.72, 0.42], [0, 0.7, 0], color)
  add('bowl', 'cone', [0.92, 0.3, 0.92], [0, 1.18, 0], accent)
  add('jet', 'cylinder', [0.1, 0.46, 0.1], [0, 1.47, 0], '#7bd5d4', 'medium', 'glass')
  if (quality !== 'low') {
    for (let stream = 0; stream < 4; stream++) {
      const angle = stream * Math.PI / 2
      add(`waterSpout${stream}`, 'cylinder', [0.06, 0.32, 0.06],
        [Math.cos(angle) * 0.35, 1.42, Math.sin(angle) * 0.35], '#89d9d5', 'medium', 'glass')
    }
  }
  if (quality === 'high') {
    for (let ripple = 0; ripple < 4; ripple++) {
      add(`ripple${ripple}`, 'torus', [0.36 + ripple * 0.16, 0.025, 0.36 + ripple * 0.16],
        [0, 1.3, 0], '#a5eeee', 'high', 'glass')
    }
  }
}

function buildObelisk(add: AddPart, color: string, accent: string, quality: Quality): void {
  add('baseLower', 'box', [1.05, 0.24, 1.05], [0, 0.12, 0], '#876a4c')
  add('baseUpper', 'box', [0.82, 0.22, 0.82], [0, 0.35, 0], '#a88459', 'medium')
  add('shaft', 'prism', [0.58, 2.2, 0.58], [0, 1.55, 0], color)
  add('tip', 'pyramid', [0.58, 0.65, 0.58], [0, 2.97, 0], accent)
  add('goldFinial', 'sphere', [0.16, 0.2, 0.16], [0, 3.35, 0], '#edca69', 'medium')
  add('inlay', 'box', [0.06, 1.5, 0.03], [0, 1.5, 0.3], '#e5c97d', 'medium')
  if (quality === 'high') {
    for (let band = 0; band < 5; band++) {
      add(`engraving${band}`, 'box', [0.18, 0.045, 0.035],
        [0, 0.9 + band * 0.25, 0.31], '#f3d895', 'high')
    }
  }
}

function buildRock(add: AddPart, color: string, accent: string, quality: Quality): void {
  add('stone', 'sphere', [0.95, 0.7, 0.8], [0, 0.34, 0], color)
  add('stoneBaseL', 'sphere', [0.46, 0.28, 0.42], [-0.38, 0.16, 0.1], color)
  add('stoneBaseR', 'sphere', [0.4, 0.25, 0.35], [0.4, 0.14, -0.15], accent)
  if (quality !== 'low') {
    add('facetA', 'wedge', [0.5, 0.4, 0.6], [0.24, 0.45, 0.05], accent, 'medium')
  }
  if (quality === 'high') {
    add('stoneSmallA', 'sphere', [0.42, 0.32, 0.38], [-0.45, 0.2, 0.16], color, 'high')
    add('stoneSmallB', 'sphere', [0.36, 0.28, 0.32], [0.43, 0.16, -0.18], accent, 'high')
    add('moss', 'sphere', [0.35, 0.12, 0.4], [-0.18, 0.64, -0.08], '#67815b', 'high', 'foliage')
  }
}

function buildPool(add: AddPart, color: string, quality: Quality): void {
  add('shore', 'cylinder', [2.1, 0.2, 2.1], [0, 0.1, 0], '#d6bd87')
  add('water', 'cylinder', [1.8, 0.08, 1.8], [0, 0.18, 0], color, 'low', 'glass')
  for (let stone = 0; stone < 3; stone++) {
    const angle = stone * 2.1
    add(`shoreStone${stone}`, 'sphere', [0.25, 0.12, 0.2],
      [Math.cos(angle) * 0.92, 0.16, Math.sin(angle) * 0.92],
      stone % 2 ? '#c9a77b' : '#bda17a')
  }
  if (quality !== 'low') {
    for (let ripple = 0; ripple < 3; ripple++) {
      add(`waterRing${ripple}`, 'torus', [0.55 + ripple * 0.28, 0.025, 0.55 + ripple * 0.28],
        [0, 0.23, 0], '#8fe0db', 'medium', 'glass')
    }
  }
  const count = quality === 'low' ? 1 : quality === 'medium' ? 4 : 7
  for (let lily = 0; lily < count; lily++) {
    const angle = lily * Math.PI * 2 / count
    const x = Math.cos(angle) * 0.48
    const z = Math.sin(angle) * 0.48
    add(`lily${lily}`, 'cylinder', [0.34, 0.035, 0.32], [x, 0.24, z], '#668c56', 'medium', 'foliage')
    if (quality === 'high') {
      add(`lilyBloom${lily}`, 'sphere', [0.12, 0.1, 0.12], [x, 0.28, z], '#e6cc8e', 'high')
    }
  }
}

export const props: readonly ArchetypeModule[] = [
  'bench', 'lamp', 'planter', 'fence', 'sign', 'stall', 'fountain', 'obelisk', 'rock', 'pool',
].map((id) => makeProp(id as PropId))
