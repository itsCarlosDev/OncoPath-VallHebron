// Campus futuro (TO-BE): Nou Edifici d'Atenció Ambulatòria Vall d'Hebron (Teixonera). Lógica pura, sin three ni DOM.
//
// NO es un modelo oficial. El BIM del proyecto ejecutivo (HHB-17241.1) se cita en la licitación pública, pero su
// reutilización no está autorizada para esta aplicación: aquí solo hay una VOLUMETRÍA CONCEPTUAL construida con datos
// publicados (superficie, plantas, render oficial) y una POSICIÓN APROXIMADA (ver `TEIXONERA_SITE`).
import { lonLatToModel } from './journey3d.ts'
import type { XZ } from './journey3d.ts'

export type CampusMode = 'as-is' | 'to-be'

export type SourceRef = { label: string; url: string }

/** Datos publicados por fuentes oficiales (citados en la ficha). Sin cifras inventadas: lo que no consta, no se muestra. */
export const TEIXONERA_INFO = {
  name: "Nou Edifici d'Atenció Ambulatòria Vall d'Hebron",
  short: 'Teixonera (TO-BE)',
  location: "Sobre «la Llosa», junto al Mercat de la Vall d'Hebron-Teixonera (panel EXPO2035), al otro lado de la Ronda de Dalt respecto al Hospital General (web de Vall d'Hebron).",
  areaM2: 46_210,
  floors: 10,
  programme: [
    '250 consultas externas',
    '100 gabinetes',
    "100 plazas de Hospital de Día",
    'Apoyo al diagnóstico y al tratamiento',
    'Farmacia ambulatoria y área de rehabilitación',
    'Espacios administrativos y de trabajo para profesionales',
  ],
  notes: [
    'Agrupará casi toda la actividad ambulatoria (excepto pediatría), hoy un millón de visitas al año.',
    'Fachadas con lamas verticales de protección solar; construcción industrializada; placas solares previstas.',
    "En la misma losa: nueva sede de l'Agència de Salut Pública de Barcelona (no modelada).",
  ],
  architects: 'Diego Nakamatsu y Lluís Morán',
  schedule: 'Calendario publicado: obras previstas 2024–2026 (sin confirmar el estado actual).',
  sources: [
    { label: "Vall d'Hebron · Projectes estratègics", url: 'https://www.vallhebron.com/qui-som/projectes-estrategics/nou-edifici-datencio-ambulatoria-vall-dhebron' },
    { label: 'Plafons EXPO2035 · «Vall d\'Hebron i entorns» (Transformació de la Llosa)', url: 'https://prod.premsa.dtibcn.cat/premsa/wp-content/uploads/2026/05/Plafons_EXPO2035.pdf' },
    { label: 'Contractació pública (licitación enlazada por el reto; proyecto HHB-17241.1)', url: 'https://contractaciopublica.cat/ca/detall-publicacio/ecb1e98e-1c07-4abf-a45a-38adaee22a9b/300901883' },
  ] satisfies SourceRef[],
} as const

/**
 * Emplazamiento APROXIMADO (marco del modelo). Ninguna fuente accesible publica la parcela. Se eligió el hueco libre de huellas
 * del GLB más cercano al Mercat de la Vall d'Hebron-Teixonera (OSM relation 12251647, a ≈ 137 m) que queda al otro lado de
 * la Ronda de Dalt respecto al Hospital General (eje OSM B-20), a ≥ 10 m de su eje, fuera de la «Cobertura de la Ronda de Dalt»
 * (way 1525633768) y dentro del tramo de Ronda verificado. Centro ≈ 41.42455 N, 2.14396 E; lado largo paralelo a la Ronda.
 */
export const TEIXONERA_SITE = {
  center: lonLatToModel(2.143962, 41.42455),
  /** Dirección del lado largo en planta (x, z), paralela al tramo de Ronda más próximo. */
  axis: { x: Math.cos((-158.8 * Math.PI) / 180), z: Math.sin((-158.8 * Math.PI) / 180) },
  length: 105,
  width: 44,
} as const

/** Referencias OSM usadas para situar y comprobar el emplazamiento (marco del modelo). */
export const SITE_REFERENCES = {
  /** Centro del Mercat de la Vall d'Hebron-Teixonera (bbox de la relation 12251647). */
  mercat: lonLatToModel((2.142323 + 2.142772) / 2, (41.423767 + 41.424142) / 2),
  /** Hospital General (1A, centroide OSM de `campusBuildings.ts`): punto desde el que mira la vista «Teixonera». */
  hospitalGeneral: lonLatToModel(2.142052, 41.427647),
} as const

/** Azimut de cámara (el visor comparte ejes con el modelo) para mirar el edificio desde el lado del Hospital General. */
export function teixoneraViewAzimuth(): number {
  const { center } = TEIXONERA_SITE
  const from = SITE_REFERENCES.hospitalGeneral
  return Math.atan2(from.x - center.x, from.z - center.z)
}

/** Volumetría conceptual a partir del render oficial: zócalo de 2 plantas, 8 plantas superiores y planta técnica retranqueada. */
export const TEIXONERA_MASSING = {
  podiumFloors: 2,
  podiumFloorHeight: 5,
  upperFloors: 8,
  upperFloorHeight: 4,
  /** Cornisa entre zócalo y plantas superiores (vuelo, m). */
  cornice: 1.2,
  rooftopInset: 6,
  rooftopHeight: 3.5,
  louvreSpacing: 1.6,
} as const

export const teixoneraHeight = (): number =>
  TEIXONERA_MASSING.podiumFloors * TEIXONERA_MASSING.podiumFloorHeight + TEIXONERA_MASSING.upperFloors * TEIXONERA_MASSING.upperFloorHeight

/** Giro Y (three) que lleva el eje local +x al lado largo del edificio. */
export const teixoneraRotationY = (): number => Math.atan2(-TEIXONERA_SITE.axis.z, TEIXONERA_SITE.axis.x)

/** Esquinas de la huella en el marco del modelo (antihorario visto desde arriba), con un margen opcional. */
export function teixoneraFootprint(margin = 0): XZ[] {
  const { center, axis, length, width } = TEIXONERA_SITE
  const n = { x: -axis.z, z: axis.x }
  const hl = length / 2 + margin
  const hw = width / 2 + margin
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: center.x + axis.x * a * hl + n.x * b * hw, z: center.z + axis.z * a * hl + n.z * b * hw }))
}

/** ¿Está el punto (marco del modelo) dentro de la huella (con margen)? Para retirar árboles ilustrativos en el TO-BE. */
export function insideTeixonera(x: number, z: number, margin = 0): boolean {
  const { center, axis, length, width } = TEIXONERA_SITE
  const dx = x - center.x
  const dz = z - center.z
  const along = dx * axis.x + dz * axis.z
  const across = -dx * axis.z + dz * axis.x
  return Math.abs(along) <= length / 2 + margin && Math.abs(across) <= width / 2 + margin
}

/** Superficie conceptual sobre rasante (huella × plantas), para contrastarla con la cifra oficial. */
export const teixoneraConceptualArea = (): number =>
  TEIXONERA_SITE.length * TEIXONERA_SITE.width * (TEIXONERA_MASSING.podiumFloors + TEIXONERA_MASSING.upperFloors)
