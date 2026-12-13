// Vía clínica de referencia + recorrido observado: tipos, validación de la respuesta, diseño por capas y textos. Lógica pura (sin DOM).
// Regla de lectura: «sin registro» NO es una omisión clínica confirmada; solo significa que no hay evidencia en los datos cargados.

export type ActivityStatus = 'observed_activity' | 'unrecorded_activity' | 'insufficient_information'

export type GraphNode = {
  id: string
  label: string | null
  role: string
  activity_type: string | null
  phase: string | null
  scenarios: number[] | null
}
export type GraphEdge = { id: string; source: string; target: string; label: string | null }
export type ReferenceGraph = { scenarios: number[]; nodes: GraphNode[]; edges: GraphEdge[] }

export type ComparedActivity = {
  node_id: string
  label: string
  activity_type: string | null
  concept: string | null
  phase: string
  status: ActivityStatus
  reason: string | null
  event_ids: string[]
}
export type Deviation = { status: 'possible_deviation'; kind: string; expected_before: string; expected_after: string; event_ids: string[] }
export type AdditionalActivity = { category: string; label: string; n_events: number; event_ids: string[] }
export type Comparison = {
  contract: string
  patient_key: string
  scenario: { value: number | null; source: string }
  comparison_status: 'compared' | 'insufficient_information'
  counts: Record<string, number>
  activities: ComparedActivity[]
  possible_deviations: Deviation[]
  additional_activities: AdditionalActivity[]
  limitations: string[]
}
export type TimelineItem = { event_id: string; time: string | null; label: string | null; category: string; decision: string | null }
export type PatientComparison = { synthetic: boolean; source: string; nhc: string; comparison: Comparison; graph: ReferenceGraph; timeline: TimelineItem[] }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isArr = (v: unknown, max = 20_000): v is unknown[] => Array.isArray(v) && v.length <= max
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length <= 5000
const isNStr = (v: unknown): v is string | null => v === null || v === undefined || isStr(v)

export function isPatientComparison(v: unknown): v is PatientComparison {
  if (!isRecord(v) || !isRecord(v.comparison) || !isRecord(v.graph)) return false
  const c = v.comparison
  const g = v.graph
  return (
    typeof v.synthetic === 'boolean' &&
    isStr(v.nhc) &&
    c.contract === 'journey-comparison.v1' &&
    (c.comparison_status === 'compared' || c.comparison_status === 'insufficient_information') &&
    isRecord(c.scenario) &&
    isArr(c.activities) &&
    c.activities.every((a) => isRecord(a) && isStr(a.node_id) && isStr(a.label) && isStr(a.status) && isArr(a.event_ids)) &&
    isArr(c.possible_deviations) &&
    isArr(c.additional_activities) &&
    isArr(c.limitations) &&
    isArr(g.nodes) &&
    g.nodes.every((n) => isRecord(n) && isStr(n.id) && isNStr(n.label) && isStr(n.role)) &&
    isArr(g.edges) &&
    g.edges.every((e) => isRecord(e) && isStr(e.source) && isStr(e.target)) &&
    isArr(v.timeline)
  )
}

export const STATUS_LABEL: Record<ActivityStatus | 'possible_deviation', string> = {
  observed_activity: 'Realizada (registrada)',
  unrecorded_activity: 'Sin registro en los datos',
  insufficient_information: 'Información insuficiente',
  possible_deviation: 'Posible desviación de orden',
}

export const REASON_LABEL: Record<string, string> = {
  no_matching_rule: 'Sin regla de correspondencia con las prestaciones',
  scenario_not_established: 'Depende de un escenario que no se ha indicado',
  other_scenario: 'Pertenece a otro escenario',
  position_in_graph_undetermined: 'Posición en la vía no determinable',
  shared_concept_ambiguous: 'Varios nodos comparten concepto y hay menos eventos',
  insufficient_observed_evidence: 'Hay muy pocas actividades observadas para concluir',
}

export const NOT_OMISSION_NOTE =
  '«Sin registro» solo indica que los datos cargados no contienen esa actividad. No confirma una omisión clínica: puede haberse hecho fuera del sistema, con otro nombre o no ser aplicable.'

export type PlacedNode = GraphNode & { x: number; y: number; layer: number; status: ActivityStatus | null }
export type Layout = { nodes: PlacedNode[]; edges: { id: string; from: PlacedNode; to: PlacedNode }[]; width: number; height: number; detached: number }

export const NODE_W = 168
export const NODE_H = 44
const GAP_X = 56
const GAP_Y = 14
const DETACHED_LABEL = 28

/** Capas por camino más largo desde las fuentes (ciclos: se ignora la arista que cierra el ciclo). Sin geometría del origen: solo estructura. */
export function layoutGraph(graph: ReferenceGraph, statuses: ReadonlyMap<string, ActivityStatus>): Layout {
  const ids = new Set(graph.nodes.map((n) => n.id))
  const edges = graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target)
  const out = new Map<string, string[]>()
  const connected = new Set<string>()
  for (const e of edges) {
    out.set(e.source, [...(out.get(e.source) ?? []), e.target])
    connected.add(e.source)
    connected.add(e.target)
  }
  const layer = new Map<string, number>()
  const visiting = new Set<string>()
  const visit = (id: string, depth: number) => {
    if (visiting.has(id)) return
    if ((layer.get(id) ?? -1) >= depth) return
    layer.set(id, depth)
    visiting.add(id)
    for (const next of out.get(id) ?? []) visit(next, depth + 1)
    visiting.delete(id)
  }
  const targets = new Set(edges.map((e) => e.target))
  for (const n of graph.nodes) if (connected.has(n.id) && !targets.has(n.id)) visit(n.id, 0)
  for (const n of graph.nodes) if (connected.has(n.id) && !layer.has(n.id)) visit(n.id, 0) // componentes cíclicos sin fuente

  const rows = new Map<number, number>()
  const placed = new Map<string, PlacedNode>()
  const sorted = [...graph.nodes].sort((a, b) => a.id.localeCompare(b.id))
  let maxLayer = 0
  let maxRow = 0
  for (const n of sorted) {
    if (!connected.has(n.id)) continue
    const l = layer.get(n.id) ?? 0
    const r = rows.get(l) ?? 0
    rows.set(l, r + 1)
    maxLayer = Math.max(maxLayer, l)
    maxRow = Math.max(maxRow, r)
    placed.set(n.id, { ...n, layer: l, x: l * (NODE_W + GAP_X), y: r * (NODE_H + GAP_Y), status: statuses.get(n.id) ?? null })
  }
  const connectedHeight = placed.size ? (maxRow + 1) * (NODE_H + GAP_Y) : 0
  const loose = sorted.filter((n) => !connected.has(n.id))
  const perRow = Math.max(1, maxLayer + 1)
  loose.forEach((n, i) => {
    placed.set(n.id, {
      ...n,
      layer: -1,
      x: (i % perRow) * (NODE_W + GAP_X),
      y: connectedHeight + DETACHED_LABEL + Math.floor(i / perRow) * (NODE_H + GAP_Y),
      status: statuses.get(n.id) ?? null,
    })
  })
  const nodes = [...placed.values()]
  const width = (maxLayer + 1) * (NODE_W + GAP_X) - GAP_X
  const height = loose.length ? connectedHeight + DETACHED_LABEL + Math.ceil(loose.length / perRow) * (NODE_H + GAP_Y) : connectedHeight
  return {
    nodes,
    edges: edges.flatMap((e) => {
      const from = placed.get(e.source)
      const to = placed.get(e.target)
      return from && to ? [{ id: e.id, from, to }] : []
    }),
    width: Math.max(width, NODE_W),
    height: Math.max(height, NODE_H),
    detached: loose.length,
  }
}

export function statusMap(comparison: Comparison): Map<string, ActivityStatus> {
  return new Map(comparison.activities.map((a) => [a.node_id, a.status]))
}

export function summarize(comparison: Comparison): { observed: number; unrecorded: number; insufficient: number; deviations: number; additional: number } {
  const count = (s: ActivityStatus) => comparison.activities.filter((a) => a.status === s).length
  return {
    observed: count('observed_activity'),
    unrecorded: count('unrecorded_activity'),
    insufficient: count('insufficient_information'),
    deviations: comparison.possible_deviations.length,
    additional: comparison.additional_activities.reduce((n, a) => n + a.n_events, 0),
  }
}

export const nodeLabel = (n: { label: string | null; id: string }) => (n.label && n.label.trim() ? n.label.trim() : `(${n.id})`)

// --- Encuadre del grafo (solo presentación; no altera la disposición) -----------------------------

export const MIN_ZOOM = 0.05
export const MAX_ZOOM = 2
export const clampZoom = (scale: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale))

/** Escala para que todo el contenido quepa en la ventana, sin ampliar por encima del tamaño real. */
export function fitScale(content: { width: number; height: number }, viewport: { width: number; height: number }): number {
  if (content.width <= 0 || content.height <= 0 || viewport.width <= 0 || viewport.height <= 0) return 1
  return clampZoom(Math.min(1, viewport.width / content.width, viewport.height / content.height))
}
