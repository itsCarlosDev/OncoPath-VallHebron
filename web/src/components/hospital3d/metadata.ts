// Metadatos OSM por edificio incluidos en `vh2.glb` (extensión EXT_structural_metadata de Cesium ion).
// Lógica pura: sin three ni DOM. Solo lee las columnas que la escena usa; el resto del GLB no se toca.

/** Propiedades OSM que se leen de cada edificio. Son públicas (© OpenStreetMap contributors, ODbL). */
export const BUILDING_PROPS = [
  'name', 'building', 'amenity', 'healthcare', 'building:levels', 'part#building:levels',
  'building:material', 'building:colour', 'roof:colour',
] as const
export type BuildingProp = (typeof BUILDING_PROPS)[number]
export type BuildingRecord = Partial<Record<BuildingProp, string>>

type GltfJson = {
  bufferViews?: { byteOffset?: number; byteLength: number }[]
  meshes?: { primitives?: { extensions?: { EXT_mesh_features?: { featureIds?: { propertyTable?: number }[] } } }[] }[]
  extensions?: { EXT_structural_metadata?: StructuralMetadata }
}
type PropertyDef = { type?: string; componentType?: string; noData?: unknown }
type StructuralMetadata = {
  schema?: { classes?: Record<string, { properties?: Record<string, PropertyDef> }> }
  propertyTables?: { class: string; count: number; properties?: Record<string, { values: number; stringOffsets?: number; stringOffsetType?: string }> }[]
}

const GLB_MAGIC = 0x46546c67
const CHUNK_JSON = 0x4e4f534a
const CHUNK_BIN = 0x004e4942

/** Separa el JSON y el bloque binario de un GLB. Devuelve null si no es un GLB válido. */
export function readGlbChunks(buffer: ArrayBuffer): { json: GltfJson; bin: Uint8Array } | null {
  if (buffer.byteLength < 20) return null
  const view = new DataView(buffer)
  if (view.getUint32(0, true) !== GLB_MAGIC) return null
  const jsonLength = view.getUint32(12, true)
  if (view.getUint32(16, true) !== CHUNK_JSON || 20 + jsonLength > buffer.byteLength) return null
  let json: GltfJson
  try {
    json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength))) as GltfJson
  } catch {
    return null
  }
  const binHeader = 20 + jsonLength
  if (binHeader + 8 > buffer.byteLength || view.getUint32(binHeader + 4, true) !== CHUNK_BIN) return { json, bin: new Uint8Array(0) }
  const binLength = Math.min(view.getUint32(binHeader, true), buffer.byteLength - binHeader - 8)
  return { json, bin: new Uint8Array(buffer, binHeader + 8, binLength) }
}

/**
 * Malla glTF cuya primera primitiva tiene `vertexCount` vértices, si es la única. GLTFLoader recorta
 * `parser.associations` a la última escena cargada (este GLB trae 20), así que no siempre sirve para identificarla.
 */
export function meshIndexByVertexCount(json: GltfJson & { accessors?: { count: number }[] }, vertexCount: number): number | undefined {
  const matches: number[] = []
  json.meshes?.forEach((mesh, index) => {
    const accessor = (mesh.primitives?.[0] as { attributes?: { POSITION?: number } } | undefined)?.attributes?.POSITION
    if (accessor !== undefined && json.accessors?.[accessor]?.count === vertexCount) matches.push(index)
  })
  return matches.length === 1 ? matches[0] : undefined
}

/** Índice de la tabla de propiedades de la primera primitiva de una malla glTF, si la tiene. */
export function propertyTableOf(json: GltfJson, meshIndex: number): number | undefined {
  return json.meshes?.[meshIndex]?.primitives?.[0]?.extensions?.EXT_mesh_features?.featureIds?.[0]?.propertyTable
}

const NUMERIC: Record<string, [bytes: number, read: (v: DataView, at: number) => number]> = {
  INT8: [1, (v, a) => v.getInt8(a)],
  UINT8: [1, (v, a) => v.getUint8(a)],
  INT16: [2, (v, a) => v.getInt16(a, true)],
  UINT16: [2, (v, a) => v.getUint16(a, true)],
  INT32: [4, (v, a) => v.getInt32(a, true)],
  UINT32: [4, (v, a) => v.getUint32(a, true)],
  FLOAT32: [4, (v, a) => v.getFloat32(a, true)],
  FLOAT64: [8, (v, a) => v.getFloat64(a, true)],
}
const OFFSET_BYTES: Record<string, number> = { UINT8: 1, UINT16: 2, UINT32: 4 }

/**
 * Lee las propiedades pedidas de una tabla: devuelve una función `id de edificio → registro`.
 * Las cadenas `noData` ("null") y los tipos no escalares se omiten.
 */
export function readPropertyTable(
  json: GltfJson, bin: Uint8Array, tableIndex: number, props: readonly BuildingProp[] = BUILDING_PROPS,
): ((featureId: number) => BuildingRecord) | null {
  const metadata = json.extensions?.EXT_structural_metadata
  const table = metadata?.propertyTables?.[tableIndex]
  if (!table) return null
  const classDef = metadata?.schema?.classes?.[table.class]?.properties ?? {}
  const slice = (viewIndex: number): DataView | null => {
    const bv = json.bufferViews?.[viewIndex]
    if (!bv) return null
    const start = bv.byteOffset ?? 0
    if (start + bv.byteLength > bin.byteLength) return null
    return new DataView(bin.buffer, bin.byteOffset + start, bv.byteLength)
  }
  const decoder = new TextDecoder()
  const columns: [BuildingProp, (k: number) => string | undefined][] = []
  for (const prop of props) {
    const column = table.properties?.[prop]
    const def = classDef[prop] as PropertyDef | undefined
    if (!column || !def) continue
    const values = slice(column.values)
    if (!values) continue
    const noData = def.noData === undefined ? undefined : String(def.noData)
    if (def.type === 'STRING') {
      const offsets = column.stringOffsets === undefined ? null : slice(column.stringOffsets)
      const size = OFFSET_BYTES[column.stringOffsetType ?? 'UINT32']
      if (!offsets || !size) continue
      const at = (k: number) => size === 1 ? offsets.getUint8(k) : size === 2 ? offsets.getUint16(k * 2, true) : offsets.getUint32(k * 4, true)
      columns.push([prop, (k) => {
        if ((k + 2) * size > offsets.byteLength) return undefined
        const from = at(k)
        const to = at(k + 1)
        if (to < from || to > values.byteLength) return undefined
        const text = decoder.decode(new Uint8Array(values.buffer, values.byteOffset + from, to - from))
        return text && text !== noData ? text : undefined
      }])
    } else if (def.type === 'SCALAR' && def.componentType && NUMERIC[def.componentType]) {
      const [bytes, read] = NUMERIC[def.componentType]
      columns.push([prop, (k) => {
        if ((k + 1) * bytes > values.byteLength) return undefined
        const value = String(read(values, k * bytes))
        return value === noData ? undefined : value
      }])
    }
  }
  return (featureId) => {
    const record: BuildingRecord = {}
    if (!(featureId >= 0 && featureId < table.count)) return record
    for (const [prop, get] of columns) {
      const value = get(featureId)
      if (value !== undefined) record[prop] = value
    }
    return record
  }
}

/** Familias de fachada. El orden es el código que recibe el shader. */
export const FACADE_STYLES = ['campus', 'campus-brick', 'civic', 'residential', 'service'] as const
export type FacadeStyle = (typeof FACADE_STYLES)[number]

const CIVIC = /^(university|college|school|kindergarten|library|research_institute|public|civic|government|church|place_of_worship|community_centre|social_facility)$/
const SERVICE = /^(warehouse|industrial|commercial|retail|supermarket|garage|garages|parking|service|roof|shed|kiosk|transformer_tower)$/

/** Los edificios del recinto llevan en OSM la numeración oficial del campus («1- Hospital General…»). */
export const isCampusName = (name?: string) => !!name && /^\d{1,2}\s*-\s*\S/.test(name)

/** Clasifica un edificio por sus etiquetas OSM. Sin etiquetas útiles se considera residencial, lo habitual en el entorno. */
export function classifyBuilding(record: BuildingRecord): FacadeStyle {
  const health = record.building === 'hospital' || record.amenity === 'hospital' || record.amenity === 'clinic'
    || record.healthcare === 'hospital' || record.healthcare === 'clinic' || isCampusName(record.name)
  if (health) return record['building:material'] === 'brick' ? 'campus-brick' : 'campus'
  if (CIVIC.test(record.amenity ?? '') || CIVIC.test(record.building ?? '')) return 'civic'
  if (SERVICE.test(record.building ?? '') || SERVICE.test(record.amenity ?? '')) return 'service'
  return 'residential'
}

/** Plantas sobre rasante según OSM (`building:levels` o la de la parte), si es un número razonable. */
export function levelsOf(record: BuildingRecord): number | undefined {
  const raw = record['building:levels'] ?? record['part#building:levels']
  const levels = raw === undefined ? NaN : Number.parseFloat(raw)
  return Number.isFinite(levels) && levels >= 1 && levels <= 60 ? Math.round(levels) : undefined
}

/**
 * Altura de planta para la rejilla de ventanas: altura medida / plantas OSM, acotada a 2,8–5,5 m.
 * Sin plantas se usa una altura típica de la familia.
 */
export function floorHeight(style: FacadeStyle, measuredHeight: number, levels?: number): number {
  const typical = style === 'campus' || style === 'campus-brick' ? 3.9 : style === 'civic' ? 3.6 : style === 'service' ? 4.5 : 3.05
  if (!levels || !(measuredHeight > 2)) return typical
  const value = measuredHeight / levels
  return value >= 2.8 && value <= 5.5 ? value : typical
}

/** Hash determinista 0..1 de un entero (semilla visual por edificio). */
export function hash01(value: number): number {
  let h = Math.imul(value ^ 0x9e3779b9, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/**
 * Nombre corto para un rótulo a partir del nombre OSM: separa el número de campus, usa la sigla entre paréntesis si la
 * hay, corta en la primera coma, une los edificios dobles («2- … / 3- …») y quita la coletilla «Vall d'Hebron».
 */
export function shortLabel(name: string): { number?: string; label: string } {
  const match = /^(\d{1,2})\s*-\s*(.+)$/.exec(name.trim())
  let rest = (match ? match[2] : name).replace(/\s*\/\s*\d{1,2}\s*-\s*/g, ' · ')
  const acronym = /^\(([^)]+)\)/.exec(rest.trim())
  if (acronym) rest = acronym[1]
  rest = rest.split(',')[0].replace(/\s+Vall d'?\s?Hebron$/i, '').replace(/\s+/g, ' ').trim()
  const label = !acronym && rest === rest.toUpperCase() && /[A-ZÀ-Ý]{4}/.test(rest)
    ? rest.toLowerCase().replace(/(^|·\s)(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase())
    : rest
  return { number: match?.[1], label }
}

