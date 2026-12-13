import type { Feature, FeatureCollection, LineString, Position } from 'geojson'

/**
 * Rutas peatonales entre edificios del campus sobre la red de OpenStreetMap ya descargada (`campusPaths.json`, generada por
 * scripts/build_campus_paths.py). Todo se calcula en el navegador: no hay servicio de rutas externo y aquí no entra
 * ningún dato del paciente, solo números de edificio públicos.
 *
 * Una ruta solo usa tramos de la red («path») y, en los extremos, el acceso recto puerta -> red («access») que el script
 * comprobó que no cruza edificios. Si no hay camino, la ruta es `null`: nunca se sustituye por una línea recta.
 */

export type CampusGraphData = {
  attribution: string
  osm_base: string | null
  nodes: number[][]
  edges: number[][]
  connectors: number[][]
  access: Record<string, { node: number; osm: string; name: string; connector_m: number }>
}

export type PartKind = 'path' | 'access'
export type RoutePart = { kind: PartKind; coords: Position[] }

export type Leg =
  | { status: 'ok'; from: string; to: string; parts: RoutePart[]; meters: number; accessMeters: number }
  | { status: 'same'; from: string; to: string }
  | { status: 'no-access'; from: string; to: string; missing: string[] }
  | { status: 'no-path'; from: string; to: string }

const LAT0 = 41.4278
const KX = 111_320 * Math.cos((LAT0 * Math.PI) / 180)
const KY = 110_540

export const meters = (a: Position, b: Position): number => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY)

type Adjacent = { to: number; w: number; kind: PartKind }

export class CampusGraph {
  readonly data: CampusGraphData
  private readonly adj: Adjacent[][]
  private readonly cache = new Map<string, Leg>()

  constructor(data: CampusGraphData) {
    this.data = data
    this.adj = data.nodes.map(() => [])
    const add = (a: number, b: number, kind: PartKind) => {
      const w = meters(data.nodes[a], data.nodes[b])
      this.adj[a].push({ to: b, w, kind })
      this.adj[b].push({ to: a, w, kind })
    }
    for (const [a, b] of data.edges) add(a, b, 'path')
    for (const [a, b] of data.connectors) add(a, b, 'access')
  }

  /** ¿Existe este tramo en la red (en cualquier sentido)? Lo usan los tests para verificar la ruta dibujada. */
  hasEdge(a: Position, b: Position): PartKind | null {
    const ia = this.indexOf(a)
    const ib = this.indexOf(b)
    if (ia < 0 || ib < 0) return null
    return this.adj[ia].find((x) => x.to === ib)?.kind ?? null
  }

  private index: Map<string, number> | null = null
  private indexOf(p: Position): number {
    this.index ??= new Map(this.data.nodes.map((n, i) => [`${n[0]},${n[1]}`, i]))
    return this.index.get(`${p[0]},${p[1]}`) ?? -1
  }

  /** Dijkstra con montículo binario (red de unos pocos miles de nodos). */
  private shortest(source: number, target: number): { nodes: number[]; kinds: PartKind[] } | null {
    const n = this.adj.length
    const dist = new Float64Array(n).fill(Infinity)
    const prev = new Int32Array(n).fill(-1)
    const prevKind: PartKind[] = new Array(n)
    const heap: [number, number][] = []
    const push = (d: number, v: number) => {
      heap.push([d, v])
      let i = heap.length - 1
      while (i > 0) {
        const p = (i - 1) >> 1
        if (heap[p][0] <= heap[i][0]) break
        ;[heap[p], heap[i]] = [heap[i], heap[p]]
        i = p
      }
    }
    const pop = (): [number, number] => {
      const top = heap[0]
      const end = heap.pop()!
      if (heap.length > 0) {
        heap[0] = end
        let i = 0
        for (;;) {
          const l = 2 * i + 1
          const r = l + 1
          let m = i
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r
          if (m === i) break
          ;[heap[m], heap[i]] = [heap[i], heap[m]]
          i = m
        }
      }
      return top
    }
    dist[source] = 0
    push(0, source)
    while (heap.length > 0) {
      const [d, v] = pop()
      if (d > dist[v]) continue
      if (v === target) break
      for (const e of this.adj[v]) {
        const nd = d + e.w
        if (nd < dist[e.to]) {
          dist[e.to] = nd
          prev[e.to] = v
          prevKind[e.to] = e.kind
          push(nd, e.to)
        }
      }
    }
    if (!Number.isFinite(dist[target])) return null
    const nodes = [target]
    const kinds: PartKind[] = []
    for (let v = target; v !== source; v = prev[v]) {
      kinds.unshift(prevKind[v])
      nodes.unshift(prev[v])
    }
    return { nodes, kinds }
  }

  route(from: string, to: string): Leg {
    if (from === to) return { status: 'same', from, to }
    const cacheKey = `${from}>${to}`
    const hit = this.cache.get(cacheKey)
    if (hit) return hit
    const a = this.data.access[from]
    const b = this.data.access[to]
    let leg: Leg
    if (!a || !b) leg = { status: 'no-access', from, to, missing: [!a ? from : null, !b ? to : null].filter((x): x is string => x !== null) }
    else {
      const path = this.shortest(a.node, b.node)
      if (!path) leg = { status: 'no-path', from, to }
      else {
        const parts: RoutePart[] = []
        let total = 0
        let access = 0
        path.kinds.forEach((kind, i) => {
          const p = this.data.nodes[path.nodes[i]]
          const q = this.data.nodes[path.nodes[i + 1]]
          const w = meters(p, q)
          total += w
          if (kind === 'access') access += w
          const lastPart = parts[parts.length - 1]
          if (lastPart && lastPart.kind === kind) lastPart.coords.push(q)
          else parts.push({ kind, coords: [p, q] })
        })
        leg = { status: 'ok', from, to, parts, meters: total, accessMeters: access }
      }
    }
    this.cache.set(cacheKey, leg)
    return leg
  }
}

/** Primer tramo de la línea hasta la fracción `f` (0..1) de su longitud. */
export function sliceLine(coords: readonly Position[], f: number): Position[] {
  if (coords.length < 2 || f >= 1) return [...coords]
  if (f <= 0) return []
  const lengths = coords.slice(1).map((c, i) => meters(coords[i], c))
  let remaining = lengths.reduce((s, x) => s + x, 0) * f
  const out: Position[] = [coords[0]]
  for (let i = 0; i < lengths.length; i++) {
    if (remaining >= lengths[i]) {
      out.push(coords[i + 1])
      remaining -= lengths[i]
      continue
    }
    const t = lengths[i] === 0 ? 0 : remaining / lengths[i]
    const [a, b] = [coords[i], coords[i + 1]]
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    break
  }
  return out
}

export type RouteProps = { leg: number; kind: PartKind; uncertain: boolean; active: boolean }

/** Partes visibles de un tramo hasta la fracción `f` (sobre la longitud total del tramo). */
export function legFeatures(leg: Leg, f: number, props: Omit<RouteProps, 'kind'>): Feature<LineString, RouteProps>[] {
  if (leg.status !== 'ok' || f <= 0) return []
  let remaining = leg.meters * Math.min(1, f)
  const out: Feature<LineString, RouteProps>[] = []
  for (const part of leg.parts) {
    if (remaining <= 0) break
    const len = part.coords.slice(1).reduce((s, c, i) => s + meters(part.coords[i], c), 0)
    const coords = remaining >= len ? part.coords : sliceLine(part.coords, len === 0 ? 1 : remaining / len)
    remaining -= len
    if (coords.length >= 2) out.push({ type: 'Feature', properties: { ...props, kind: part.kind }, geometry: { type: 'LineString', coordinates: coords } })
  }
  return out
}

export const emptyRoute = (): FeatureCollection<LineString, RouteProps> => ({ type: 'FeatureCollection', features: [] })
