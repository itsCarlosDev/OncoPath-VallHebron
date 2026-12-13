// Explorador de pacientes y recorrido (reto 1): estado en la URL, formato de intervalos, línea temporal y cliente. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  INITIAL_EXPLORER,
  explorerSearch,
  formatDays,
  formatGap,
  gapLevel,
  nextPatientSort,
  parseExplorerState,
  shortCode,
  toPatientQuery,
  typeColor,
  visibleTimeline,
} from '../../web/src/lib/patientJourney.ts'
import { fetchPatientJourney, isPatientJourney, isPatientList, patientQueryString } from '../../web/src/lib/patientsApi.ts'
import type { Activity } from '../../web/src/lib/patientsApi.ts'
import { groupRepeats, internalGaps, limitIncluding } from '../../web/src/lib/patientTimeline.ts'
import { visibleTimeline as timelineForGroups } from '../../web/src/lib/patientJourney.ts'

const NHC = 'AB12CD'

test('el estado del explorador sobrevive a la URL (ida y vuelta)', () => {
  const state = { ...INITIAL_EXPLORER, search: ' ab12 ', type: 'LABORATOR', diagnosis: 'C18', from: '2024-01-01', min: 3, sort: 'n_activities' as const, dir: 'desc' as const, page: 2, size: 50 }
  const url = explorerSearch(state)
  const back = parseExplorerState(url)
  assert.equal(back.search, 'ab12')
  assert.equal(back.type, 'LABORATOR')
  assert.equal(back.diagnosis, 'C18')
  assert.equal(back.from, '2024-01-01')
  assert.equal(back.min, 3)
  assert.deepEqual([back.sort, back.dir, back.page, back.size], ['n_activities', 'desc', 2, 50])
  assert.equal(explorerSearch(INITIAL_EXPLORER), '')
})

test('abrir un paciente conserva los filtros y volver los recupera', () => {
  const list = { ...INITIAL_EXPLORER, type: 'PROVES', page: 4 }
  const open = parseExplorerState(explorerSearch({ ...list, nhc: 'ab12cd' }))
  assert.equal(open.nhc, NHC)
  assert.equal(open.type, 'PROVES')
  const back = parseExplorerState(explorerSearch({ ...open, nhc: null }))
  assert.equal(back.nhc, null)
  assert.equal(back.page, 4)
})

test('la URL inválida vuelve a los valores por defecto', () => {
  const s = parseExplorerState('?sort=drop&size=7&page=-1&from=2024-13&nhc=zz!&min=0')
  assert.deepEqual([s.sort, s.size, s.page, s.from, s.nhc, s.min], [null, 25, 0, '', null, null])
})

test('consulta al servidor con paginación y orden', () => {
  const q = toPatientQuery({ ...INITIAL_EXPLORER, search: 'ab 12', page: 3, size: 25, sort: 'first_at', dir: 'asc' })
  assert.equal(q.search, 'ab12')
  assert.equal(q.offset, 75)
  assert.equal(q.limit, 25)
  assert.equal(patientQueryString({ search: 'x', offset: 0, limit: 25, activity_type: undefined }), '?search=x&offset=0&limit=25')
  assert.deepEqual(nextPatientSort({ ...INITIAL_EXPLORER, sort: 'nhc', dir: 'desc' }, 'nhc'), { sort: null, dir: 'asc' })
})

test('intervalos legibles entre actividades', () => {
  assert.equal(formatGap(null), '—')
  assert.equal(formatGap(0), 'mismo momento')
  assert.equal(formatGap(20 * 60), '+20 min')
  assert.equal(formatGap(3 * 3600), '+3 h')
  assert.equal(formatGap(86_400), '+1 día')
  assert.equal(formatGap(6 * 86_400 + 3600), '+6 días')
  assert.equal(formatDays(17), '17 días')
  assert.match(formatDays(400), /^400 días \(≈ 13,1 meses\)$/)
  assert.deepEqual([gapLevel(0), gapLevel(86_400), gapLevel(10 * 86_400), gapLevel(40 * 86_400)], ['none', 'short', 'medium', 'long'])
  assert.equal(shortCode('0123456789ABCDEF', 10), '0123456789…')
})

const act = (row: number, type: string, since: number, episode = 'E1'): Activity => ({
  index: row, row, episode, activity_id: null, performed_at: '2024-01-01T00:00:00', ordered_at: null, type, code: null, description: type,
  status: null, service_code: null, service: null, unit_requester_code: null, unit_requester: null, unit_manager_code: null,
  unit_manager: null, plan: null, diagnosis_episode: null, diagnosis_order: null, performer: null, agenda: null,
  gap_seconds: null, since_start_seconds: since, wait_seconds: null,
})

test('la línea temporal recalcula el intervalo entre actividades visibles', () => {
  const acts = [act(1, 'A', 0), act(2, 'B', 100), act(3, 'A', 250, 'E2')]
  const all = visibleTimeline(acts, new Set())
  assert.deepEqual(all.map((i) => i.visibleGap), [null, 100, 150])
  assert.deepEqual(all.map((i) => i.episodeChanged), [false, false, true])
  const onlyA = visibleTimeline(acts, new Set(['B']))
  assert.deepEqual(onlyA.map((i) => [i.activity.row, i.visibleGap]), [[1, null], [3, 250]])
})

test('color estable por tipo', () => {
  assert.equal(typeColor('LABORATOR'), typeColor('LABORATOR'))
  assert.equal(typeColor('B', ['A', 'B']), '#10b981') // segundo color de la paleta
  assert.notEqual(typeColor('A', ['A', 'B']), typeColor('B', ['A', 'B']))
})

test('el cliente valida la forma de las respuestas', async () => {
  assert.equal(isPatientList({ synthetic: true, source: 'sample', offset: 0, limit: 25, total: 0, sort: 'nhc', sort_dir: 'asc', patients: [] }), true)
  assert.equal(isPatientList({ synthetic: true, source: 'sample', offset: 0, limit: 25, total: 1, sort: 'nhc', sort_dir: 'asc', patients: [{ nhc: 'no-hex' }] }), false)
  assert.equal(isPatientJourney({ nhc: NHC }), false)
  await assert.rejects(fetchPatientJourney('../x'), /no válido/)
})

test('sin hora en el fichero se muestra «hora no disponible» y el intervalo solo a nivel de día', async () => {
  const { formatDateTime, formatGap, visibleTimeline } = await import('../../web/src/lib/patientJourney.ts')
  assert.match(formatDateTime('2025-03-01T00:00:00', false), /hora no disponible/)
  assert.doesNotMatch(formatDateTime('2025-03-01T00:00:00', false), /00:00/)
  assert.match(formatDateTime('2025-03-05T10:30:00', true), /10:30/)
  assert.match(formatGap(4 * 86_400 + 37_800, false), /≈ \+4 días \(solo fecha\)/)
  assert.equal(formatGap(3 * 3600, true), '+3 h')
  assert.equal(formatGap(0, false), 'mismo día (solo fecha)')
  const base = { index: 0, row: 1, episode: 'E', activity_id: null, performed_at: null, ordered_at: null, type: 'A', code: null, description: null, status: null, service_code: null, service: null, unit_requester_code: null, unit_requester: null, unit_manager_code: null, unit_manager: null, plan: null, diagnosis_episode: null, diagnosis_order: null, performer: null, agenda: null, gap_seconds: null, since_start_seconds: 0, wait_seconds: null }
  const items = visibleTimeline([{ ...base, time_known: false }, { ...base, row: 2, since_start_seconds: 86_400, time_known: true }, { ...base, row: 3, since_start_seconds: 90_000, time_known: true }], new Set())
  assert.deepEqual(items.map((i) => i.visibleGapExact), [false, false, true])
})

test('agrupación: más de 100 eventos, sin perder ninguno, ni su orden, fecha o intervalo', () => {
  const activities = Array.from({ length: 150 }, (_, i) => ({
    row: i, index: i, episode: i < 120 ? 'E1' : 'E2', type: i % 50 < 40 ? 'LAB' : 'VIS', description: i % 50 < 40 ? 'Analítica' : `Visita ${i}`,
    since_start_seconds: i * 86_400, time_known: true, performed_at: `2024-01-01T00:00:00`,
  })) as unknown as Activity[]
  const items = timelineForGroups(activities, new Set())
  const groups = groupRepeats(items)
  assert.deepEqual(groups.flatMap((g) => g.items), items)
  assert.equal(groups.length, 34) // 3 rachas (una partida por el episodio) + 30 sueltas
  assert.equal(groups[0].items.length, 40)
  assert.deepEqual(internalGaps(groups[0]), { min: 86_400, max: 86_400, exact: true, known: 39 })
  // un cambio de episodio nunca queda escondido dentro de un grupo
  assert.ok(groups.every((g) => g.items.slice(1).every((i) => !i.episodeChanged)))
  assert.ok(groups.some((g) => g.items[0].activity.row === 120))
})

test('agrupación: repeticiones no consecutivas siguen separadas', () => {
  const activities = ['A', 'B', 'A'].map((description, i) => ({ row: i, index: i, episode: 'E', type: 'T', description, since_start_seconds: i, time_known: true })) as unknown as Activity[]
  assert.equal(groupRepeats(timelineForGroups(activities, new Set())).length, 3)
  assert.equal(internalGaps(groupRepeats(timelineForGroups(activities, new Set()))[0]), null)
})

test('agrupación: ocultar un tipo no une repeticiones separadas por la actividad oculta', () => {
  const activities = ['A', 'B', 'A', 'A'].map((description, i) => ({ row: i, index: i, episode: 'E', type: description, description, since_start_seconds: i, time_known: true })) as unknown as Activity[]
  const keys = (hidden: Set<string>) => groupRepeats(timelineForGroups(activities, hidden)).map((g) => [g.key, g.items.length])
  assert.deepEqual(keys(new Set()), [[0, 1], [1, 1], [2, 2]])
  assert.deepEqual(keys(new Set(['B'])), [[0, 1], [2, 2]]) // las claves de grupo se conservan al ocultar y mostrar
})

test('paginación: la actividad seleccionada siempre entra en lo visible', () => {
  const groups = Array.from({ length: 100 }, (_, i) => ({ key: i, items: [{ activity: { row: i } }] })) as unknown as Parameters<typeof limitIncluding>[0]
  assert.equal(limitIncluding(groups, null, 40, 40), 40)
  assert.equal(limitIncluding(groups, 39, 40, 40), 40)
  assert.equal(limitIncluding(groups, 40, 40, 40), 80)
  assert.equal(limitIncluding(groups, 99, 40, 40), 120)
  assert.equal(limitIncluding(groups, 5, 100, 40), 100)
})
