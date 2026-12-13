import type { Shape } from '../core/types.ts'

export type ShapeData = {
  positions: number[]
  indices: number[]
  normals: number[]
}

type Point = readonly [number, number, number]

const RADIUS = 0.5
const TORUS_TUBE_RADIUS = 0.15
const TORUS_MAJOR_RADIUS = RADIUS - TORUS_TUBE_RADIUS
const CYLINDER_SEGMENTS = 24
const SPHERE_LATITUDES = 12
const SPHERE_LONGITUDES = 24
const TORUS_SEGMENTS = 20
const TORUS_TUBE_SEGMENTS = 16

export function createShapeData(shape: Shape): ShapeData {
  if (shape === 'box') return boxData()
  if (shape === 'sphere') return sphereData()
  if (shape === 'cylinder') return cylinderData(false)
  if (shape === 'cone') return cylinderData(true)
  if (shape === 'torus') return torusData()
  if (shape === 'pyramid') return pyramidData()
  if (shape === 'prism') return prismData()
  return wedgeData()
}

function emptyData(): ShapeData {
  return { positions: [], indices: [], normals: [] }
}

function boxData(): ShapeData {
  const data = emptyData()
  const a: Point = [-0.5, -0.5, -0.5]
  const b: Point = [0.5, -0.5, -0.5]
  const c: Point = [0.5, 0.5, -0.5]
  const d: Point = [-0.5, 0.5, -0.5]
  const e: Point = [-0.5, -0.5, 0.5]
  const f: Point = [0.5, -0.5, 0.5]
  const g: Point = [0.5, 0.5, 0.5]
  const h: Point = [-0.5, 0.5, 0.5]
  addFace(data, [a, d, c, b], [0, 0, -1])
  addFace(data, [e, f, g, h], [0, 0, 1])
  addFace(data, [a, e, h, d], [-1, 0, 0])
  addFace(data, [b, c, g, f], [1, 0, 0])
  addFace(data, [a, b, f, e], [0, -1, 0])
  addFace(data, [d, h, g, c], [0, 1, 0])
  return data
}

function pyramidData(): ShapeData {
  const data = emptyData()
  const a: Point = [-0.5, -0.5, -0.5]
  const b: Point = [0.5, -0.5, -0.5]
  const c: Point = [0.5, -0.5, 0.5]
  const d: Point = [-0.5, -0.5, 0.5]
  const tip: Point = [0, 0.5, 0]
  addFace(data, [a, b, c, d], [0, -1, 0])
  addFace(data, [a, tip, b], [0, 0, -1])
  addFace(data, [b, tip, c], [1, 0, 0])
  addFace(data, [c, tip, d], [0, 0, 1])
  addFace(data, [d, tip, a], [-1, 0, 0])
  return data
}

function prismData(): ShapeData {
  const data = emptyData()
  const rearLeft: Point = [-0.5, -0.5, -0.5]
  const rearRight: Point = [0.5, -0.5, -0.5]
  const rearRidge: Point = [0, 0.5, -0.5]
  const frontLeft: Point = [-0.5, -0.5, 0.5]
  const frontRight: Point = [0.5, -0.5, 0.5]
  const frontRidge: Point = [0, 0.5, 0.5]
  addFace(data, [rearLeft, rearRight, frontRight, frontLeft], [0, -1, 0])
  addFace(data, [rearLeft, frontLeft, frontRidge, rearRidge], [-1, 0.5, 0])
  addFace(data, [rearRight, rearRidge, frontRidge, frontRight], [1, 0.5, 0])
  addFace(data, [rearLeft, rearRidge, rearRight], [0, 0, -1])
  addFace(data, [frontLeft, frontRight, frontRidge], [0, 0, 1])
  return data
}

function wedgeData(): ShapeData {
  const data = emptyData()
  const rearBottomLeft: Point = [-0.5, -0.5, -0.5]
  const frontBottomLeft: Point = [-0.5, -0.5, 0.5]
  const rearTopLeft: Point = [-0.5, 0.5, -0.5]
  const rearBottomRight: Point = [0.5, -0.5, -0.5]
  const frontBottomRight: Point = [0.5, -0.5, 0.5]
  const rearTopRight: Point = [0.5, 0.5, -0.5]
  addFace(data, [rearBottomLeft, rearBottomRight, frontBottomRight, frontBottomLeft], [0, -1, 0])
  addFace(data, [rearBottomLeft, rearTopLeft, rearTopRight, rearBottomRight], [0, 0, -1])
  addFace(data, [rearTopLeft, frontBottomLeft, frontBottomRight, rearTopRight], [0, 1, 1])
  addFace(data, [rearBottomLeft, frontBottomLeft, rearTopLeft], [-1, 0, 0])
  addFace(data, [rearBottomRight, rearTopRight, frontBottomRight], [1, 0, 0])
  return data
}

function cylinderData(cone: boolean): ShapeData {
  const data = emptyData()
  const bottomCenter: Point = [0, -0.5, 0]
  const topCenter: Point = [0, 0.5, 0]
  for (let index = 0; index < CYLINDER_SEGMENTS; index++) {
    const angleA = (index / CYLINDER_SEGMENTS) * Math.PI * 2
    const angleB = ((index + 1) / CYLINDER_SEGMENTS) * Math.PI * 2
    const bottomA: Point = [Math.cos(angleA) * RADIUS, -0.5, Math.sin(angleA) * RADIUS]
    const bottomB: Point = [Math.cos(angleB) * RADIUS, -0.5, Math.sin(angleB) * RADIUS]
    const topA: Point = cone
      ? [0, 0.5, 0]
      : [Math.cos(angleA) * RADIUS, 0.5, Math.sin(angleA) * RADIUS]
    const topB: Point = cone
      ? [0, 0.5, 0]
      : [Math.cos(angleB) * RADIUS, 0.5, Math.sin(angleB) * RADIUS]
    const midAngle = (angleA + angleB) / 2
    addFace(data, [bottomA, bottomB, topB, topA], [Math.cos(midAngle), 0.25, Math.sin(midAngle)])
    addFace(data, [bottomCenter, bottomB, bottomA], [0, -1, 0])
    if (!cone) addFace(data, [topCenter, topA, topB], [0, 1, 0])
  }
  return data
}

function sphereData(): ShapeData {
  const data = emptyData()
  for (let latitude = 0; latitude <= SPHERE_LATITUDES; latitude++) {
    const phi = (latitude / SPHERE_LATITUDES) * Math.PI
    for (let longitude = 0; longitude <= SPHERE_LONGITUDES; longitude++) {
      const theta = (longitude / SPHERE_LONGITUDES) * Math.PI * 2
      const normal: Point = [Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta)]
      addVertex(data, [normal[0] * RADIUS, normal[1] * RADIUS, normal[2] * RADIUS], normal)
    }
  }
  for (let latitude = 0; latitude < SPHERE_LATITUDES; latitude++) {
    for (let longitude = 0; longitude < SPHERE_LONGITUDES; longitude++) {
      const a = gridIndex(latitude, longitude, SPHERE_LONGITUDES + 1)
      const b = gridIndex(latitude, longitude + 1, SPHERE_LONGITUDES + 1)
      const c = gridIndex(latitude + 1, longitude, SPHERE_LONGITUDES + 1)
      const d = gridIndex(latitude + 1, longitude + 1, SPHERE_LONGITUDES + 1)
      if (latitude > 0) addOrientedTriangle(data, a, c, b)
      if (latitude < SPHERE_LATITUDES - 1) addOrientedTriangle(data, b, c, d)
    }
  }
  return data
}

function torusData(): ShapeData {
  const data = emptyData()
  for (let ring = 0; ring <= TORUS_SEGMENTS; ring++) {
    const around = (ring / TORUS_SEGMENTS) * Math.PI * 2
    for (let tube = 0; tube <= TORUS_TUBE_SEGMENTS; tube++) {
      const across = (tube / TORUS_TUBE_SEGMENTS) * Math.PI * 2
      const radial = Math.cos(across)
      const normal: Point = [radial * Math.cos(around), Math.sin(across), radial * Math.sin(around)]
      const radius = TORUS_MAJOR_RADIUS + TORUS_TUBE_RADIUS * radial
      const position: Point = [
        radius * Math.cos(around),
        TORUS_TUBE_RADIUS * Math.sin(across),
        radius * Math.sin(around),
      ]
      addVertex(data, position, normal)
    }
  }
  for (let ring = 0; ring < TORUS_SEGMENTS; ring++) {
    for (let tube = 0; tube < TORUS_TUBE_SEGMENTS; tube++) {
      const a = gridIndex(ring, tube, TORUS_TUBE_SEGMENTS + 1)
      const b = gridIndex(ring + 1, tube, TORUS_TUBE_SEGMENTS + 1)
      const c = gridIndex(ring, tube + 1, TORUS_TUBE_SEGMENTS + 1)
      const d = gridIndex(ring + 1, tube + 1, TORUS_TUBE_SEGMENTS + 1)
      addOrientedTriangle(data, a, b, c)
      addOrientedTriangle(data, b, d, c)
    }
  }
  return data
}

function addFace(data: ShapeData, points: readonly Point[], outward: Point): void {
  for (let index = 1; index < points.length - 1; index++) {
    addFlatTriangle(data, points[0], points[index], points[index + 1], outward)
  }
}

function addFlatTriangle(data: ShapeData, a: Point, b: Point, c: Point, outward: Point): void {
  const normal = cross(subtract(b, a), subtract(c, a))
  const orientation = dot(normal, outward) >= 0 ? [a, b, c] : [a, c, b]
  const edgeA = subtract(orientation[1], orientation[0])
  const edgeB = subtract(orientation[2], orientation[0])
  const finalNormal = normalize(cross(edgeA, edgeB))
  for (const point of orientation) addVertex(data, point, finalNormal)
  const offset = data.positions.length / 3 - 3
  data.indices.push(offset, offset + 1, offset + 2)
}

function addVertex(data: ShapeData, position: Point, normal: Point): void {
  data.positions.push(...position)
  data.normals.push(...normalize(normal))
}

function addOrientedTriangle(data: ShapeData, a: number, b: number, c: number): void {
  const pa = pointAt(data.positions, a)
  const pb = pointAt(data.positions, b)
  const pc = pointAt(data.positions, c)
  const average: Point = [
    data.normals[a * 3] + data.normals[b * 3] + data.normals[c * 3],
    data.normals[a * 3 + 1] + data.normals[b * 3 + 1] + data.normals[c * 3 + 1],
    data.normals[a * 3 + 2] + data.normals[b * 3 + 2] + data.normals[c * 3 + 2],
  ]
  const normal = cross(subtract(pb, pa), subtract(pc, pa))
  if (dot(normal, average) < 0) data.indices.push(a, c, b)
  else data.indices.push(a, b, c)
}

function pointAt(values: readonly number[], index: number): Point {
  const offset = index * 3
  return [values[offset], values[offset + 1], values[offset + 2]]
}

function gridIndex(row: number, column: number, columns: number): number {
  return row * columns + column
}

function subtract(a: Point, b: Point): Point {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

function cross(a: Point, b: Point): Point {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function dot(a: Point, b: Point): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function normalize(value: Point): Point {
  const length = Math.hypot(...value)
  if (length === 0) return [0, 1, 0]
  return [value[0] / length, value[1] / length, value[2] / length]
}
