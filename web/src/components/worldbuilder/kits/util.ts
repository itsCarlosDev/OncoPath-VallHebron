import type {
  Footprint,
  JointDef,
  MeshPlan,
  ParamSpec,
  Part,
  Quality,
  Shape,
  Vec3,
} from './contract.ts'

export type Rng = {
  next(): number
  range(min: number, max: number): number
  int(min: number, max: number): number
  chance(probability: number): boolean
}

export function rng(seed: number): Rng {
  let state = seed >>> 0

  function next(): number {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }

  return {
    next,
    range: (min, max) => min + (max - min) * next(),
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    chance: (probability) => next() < probability,
  }
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

export function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

export function rgbToHex(red: number, green: number, blue: number): string {
  const channels = [red, green, blue]
  const hex = channels
    .map((channel) => clamp(Math.round(channel), 0, 255).toString(16).padStart(2, '0'))
    .join('')
  return `#${hex}`
}

export function mix(first: string, second: string, amount: number): string {
  const a = hexToRgb(first)
  const b = hexToRgb(second)
  const channel = (index: number) => a[index] + (b[index] - a[index]) * amount
  return rgbToHex(channel(0), channel(1), channel(2))
}

export function shade(color: string, factor: number): string {
  const [red, green, blue] = hexToRgb(color)
  return rgbToHex(red * factor, green * factor, blue * factor)
}

export function hsl(hue: number, saturation: number, lightness: number): string {
  const alpha = saturation * Math.min(lightness, 1 - lightness)
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12
    return lightness - alpha * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return rgbToHex(channel(0) * 255, channel(8) * 255, channel(4) * 255)
}

export function harmony(base: string): readonly [string, string, string, string] {
  const [red, green, blue] = hexToRgb(base).map((value) => value / 255)
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const delta = max - min
  let hue = 0

  if (delta !== 0) {
    if (max === red) hue = 60 * (((green - blue) / delta) % 6)
    else if (max === green) hue = 60 * ((blue - red) / delta + 2)
    else hue = 60 * ((red - green) / delta + 4)
  }

  const saturation = max === 0 ? 0 : delta / max
  const vivid = Math.max(0.38, saturation)
  return [
    base.toLowerCase(),
    hsl((hue + 28) % 360, vivid, 0.62),
    hsl((hue + 190) % 360, Math.max(0.3, saturation), 0.42),
    hsl(hue, 0.18, 0.91),
  ]
}

type PartOptions = Partial<Pick<
  Part,
  'rotation' | 'joint' | 'material' | 'minQuality' | 'cast'
>>

export function part(
  id: string,
  shape: Shape,
  size: Vec3,
  position: Vec3,
  color: string,
  options: PartOptions = {},
): Part {
  return {
    id,
    shape,
    size,
    position,
    ...options,
    rotation: options.rotation ?? [0, 0, 0],
    color,
  }
}

export function computeBounds(parts: readonly Part[]): MeshPlan['bounds'] {
  if (parts.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] }

  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (const item of parts) {
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const corner = [sx * item.size[0] / 2, sy * item.size[1] / 2, sz * item.size[2] / 2]
      const rotated = rotateVector(corner as unknown as Vec3, item.rotation)
      for (let axis = 0; axis < 3; axis++) {
        const coordinate = item.position[axis] + rotated[axis]
        min[axis] = Math.min(min[axis], coordinate)
        max[axis] = Math.max(max[axis], coordinate)
      }
    }
  }
  return { min: min as unknown as Vec3, max: max as unknown as Vec3 }
}

function rotateVector(point: Vec3, rotation: Vec3): Vec3 {
  const x1 = point[0]
  const y1 = point[1] * Math.cos(rotation[0]) - point[2] * Math.sin(rotation[0])
  const z1 = point[1] * Math.sin(rotation[0]) + point[2] * Math.cos(rotation[0])
  const x2 = x1 * Math.cos(rotation[1]) + z1 * Math.sin(rotation[1])
  const z2 = -x1 * Math.sin(rotation[1]) + z1 * Math.cos(rotation[1])
  return [
    x2 * Math.cos(rotation[2]) - y1 * Math.sin(rotation[2]),
    x2 * Math.sin(rotation[2]) + y1 * Math.cos(rotation[2]),
    z2,
  ]
}

export function plan(
  parts: readonly Part[],
  joints: Readonly<Record<string, JointDef>> = {},
): MeshPlan {
  return { parts, joints, bounds: computeBounds(parts) }
}

const qualityRank: Record<Quality, number> = { low: 0, medium: 1, high: 2 }

export function detail(parts: Part[], quality: Quality): Part[] {
  return parts.filter((item) => qualityRank[item.minQuality ?? 'low'] <= qualityRank[quality])
}

export function box(
  target: Part[],
  id: string,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
  color: string,
  minQuality: Quality = 'low',
  shape: Shape = 'box',
  joint?: string,
): void {
  target.push(part(id, shape, [width, height, depth], [x, y, z], color, { minQuality, joint }))
}

export const numberParam = (
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  value: number,
): ParamSpec => ({ key, label, type: 'number', min, max, step, default: value })

export const colorParam = (key: string, label: string, value: string): ParamSpec => ({
  key, label, type: 'color', default: value,
})

export const boolParam = (key: string, label: string, value = false): ParamSpec => ({
  key, label, type: 'boolean', default: value,
})

export const enumParam = (
  key: string,
  label: string,
  options: readonly { value: string; label: string }[],
  value = options[0].value,
): ParamSpec => ({ key, label, type: 'enum', options, default: value })

export const textParam = (
  key: string,
  label: string,
  value: string,
  maxLength = 24,
): ParamSpec => ({ key, label, type: 'text', maxLength, default: value })

export function n(params: readonly ParamSpec[], key: string, fallback: number): number {
  const spec = params.find((candidate) => candidate.key === key)
  return spec?.type === 'number' ? spec.default : fallback
}

export const rect = (width: number, depth: number, scale: number): Footprint => ({
  kind: 'rect', w: width * scale, d: depth * scale,
})

export const circle = (radius: number, scale: number): Footprint => ({
  kind: 'circle', r: radius * scale,
})

export function enumValues(
  params: readonly ParamSpec[],
  key: string,
): readonly { value: string; label: string }[] {
  const spec = params.find((candidate) => candidate.key === key)
  return spec?.type === 'enum' ? spec.options : []
}
