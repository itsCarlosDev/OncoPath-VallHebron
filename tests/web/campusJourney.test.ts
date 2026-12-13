// Mapa del Administrador: prestación -> edificio, etapas, buscador NHC y «Play». Solo datos sintéticos inventados aquí
// (NHC ficticio en hexadecimal, sin relación con pacientes reales). node --test tests/web/
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import paths from '../../web/src/lib/campus/campusPaths.json' with { type: 'json' }
import { CampusGraph } from '../../web/src/lib/campus/campusRouting.ts'
import type { CampusGraphData } from '../../web/src/lib/campus/campusRouting.ts'
import { JourneyController, visibleRoute } from '../../web/src/lib/campus/journeyController.ts'
import type { Clock, ControllerState } from '../../web/src/lib/campus/journeyController.ts'
import { journeyToStages } from '../../web/src/lib/campus/journeyStages.ts'
import { MAX_TOTAL_MS, REDUCED_TIMING, TIMING, frameAt, timingFor, totalMs } from '../../web/src/lib/campus/playback.ts'
import { placeActivity } from '../../web/src/lib/campus/stageMapping.ts'
import { PatientsApiError, fetchPatientJourney } from '../../web/src/lib/patientsApi.ts'
import type { Activity, PatientJourney } from '../../web/src/lib/patientsApi.ts'

const FAKE_NHC = 'F00D'
const graph = new CampusGraph(paths as CampusGraphData)

let row = 0
const act = (over: Partial<Activity> = {}): Activity => {
  row++
  return {
    index: row, row, episode: 'E1', activity_id: null, performed_at: null, ordered_at: null, type: null, code: null, description: null,
    status: 'Informada', service_code: null, service: 'Servei sintetic', unit_requester_code: null, unit_requester: null, unit_manager_code: null,
    unit_manager: null, plan: null, diagnosis_episode: null, diagnosis_order: null, performer: null, agenda: null, gap_seconds: null,
    time_known: true, gap_exact: true, since_start_seconds: null, wait_seconds: null, ...over,
  }
}
const at = (day: number, hour = 9, over: Partial<Activity> = {}): Activity =>
  act({ performed_at: `2025-01-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00`, since_start_seconds: (day - 1) * 86_400 + hour * 3600, ...over })

const journey = (activities: Activity[], undated: Activity[] = []): PatientJourney => ({
  synthetic: true, source: 'synthetic', nhc: FAKE_NHC,
  summary: {
    n_activities: activities.length, n_dated: activities.length, n_undated: undated.length, n_episodes: 1, n_types: 1, first_at: null, last_at: null,
    duration_days: null, main_diagnosis: null, main_type: null, diagnosis_codes: [], median_gap_seconds: null, max_gap_seconds: null,
    by_type: [], by_service: [], by_status: [], episodes: [],
  },
  truncated: false, activities, undated,
})

// Recorrido sintético: consulta (17) -> analítica (1B) -> TC (1B, mismo día: se agrupa) -> PET-TC (1C) -> biopsia (5B) -> comité (1A) -> cirugía (1A).
const SAMPLE = () => [
  at(1, 9, { type: 'ADMINIST.', description: 'Primera visita' }),
  at(2, 8, { type: 'LABORATOR', description: 'Analitica sintetica' }),
  at(2, 10, { type: 'RADIOLOG.', description: "TC d'abdomen amb contrast" }),
  at(5, 9, { type: 'MED. NUCL', description: 'PET-TC sintetic' }),
  at(7, 9, { type: 'TAP', description: 'Mostra sintetica' }),
  at(9, 12, { type: 'ADMINIST.', description: 'Comitè sintètic' }),
  at(12, 8, { type: 'PROCED IQ', description: 'Procediment sintetic' }),
]

// ------------------------------------------------------------------ reglas

test('reglas: cada categoría va a su edificio', () => {
  const b = (over: Partial<Activity>) => placeActivity(act(over)).building
  assert.equal(b({ type: 'LABORATOR', description: 'Hemograma' }), '1B')
  assert.equal(b({ type: 'RADIOLOG.', description: 'Ecografia abdominal' }), '1B')
  assert.equal(b({ type: 'PROCED IQ', description: 'Intervencio' }), '1A')
  assert.equal(b({ type: 'TENOINV', description: 'Quimioteràpia 3h' }), '1A')
  assert.equal(b({ type: 'MED. NUCL', description: 'PET-TC cos sencer' }), '1C')
  assert.equal(b({ type: 'ADMINIST.', description: 'Visita successiva' }), '17')
  assert.equal(b({ type: 'TAP', description: 'HE (HEMATOXILINA-EOSINA)' }), '5B')
  assert.equal(b({ type: 'ANAT PATO', description: 'Biopsia' }), '5B')
  assert.equal(b({ type: 'ADMINIST.', description: 'Avaluació comitè' }), '1A')
  assert.equal(b({ type: 'ADMINIST.', description: 'Atenció a urgències' }), 'U1')
})

test('reglas: prioridad explícita (específica gana a general; nivel 1 gana a todo)', () => {
  // PET-TC contiene «TC», pero medicina nuclear (nivel 2) gana a imagen (nivel 3).
  assert.equal(placeActivity(act({ type: 'RADIOLOG.', description: 'PET-TC' })).building, '1C')
  // VHIR con una categoría de la regla de 6 -> 6 (aunque la imagen general sea 1B).
  assert.deepEqual(placeActivity(act({ type: 'RADIOLOG.', description: 'TC torax', unit_manager: 'VHIR Unitat assajos' })), { category: 'imaging', building: '6', rule: 'VHIR->6' })
  assert.equal(placeActivity(act({ type: 'PROVES', description: 'Colonoscopia', agenda: 'Agenda VHIR' })).building, '6')
  // Comité gana aunque la descripción mencione otra prueba; solo se muestra «Comité».
  const committee = placeActivity(act({ type: 'RADIOLOG.', description: 'Comitè de tumors TC' }))
  assert.equal(committee.building, '1A')
  assert.equal(committee.category, 'committee')
})

test('reglas: casos ambiguos o sin regla quedan sin ubicación (sin palabras genéricas)', () => {
  const none = (over: Partial<Activity>) => {
    const p = placeActivity(act(over))
    assert.equal(p.building, null, JSON.stringify(over))
    assert.ok(p.reason)
    return p
  }
  // Imagen (1B) + stent (tratamiento, 1A) en el mismo nivel -> ambigua.
  assert.equal(none({ type: 'RADIOLOG.', description: 'Col·locació stent guiada per TC' }).rule, 'ambigua')
  // Colonoscopia y radioterapia solo se sitúan con evidencia VHIR.
  none({ type: 'PROVES', description: 'Colonoscòpia' })
  none({ type: 'TENOINV', description: 'Radioteràpia sessió' })
  // Tipos o descripciones genéricas.
  none({ type: 'INFERMERI', description: 'Cura' })
  none({ type: 'ADMINIST.', description: 'Tràmit administratiu' })
  none({ type: null, description: null })
  // «Servicio de urgencias» como SOLICITANTE no sitúa la prestación en U1.
  none({ type: 'INFERMERI', description: 'Cura', service: 'Urgències' })
  // VHIR sin categoría admitida -> no determinada.
  none({ type: 'INFERMERI', description: 'Cura', unit_manager: 'VHIR' })
})

test('reglas: imagen pediátrica en 2A queda marcada como dudosa', () => {
  const p = placeActivity(act({ type: 'RADIOLOG.', description: 'Ecografia', unit_manager: 'Radiologia pediàtrica' }))
  assert.equal(p.building, '2A')
  assert.equal(p.tentative, true)
})

// ------------------------------------------------------------------ etapas

test('etapas: orden cronológico, agrupación por día y edificio, sin datos clínicos de más', () => {
  const { stages } = journeyToStages(journey(SAMPLE()))
  assert.deepEqual(stages.map((s) => s.building), ['17', '1B', '1C', '5B', '1A', '1A'])
  assert.equal(stages[1].count, 2)
  assert.equal(stages[1].label, 'Analítica · Prueba de imagen')
  assert.equal(stages[4].label, 'Comité')
  assert.deepEqual(stages.map((s) => s.order), [1, 2, 3, 4, 5, 6])
  // Solo campos mínimos: nada de descripción, diagnóstico, profesional ni códigos.
  assert.deepEqual(Object.keys(stages[0]).sort(), ['building', 'categories', 'count', 'day', 'label', 'order', 'orderUncertain', 'reason', 'tentative', 'time'])
  assert.ok(!JSON.stringify(stages).includes('sintetic'))
})

test('etapas: orden incierto (misma hora o mismo día sin hora) y prestaciones sin fecha o anuladas', () => {
  const info = journeyToStages(
    journey(
      [
        at(1, 9, { type: 'ADMINIST.', description: 'Visita' }),
        at(1, 9, { type: 'LABORATOR', description: 'Analitica' }),
        at(3, 0, { type: 'MED. NUCL', description: 'PET', time_known: false }),
        at(3, 11, { type: 'TAP', description: 'Mostra' }),
        at(4, 9, { type: 'LABORATOR', description: 'Analitica', status: 'Anul·lada' }),
        act({ type: 'LABORATOR', description: 'Sense data' }),
      ],
      [act({ type: 'LABORATOR' })],
    ),
  )
  assert.deepEqual(info.stages.map((s) => [s.building, s.orderUncertain]), [['17', false], ['1B', true], ['1C', false], ['5B', true]])
  assert.equal(info.stages[2].time, null, 'sin hora: no se inventa 00:00')
  assert.equal(info.undated, 2)
  assert.equal(info.cancelled, 1)
})

// ------------------------------------------------------------------ controlador (búsqueda y Play)

class FakeClock implements Clock {
  t = 0
  private next = 1
  readonly pending = new Map<number, () => void>()
  now = () => this.t
  request = (cb: () => void) => {
    const id = this.next++
    this.pending.set(id, cb)
    return id
  }
  cancel = (id: number) => void this.pending.delete(id)
  /** Avanza el reloj y ejecuta los fotogramas pendientes (uno por llamada, como requestAnimationFrame). */
  advance(ms: number) {
    this.t += ms
    const cbs = [...this.pending.values()]
    this.pending.clear()
    cbs.forEach((cb) => cb())
  }
}

function setup(fetchJourney: (nhc: string, signal: AbortSignal) => Promise<PatientJourney>, reduced = false) {
  const clock = new FakeClock()
  const calls: string[] = []
  const c = new JourneyController({
    fetchJourney: (nhc, signal) => {
      calls.push(nhc)
      return fetchJourney(nhc, signal)
    },
    graph: async () => graph,
    clock,
    reducedMotion: () => reduced,
  })
  return { c, clock, calls }
}

const routeStages = (s: ControllerState) => (s.search.status === 'ready' ? s.search.info.stages.map((x) => x.building) : null)

test('búsqueda válida: carga el recorrido y lo dibuja en orden sobre tramos verificables', async () => {
  const { c, calls } = setup(async () => journey(SAMPLE()))
  c.setQuery(` ${FAKE_NHC.toLowerCase()} `)
  await c.search()
  assert.deepEqual(calls, ['f00d'])
  const s = c.getState()
  assert.equal(s.search.status, 'ready')
  assert.deepEqual(routeStages(s), ['17', '1B', '1C', '5B', '1A', '1A'])
  const route = visibleRoute(s)
  const legs = [...new Set(route.features.map((f) => f.properties.leg))]
  assert.deepEqual(legs, [1, 2, 3, 4], 'un tramo por cambio de edificio, en orden; 1A -> 1A no dibuja nada')
  for (const f of route.features) {
    const cs = f.geometry.coordinates
    for (let i = 1; i < cs.length; i++) assert.equal(graph.hasEdge(cs[i - 1], cs[i]), f.properties.kind, 'cada segmento existe en la red OSM')
  }
})

test('búsquedas vacías, inválidas, inexistentes o fallidas no muestran ruta ni datos', async () => {
  const fail = (status: number | null, message = 'x') => async () => {
    throw new PatientsApiError(message, status)
  }
  for (const [query, fetcher, status] of [
    ['', fail(500), 'invalid'],
    ['   ', fail(500), 'invalid'],
    ['no-hex!', fail(500), 'invalid'],
    [FAKE_NHC, fail(404, 'No encontrado'), 'not_found'],
    [FAKE_NHC, fail(503, 'Servicio no disponible'), 'error'],
    [FAKE_NHC, async () => journey([]), 'empty'],
    [FAKE_NHC, async () => journey([], [act({ type: 'LABORATOR' })]), 'empty'],
  ] as const) {
    const { c, calls } = setup(fetcher)
    c.setQuery(query)
    await c.search()
    const s = c.getState()
    assert.equal(s.search.status, status, `${JSON.stringify(query)} -> ${s.search.status}`)
    assert.equal(visibleRoute(s).features.length, 0)
    if (status === 'invalid') assert.equal(calls.length, 0, 'sin petición')
    c.play()
    assert.equal(c.getState().play, 'idle', 'Play no hace nada sin recorrido')
  }
})

test('Play: primero la primera etapa, después cada tramo en orden; pausa, reanudación y reinicio', async () => {
  const { c, clock } = setup(async () => journey(SAMPLE()))
  c.setQuery(FAKE_NHC)
  await c.search()
  const n = 6
  c.play()
  let s = c.getState()
  assert.equal(s.play, 'playing')
  assert.deepEqual(s.frame, { active: 0, progress: 1, done: false })
  assert.equal(visibleRoute(s).features.length, 0, 'al empezar no hay tramos dibujados')
  clock.advance(TIMING.firstMs + TIMING.drawMs / 2)
  s = c.getState()
  assert.equal(s.frame?.active, 1)
  assert.ok(s.frame!.progress > 0.4 && s.frame!.progress < 0.6, 'el tramo hacia la etapa 2 se está dibujando')
  assert.deepEqual([...new Set(visibleRoute(s).features.map((f) => f.properties.leg))], [1])
  // Pausa: el tiempo pasa pero la reproducción no avanza.
  c.pause()
  const paused = c.getState().frame
  clock.advance(10_000)
  assert.equal(c.getState().play, 'paused')
  assert.deepEqual(c.getState().frame, paused)
  // Reanuda donde estaba.
  c.resume()
  clock.advance(TIMING.drawMs + TIMING.dwellMs)
  assert.equal(c.getState().frame?.active, 2)
  // Hasta el final: recorrido completo visible y se puede seleccionar una etapa.
  for (let i = 0; i < 20; i++) clock.advance(1000)
  s = c.getState()
  assert.equal(s.play, 'done')
  assert.equal(s.frame, null)
  assert.deepEqual([...new Set(visibleRoute(s).features.map((f) => f.properties.leg))], [1, 2, 3, 4])
  c.select(3)
  assert.equal(c.getState().selected, 3)
  assert.ok(visibleRoute(c.getState()).features.some((f) => f.properties.leg === 3 && f.properties.active))
  // Reinicio durante la reproducción: vuelve al recorrido completo sin animación pendiente.
  c.play()
  clock.advance(500)
  c.reset()
  assert.equal(c.getState().play, 'idle')
  assert.equal(c.getState().frame, null)
  assert.equal(clock.pending.size, 0)
  assert.equal(totalMs(n, TIMING), TIMING.firstMs + 5 * (TIMING.drawMs + TIMING.dwellMs))
})

test('recorridos largos: la reproducción se acorta a un máximo fijo sin cambiar el orden', () => {
  assert.deepEqual(timingFor(6, false), TIMING)
  for (const reduced of [false, true]) {
    const t = timingFor(337, reduced)
    assert.ok(Math.abs(totalMs(337, t) - MAX_TOTAL_MS) < 1)
    let prev = -1
    for (let ms = 0; ms <= MAX_TOTAL_MS; ms += 97) {
      const f = frameAt(ms, 337, t)
      assert.ok(f.active >= prev)
      prev = f.active
    }
    assert.equal(prev, 336)
  }
})

test('si no carga la red de caminos se muestra un error, no una ruta', async () => {
  const c = new JourneyController({
    fetchJourney: async () => journey(SAMPLE()),
    graph: () => Promise.reject(new TypeError('chunk')),
    clock: new FakeClock(),
    reducedMotion: () => false,
  })
  c.setQuery(FAKE_NHC)
  await c.search()
  assert.equal(c.getState().search.status, 'error')
  assert.equal(visibleRoute(c.getState()).features.length, 0)
})

test('prefers-reduced-motion: mismo orden, sin dibujo progresivo', async () => {
  const { c, clock } = setup(async () => journey(SAMPLE()), true)
  c.setQuery(FAKE_NHC)
  await c.search()
  c.play()
  assert.equal(c.getState().reducedMotion, true)
  clock.advance(REDUCED_TIMING.firstMs + 1)
  assert.deepEqual(c.getState().frame, { active: 1, progress: 1, done: false }, 'el tramo aparece entero, sin animación')
  for (let k = 1; k < 6; k++) {
    const f = frameAt(REDUCED_TIMING.firstMs + (k - 1) * REDUCED_TIMING.dwellMs + 1, 6, REDUCED_TIMING)
    assert.equal(f.progress, 1)
    assert.equal(f.active, k)
  }
})

test('limpiar o buscar de nuevo retira la ruta y cancela la animación; desmontar no notifica más', async () => {
  let resolveSlow: (j: PatientJourney) => void = () => undefined
  let first = true
  const { c, clock } = setup((_nhc, signal) => {
    if (first) {
      first = false
      return Promise.resolve(journey(SAMPLE()))
    }
    return new Promise((resolve, reject) => {
      resolveSlow = resolve
      signal.addEventListener('abort', () => reject(new DOMException('Cancelada', 'AbortError')))
    })
  })
  c.setQuery(FAKE_NHC)
  await c.search()
  c.play()
  clock.advance(1500)
  // Nueva búsqueda: la ruta anterior desaparece y la animación se cancela.
  c.setQuery('BEEF')
  const pending = c.search()
  let s = c.getState()
  assert.equal(s.search.status, 'loading')
  assert.equal(s.play, 'idle')
  assert.equal(clock.pending.size, 0)
  assert.equal(visibleRoute(s).features.length, 0)
  // Limpiar mientras carga: la respuesta tardía se descarta.
  c.clear()
  resolveSlow(journey(SAMPLE()))
  await pending
  s = c.getState()
  assert.equal(s.search.status, 'idle')
  assert.equal(s.query, '')
  // Desmontar: sin notificaciones después.
  const { c: c2 } = setup(() => new Promise((resolve) => setTimeout(() => resolve(journey(SAMPLE())), 5)))
  let notified = 0
  c2.subscribe(() => notified++)
  c2.setQuery(FAKE_NHC)
  const p2 = c2.search()
  const before = notified
  c2.detach()
  await p2
  assert.equal(notified, before)
})

// ------------------------------------------------------------------ privacidad

test('el NHC y los eventos clínicos solo van a la API propia; nada a servicios cartográficos externos', async () => {
  const urls: string[] = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(String(input))
    return new Response(JSON.stringify({ detail: 'No encontrado' }), { status: 404 })
  }) as typeof fetch
  try {
    await assert.rejects(fetchPatientJourney(FAKE_NHC), (e: unknown) => e instanceof PatientsApiError && e.status === 404)
  } finally {
    globalThis.fetch = original
  }
  assert.equal(urls.length, 1)
  assert.match(urls[0], /^(https?:\/\/[^/]+)?\/api\/patients\/F00D$/)
  // La red de rutas y el controlador no hacen peticiones: la ruta se calcula en local con números de edificio.
  const src = (p: string) => readFileSync(new URL(`../../web/src/${p}`, import.meta.url), 'utf8')
  for (const file of ['lib/campus/campusRouting.ts', 'lib/campus/journeyController.ts', 'lib/campus/journeyStages.ts', 'lib/campus/stageMapping.ts', 'lib/campus/loadCampusGraph.ts', 'components/campus/CampusJourneyLayer.tsx', 'components/campus/NhcJourneyPanel.tsx']) {
    const text = src(file)
    assert.doesNotMatch(text, /\bfetch\(|XMLHttpRequest|sendBeacon|https?:\/\//, file)
    assert.doesNotMatch(text, /console\.(log|info|debug|warn|error)/, `${file}: sin logs`)
    assert.doesNotMatch(text, /history\.|location\.(search|href|hash)|navigate\(/, `${file}: el NHC no va a la URL`)
  }
  // `route()` solo recibe números de edificio.
  assert.match(src('lib/campus/campusRouting.ts'), /route\(from: string, to: string\): Leg/)
  assert.match(src('lib/campus/journeyController.ts'), /graph\.route\(prev, s\.building\)/)
})
