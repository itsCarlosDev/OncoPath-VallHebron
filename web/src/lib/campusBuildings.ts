// Edificios del campus del Hospital Universitari Vall d'Hebron (Barcelona) para el mapa del Administrador.
// Coordenadas: centroides de los edificios en OpenStreetMap (© colaboradores de OpenStreetMap, ODbL), consultados con
// Overpass (base OSM 2026-11-28); el nombre OSM lleva el mismo número de edificio ("1B - Consultes externes…", "10- (VHIO)…").
// U1 no es un edificio: es la entrada «Urgències General» de OSM (ref vh-u1-urgencies_generals), junto a 1A.
// No son datos de pacientes ni sintéticos. Revisa `approx` antes de usarlos para algo más que situar el nodo.
import type { FeatureCollection } from 'geojson'
import type { GeoMarker } from '../components/GeoMarkers.tsx'

export type CampusBuilding = GeoMarker & {
  /** Número de edificio tal como se muestra (p. ej. «1B»). */
  number: string
  /** Elemento OSM del que sale la coordenada. */
  osm: string
  /** `true` si la posición no es el centroide propio del edificio (ver `detail`). */
  approx?: boolean
}

/** Etiquetas que no son un número de edificio de la lista oficial: se dibujan con otro estilo para no confundirlas. */
export const CODE_LABELS: ReadonlySet<string> = new Set(['1A', 'U1'])

// 2A, 2B y 3 están mapeados en OSM como un único edificio («2- Hospital Infantil / 3- Hospital de la Dona»). Para que los
// tres nodos se puedan distinguir se separan ~15 m alrededor de ese centroide (41.428872, 2.143198): es aproximado.
const SHARED = 'Un solo contorno OSM cubre 2A, 2B y 3: posición aproximada, separada ~15 m del centroide.'

// 5A y 5B también comparten contorno OSM («5A - Laboratoris clínics / 5B - Banc de Sang i Teixits», centroide 41.428476, 2.141308).
const SHARED_5 = 'Un solo contorno OSM cubre 5A y 5B: posición aproximada, separada ~15 m del centroide.'

const b = (number: string, name: string, lat: number, lng: number, osm: string, approx?: string, detail?: string): CampusBuilding => ({
  id: `vh-${number.toLowerCase()}`,
  number,
  label: `${name} (${number})`,
  kind: 'hub',
  badge: number,
  badgeVariant: CODE_LABELS.has(number) ? 'code' : 'number',
  value: CODE_LABELS.has(number) ? `Código ${number}` : `Edificio ${number}`,
  detail: approx ?? detail ?? 'Posición: centroide del edificio en OpenStreetMap.',
  lat,
  lng,
  osm,
  ...(approx ? { approx: true } : null),
})

export const CAMPUS_BUILDINGS: readonly CampusBuilding[] = [
  b('1A', 'Hospital General – Hospitalización', 41.427647, 2.142052, 'relation/16704958'),
  b('1B', 'Hospital General – Consultas externas', 41.427292, 2.141678, 'relation/16704959'),
  b('1C', 'Hospital General – Consultas externas', 41.428187, 2.14225, 'relation/16704957'),
  b('2A', 'Hospital Infantil – Consultas externas', 41.428992, 2.143048, 'way/288738967', SHARED),
  b('2B', 'Hospital Infantil – Hospitalización', 41.428752, 2.143348, 'way/288738967', SHARED),
  b('3', 'Hospital de la Dona', 41.428872, 2.143198, 'way/288738967', SHARED),
  b('4', 'Hospital de Traumatología, Rehabilitación y Quemados', 41.427361, 2.13983, 'way/983866634'),
  b('5A', 'Laboratorios Clínicos', 41.428546, 2.141188, 'relation/16707477', SHARED_5),
  b('5B', 'Banco de Sangre y Tejidos', 41.428406, 2.141428, 'relation/16707477', SHARED_5),
  b('6', 'VHIR – Edificio Central', 41.427859, 2.138993, 'way/1227851239'),
  b('7', 'Pabellón Docente UAB', 41.428741, 2.138829, 'relation/16730174'),
  b('8', 'CEMCAT', 41.429244, 2.138863, 'way/258161222'),
  b('9', 'VHIR – Edificio Collserola', 41.429102, 2.138262, 'way/262110184'),
  b('10', 'VHIO – Edificio Cellex', 41.428696, 2.137448, 'way/625069477'),
  b('11', 'Antigua Escuela de Enfermería', 41.428666, 2.139923, 'way/34210750'),
  b('12', 'Servicios Funerarios', 41.428065, 2.140207, 'way/262108408'),
  b('13', 'Edificio Mediterránea', 41.426586, 2.141342, 'way/627574087'),
  b('14', 'Genética Clínica y Enfermedades Minoritarias', 41.428793, 2.142211, 'way/262110183'),
  b('15', 'VHIR – Edificio Bioinformática', 41.4289, 2.142325, 'way/982461717'),
  b('16', 'CAS – Centro de Atención y Seguimiento', 41.427373, 2.142638, 'way/237144799'),
  b('17', 'Módulo C – Consultas externas', 41.427281, 2.142822, 'way/262108407'),
  b('U1', 'Urgencias Generales', 41.4278324, 2.1412838, 'node/5914238479', undefined, 'Posición: entrada «Urgències General» en OpenStreetMap, junto a 1A.'),
]

export const BUILDING_BY_NUMBER: ReadonlyMap<string, CampusBuilding> = new Map(CAMPUS_BUILDINGS.map((x) => [x.number, x]))

/** Solo puntos (sin líneas ni polígonos): el mapa los usa para encuadrar el campus; los nodos visibles son los marcadores. */
export const CAMPUS_GEOJSON: FeatureCollection = {
  type: 'FeatureCollection',
  features: CAMPUS_BUILDINGS.map((x) => ({
    type: 'Feature',
    properties: { nodeId: x.id },
    geometry: { type: 'Point', coordinates: [x.lng, x.lat] },
  })),
}
