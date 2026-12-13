// VH-3D-JOURNEY: recorrido del paciente en el campus 3D. Solo datos sintéticos inventados aquí (NHC ficticio).
import assert from 'node:assert/strict'
import test from 'node:test'
import paths from '../../web/src/lib/campus/campusPaths.json' with { type: 'json' }
import { CampusGraph } from '../../web/src/lib/campus/campusRouting.ts'
import type { CampusGraphData, Leg } from '../../web/src/lib/campus/campusRouting.ts'
import { JourneyController, stageLegs } from '../../web/src/lib/campus/journeyController.ts'
import type { Clock } from '../../web/src/lib/campus/journeyController.ts'
import type { Stage } from '../../web/src/lib/campus/journeyStages.ts'
import { CAMPUS_BUILDINGS } from '../../web/src/lib/campusBuildings.ts'
import type { Activity, PatientJourney } from '../../web/src/lib/patientsApi.ts'
import { GEO_ANCHORS, avatarAt, buildTrack, journeyProgress, lonLatToModel } from '../../web/src/components/hospital3d/journey3d.ts'

const graph = new CampusGraph(paths as CampusGraphData)

const stage = (order: number, building: string | null): Stage => ({
  order, building, categories: ['other' as Stage['categories'][number]], label: `Prestación sintética ${order}`, tentative: false,
  reason: building ? null : 'Ubicación no determinada.', day: '2025-01-01', time: '09:00', count: 1, orderUncertain: false,
})

test('lon/lat -> modelo: anclas verificadas (mediana ≤ 6 m, máximo ≤ 20 m)', () => {
  const errors = GEO_ANCHORS.map(([, lat, lng, x, z]) => {
    const p = lonLatToModel(lng, lat)
    return Math.hypot(p.x - x, p.z - z)
  }).sort((a, b) => a - b)
  const median = (errors[5] + errors[6]) / 2
  assert.ok(median <= 6, `mediana ${median.toFixed(1)} m`)
  assert.ok(errors[errors.length - 1] <= 20, `máximo ${errors[errors.length - 1].toFixed(1)} m`)
})

test('orientación: x ≈ norte y z ≈ este; los edificios del campus caen dentro del radio del modelo', () => {
  const at = (n: string) => {
    const b = CAMPUS_BUILDINGS.find((x) => x.number === n)!
    return lonLatToModel(b.lng, b.lat)
  }
  assert.ok(at('10').x > at('13').x, '10 (norte) tiene x mayor que 13 (sur)')
  assert.ok(at('4').z < at('17').z, '4 (oeste) tiene z menor que 17 (este)')
  for (const b of CAMPUS_BUILDINGS) {
    const p = lonLatToModel(b.lng, b.lat)
    assert.ok(Math.hypot(p.x, p.z) < 450, `${b.number} fuera del campus`)
  }
})

test('tramos 3D = tramos 2D: misma red, misma secuencia; el final de cada tramo es la parada', () => {
  const stages = [stage(1, '1B'), stage(2, '5A'), stage(3, '10')]
  const legs = stageLegs(stages, graph)
  const tracks = buildTrack(stages, legs, graph)
  assert.equal(tracks.length, 3)
  assert.equal(tracks[0].path, null)
  for (const i of [1, 2]) {
    const leg = legs[i] as Extract<Leg, { status: 'ok' }>
    assert.equal(leg.status, 'ok')
    const path = tracks[i].path!
    const last = leg.parts[leg.parts.length - 1].coords
    const end = lonLatToModel(last[last.length - 1][0], last[last.length - 1][1])
    assert.ok(Math.hypot(path[path.length - 1].x - end.x, path[path.length - 1].z - end.z) < 1e-6)
    // Densificada: ningún salto > 3 m (sigue el relieve, no atraviesa en línea recta).
    for (let k = 1; k < path.length; k++) assert.ok(Math.hypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z) <= 3.0001)
    // Longitud ≈ la del 2D (misma escala de la semejanza).
    const len = tracks[i].cumulative[tracks[i].cumulative.length - 1]
    assert.ok(Math.abs(len / leg.meters - 1) < 0.03, `longitud ${len} vs ${leg.meters}`)
  }
})

test('personaje: camina por la polilínea, mira hacia donde avanza y se detiene en la parada', () => {
  const stages = [stage(1, '1B'), stage(2, '10')]
  const tracks = buildTrack(stages, stageLegs(stages, graph), graph)
  const path = tracks[1].path!
  const walking = avatarAt(tracks, { active: 1, progress: 0.5, done: false }, 'playing')!
  assert.equal(walking.walking, true)
  assert.equal(walking.arrived, false)
  const nearest = Math.min(...path.map((p) => Math.hypot(p.x - walking.x, p.z - walking.z)))
  assert.ok(nearest <= 3, 'sobre el camino')
  const ahead = avatarAt(tracks, { active: 1, progress: 0.51, done: false }, 'playing')!
  const dir = Math.atan2(ahead.x - walking.x, ahead.z - walking.z)
  assert.ok(Math.abs(Math.atan2(Math.sin(dir - walking.rotationY), Math.cos(dir - walking.rotationY))) < 0.6, 'orientación')
  const arrived = avatarAt(tracks, { active: 1, progress: 1, done: false }, 'playing')!
  assert.deepEqual([arrived.walking, arrived.arrived, arrived.stage], [false, true, 1])
  assert.deepEqual([arrived.x, arrived.z], [tracks[1].stop!.x, tracks[1].stop!.z])
  const start = avatarAt(tracks, null, 'idle')!
  assert.deepEqual([start.x, start.z, start.stage], [tracks[0].stop!.x, tracks[0].stop!.z, null])
  const end = avatarAt(tracks, null, 'done')!
  assert.deepEqual([end.x, end.z], [tracks[1].stop!.x, tracks[1].stop!.z])
})

test('sin camino verificable: no hay polilínea ni interpolación; espera y aparece con aviso', () => {
  // 7 no tiene acceso cartografiado en la red: el 2D da `no-access`.
  const stages = [stage(1, '1B'), stage(2, '7'), stage(3, '10')]
  const legs = stageLegs(stages, graph)
  assert.equal(legs[1]?.status, 'no-access')
  const tracks = buildTrack(stages, legs, graph)
  assert.equal(tracks[1].path, null)
  assert.equal(tracks[1].stop, null)
  assert.match(tracks[1].limitation ?? '', /acceso cartografiado/)
  for (const progress of [0, 0.3, 0.99, 1]) {
    const p = avatarAt(tracks, { active: 1, progress, done: false }, 'playing')!
    assert.deepEqual([p.x, p.z, p.walking, p.arrived], [tracks[0].stop!.x, tracks[0].stop!.z, false, false])
    assert.ok(p.limitation)
  }
})

test('etapa sin ubicación: el personaje se queda en la última ubicación conocida', () => {
  const stages = [stage(1, '1B'), stage(2, null), stage(3, '1B')]
  const tracks = buildTrack(stages, stageLegs(stages, graph), graph)
  const p = avatarAt(tracks, { active: 1, progress: 1, done: false }, 'playing')!
  assert.deepEqual([p.x, p.z, p.walking, p.arrived], [tracks[0].stop!.x, tracks[0].stop!.z, false, false])
  assert.equal(p.limitation, 'Ubicación no determinada.')
  assert.equal(avatarAt(buildTrack([stage(1, null)], [null], graph), { active: 0, progress: 1, done: false }, 'playing'), null)
})

test('mismo edificio que la etapa anterior: llega sin desplazarse y muestra la prestación', () => {
  const stages = [stage(1, '1B'), stage(2, '1B')]
  const tracks = buildTrack(stages, stageLegs(stages, graph), graph)
  const p = avatarAt(tracks, { active: 1, progress: 0.2, done: false }, 'playing')!
  assert.deepEqual([p.walking, p.arrived, p.stage], [false, true, 1])
})

test('pausa: el reloj de playback.ts congela fotograma y progreso', async () => {
  let now = 0
  const queue: (() => void)[] = []
  const clock: Clock = { now: () => now, request: (cb) => queue.push(cb), cancel: () => {} }
  const act = (day: number, service: string): Activity => ({
    index: day, row: day, episode: 'E1', activity_id: null, performed_at: `2025-01-0${day}T09:00:00`, ordered_at: null, type: null, code: null,
    description: null, status: 'Informada', service_code: null, service, unit_requester_code: null, unit_requester: null, unit_manager_code: null,
    unit_manager: null, plan: null, diagnosis_episode: null, diagnosis_order: null, performer: null, agenda: null, gap_seconds: null,
    time_known: true, gap_exact: true, since_start_seconds: day * 86_400, wait_seconds: null,
  })
  const journey = { synthetic: true, source: 'synthetic', nhc: 'F00D', activities: [act(1, 'Laboratori'), act(2, 'Oncologia')], undated: [], truncated: false } as unknown as PatientJourney
  const c = new JourneyController({ fetchJourney: async () => journey, graph: async () => graph, clock, reducedMotion: () => false })
  c.setQuery('F00D')
  await c.search()
  assert.equal(c.getState().search.status, 'ready')
  const flush = () => queue.splice(0).forEach((cb) => cb())
  c.play()
  now = 1500
  flush()
  const before = c.getState().frame
  assert.ok(before && !before.done)
  c.pause()
  const p = journeyProgress(c.getState())
  now = 5000
  flush()
  assert.deepEqual(c.getState().frame, before)
  assert.equal(journeyProgress(c.getState()), p)
  c.resume()
  now = 5100
  flush()
  assert.ok(journeyProgress(c.getState()) > p)
  c.reset()
  assert.equal(c.getState().frame, null)
})
