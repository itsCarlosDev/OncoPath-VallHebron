import type { Activity } from '../patientsApi.ts'

/**
 * Prestación -> categoría -> edificio del campus. Tabla explícita y revisable (tests en tests/web/campusJourney.test.ts).
 *
 * Reglas iniciales acordadas con el equipo, con prioridad explícita (gana el nivel más alto; dentro de un nivel, si dos
 * reglas apuntan a edificios distintos, la prestación queda «ubicación no determinada»):
 *
 * Nivel 1 (evidencia directa del lugar)
 *   - Comité (descripción «comit…»)                         -> 1A (solo se muestra «Comité», nada del contenido)
 *   - Urgencias (descripción «atenció a urg…» o unidad gestora de urgencias) -> U1
 *   - VHIR (unidad gestora, agenda o realizador mencionan VHIR / Institut de Recerca) -> 6, solo para las categorías de la
 *     regla de 6: analítica, colonoscopia, TC/imagen, ecografía, PET-TC, radioterapia, tratamiento y consulta
 * Nivel 2 (específicas)
 *   - Anatomía patológica (tipo ANAT PATO / TAP / PATMOL)    -> 5B (donde va la muestra)
 *   - Medicina nuclear / PET-TC (tipo MED. NUCL o «PET»)     -> 1C (gana a «TC» de imagen general)
 *   - Imagen pediátrica (imagen + servicio/unidad pediátrica) -> 2A, marcada como DUDOSA (no verificada)
 * Nivel 3 (generales)
 *   - Analítica (tipo LABORATOR)                              -> 1B
 *   - Imagen (tipo RADIOLOG. / INJECCIO, o TC/RM/ecografía/radiografía en la descripción) -> 1B
 *   - Tratamiento y cirugía (tipo PROCED IQ; cirugía, quirófano, intervención, stent, quimioterapia/QT) -> 1A
 *   - Consulta externa (descripción «visita…», «primera visita», «consulta…») -> 17
 *   - Colonoscopia y radioterapia sin evidencia VHIR: la única regla que las sitúa es la de 6 -> no determinada
 * Todo lo demás (enfermería, administrativas sin visita, «otras») -> no determinada. Las palabras genéricas no bastan.
 */

export type StageCategory =
  | 'committee'
  | 'emergency'
  | 'laboratory'
  | 'imaging'
  | 'pediatric_imaging'
  | 'nuclear'
  | 'pathology'
  | 'treatment'
  | 'consultation'
  | 'endoscopy'
  | 'radiotherapy'
  | 'other'

export const CATEGORY_LABEL: Record<StageCategory, string> = {
  committee: 'Comité',
  emergency: 'Urgencias',
  laboratory: 'Analítica',
  imaging: 'Prueba de imagen',
  pediatric_imaging: 'Imagen pediátrica',
  nuclear: 'Medicina nuclear (PET-TC)',
  pathology: 'Anatomía patológica (muestra)',
  treatment: 'Tratamiento / cirugía',
  consultation: 'Consulta externa',
  endoscopy: 'Colonoscopia',
  radiotherapy: 'Radioterapia',
  other: 'Otra prestación',
}

export type Placement = {
  category: StageCategory
  /** Número/código del edificio, o `null` = ubicación no determinada. */
  building: string | null
  /** Regla que decidió (para revisar la tabla). */
  rule: string
  /** La regla existe pero su ubicación está marcada como dudosa (2A). */
  tentative?: boolean
  /** Motivo de «no determinada». */
  reason?: string
}

type Input = Pick<Activity, 'type' | 'description' | 'service' | 'unit_manager' | 'unit_requester' | 'agenda' | 'performer'>

/** Minúsculas y sin acentos (las descripciones mezclan catalán y castellano). */
export const norm = (v: string | null | undefined): string =>
  (v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

const TYPE = (a: Input) => (a.type ?? '').trim().toUpperCase()

const RE = {
  committee: /\bcomit/,
  emergency: /^atencio?\S* a urg/,
  emergencyUnit: /\burgenc/,
  vhir: /\bvhir\b|institut de recerca|instituto de investigacion/,
  pet: /\bpet\b|pet-tc|pet\/tc|medicina nuclear|gammagraf/,
  pediatric: /pediatr|infantil/,
  imaging: /\b(tc|tac|rm|rmn|ressonancia|resonancia|ecografia|radiografia|rx|mamografia)\b|ecograf/,
  colonoscopy: /colonoscop/,
  radiotherapy: /radioterap|\brt\b/,
  treatment: /quirurg|quirofan|cirurg|cirug|intervencio|stent|quimioterap|\bqt\b/,
  consultation: /^(primera visita|visita|consulta)\b/,
}

const PATHOLOGY_TYPES = new Set(['ANAT PATO', 'TAP', 'PATMOL'])
const IMAGING_TYPES = new Set(['RADIOLOG.', 'INJECCIO'])
/** Categorías que la regla de 6 (VHIR, Edificio Central) admite. */
const VHIR_CATEGORIES = new Set<StageCategory>(['laboratory', 'imaging', 'nuclear', 'radiotherapy', 'treatment', 'consultation', 'endoscopy'])

type Hit = { category: StageCategory; building: string | null; rule: string; tentative?: boolean; reason?: string }

/** Categoría de la prestación sin mirar el lugar (niveles 2 y 3). Varias categorías distintas = ambigua. */
function categories(a: Input): StageCategory[] {
  const t = TYPE(a)
  const d = norm(a.description)
  const org = `${norm(a.service)} ${norm(a.unit_manager)} ${norm(a.unit_requester)}`
  const out = new Set<StageCategory>()
  if (PATHOLOGY_TYPES.has(t)) out.add('pathology')
  const nuclear = t === 'MED. NUCL' || RE.pet.test(d)
  if (nuclear) out.add('nuclear')
  const imaging = !nuclear && (IMAGING_TYPES.has(t) || RE.imaging.test(d))
  if (imaging) out.add(RE.pediatric.test(org) ? 'pediatric_imaging' : 'imaging')
  if (t === 'LABORATOR') out.add('laboratory')
  if (RE.colonoscopy.test(d)) out.add('endoscopy')
  if (RE.radiotherapy.test(d)) out.add('radiotherapy')
  if (t === 'PROCED IQ' || RE.treatment.test(d)) out.add('treatment')
  if (RE.consultation.test(d)) out.add('consultation')
  return [...out]
}

const LEVEL2: Partial<Record<StageCategory, Omit<Hit, 'category'>>> = {
  pathology: { building: '5B', rule: 'anatomia-patologica->5B' },
  nuclear: { building: '1C', rule: 'medicina-nuclear->1C' },
  pediatric_imaging: { building: '2A', rule: 'imagen-pediatrica->2A (dudosa)', tentative: true },
}
const LEVEL3: Partial<Record<StageCategory, Omit<Hit, 'category'>>> = {
  laboratory: { building: '1B', rule: 'analitica->1B' },
  imaging: { building: '1B', rule: 'imagen->1B' },
  treatment: { building: '1A', rule: 'tratamiento-cirugia->1A' },
  consultation: { building: '17', rule: 'consulta-externa->17' },
  endoscopy: { building: null, rule: 'colonoscopia-sin-VHIR', reason: 'Solo la regla de 6 (VHIR) sitúa colonoscopias y no hay evidencia de VHIR.' },
  radiotherapy: { building: null, rule: 'radioterapia-sin-VHIR', reason: 'Solo la regla de 6 (VHIR) sitúa la radioterapia y no hay evidencia de VHIR.' },
}

const undetermined = (category: StageCategory, rule: string, reason: string): Placement => ({ category, building: null, rule, reason })

export function placeActivity(a: Input): Placement {
  const d = norm(a.description)
  const manager = norm(a.unit_manager)
  // Nivel 1
  if (RE.committee.test(d)) return { category: 'committee', building: '1A', rule: 'comite->1A' }
  if (RE.emergency.test(d) || RE.emergencyUnit.test(manager)) return { category: 'emergency', building: 'U1', rule: 'urgencias->U1' }
  const cats = categories(a)
  const vhir = RE.vhir.test(`${manager} ${norm(a.agenda)} ${norm(a.performer)}`)
  if (vhir) {
    if (cats.length === 1 && VHIR_CATEGORIES.has(cats[0])) return { category: cats[0], building: '6', rule: 'VHIR->6' }
    return undetermined(cats.length === 1 ? cats[0] : 'other', 'VHIR-sin-categoria', 'Consta VHIR, pero la prestación no es de las categorías que la regla de 6 admite o es ambigua.')
  }
  if (cats.length === 0) return undetermined('other', 'sin-regla', 'Ninguna regla reconoce el tipo o la descripción.')
  // Nivel 2 gana al 3; dentro de un nivel, edificios distintos = ambigua.
  for (const level of [LEVEL2, LEVEL3]) {
    const hits = cats.filter((c) => level[c]).map((c): Hit => ({ category: c, ...level[c]! }))
    if (hits.length === 0) continue
    const buildings = new Set(hits.map((h) => h.building))
    if (buildings.size > 1 || hits.some((h) => h.building === null) && hits.length > 1) {
      return undetermined(hits[0].category, 'ambigua', `Encaja en varias reglas (${hits.map((h) => CATEGORY_LABEL[h.category]).join(', ')}).`)
    }
    const h = hits[0]
    return h.building === null ? undetermined(h.category, h.rule, h.reason ?? 'Sin regla de ubicación.') : { category: h.category, building: h.building, rule: h.rule, ...(h.tentative ? { tentative: true } : null) }
  }
  return undetermined(cats[0], 'sin-regla', 'Ninguna regla de ubicación cubre esta categoría.')
}
