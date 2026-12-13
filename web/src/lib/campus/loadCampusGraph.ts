import { CampusGraph } from './campusRouting.ts'
import type { CampusGraphData } from './campusRouting.ts'

let graph: Promise<CampusGraph> | null = null

/** Red peatonal del campus, cargada una sola vez y bajo demanda (chunk aparte). Es un fichero local: no hay red externa. */
export function loadCampusGraph(): Promise<CampusGraph> {
  graph ??= import('./campusPaths.json').then((m) => new CampusGraph(m.default as CampusGraphData))
  graph.catch(() => {
    graph = null
  })
  return graph
}
