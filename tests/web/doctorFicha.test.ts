// Formato de la ficha del paciente (vista del médico). node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { formatDays, formatGap, formatRange, formatStamp, shortId, typeTone } from '../../web/src/components/doctors/ficha.ts'

test('la marca temporal se separa en fecha y hora, en formato español', () => {
  assert.deepEqual(formatStamp('2024-01-02T09:30:00'), { date: '02/01/2024', time: '09:30', iso: '2024-01-02T09:30:00' })
  // Sin hora en el fichero: no se inventa «00:00».
  assert.deepEqual(formatStamp('2024-01-02T00:00:00', false), { date: '02/01/2024', time: null, iso: '2024-01-02T00:00:00' })
  assert.equal(formatStamp(null), null)
  assert.equal(formatStamp(undefined), null)
  assert.equal(formatStamp('no es una fecha'), null)
})

test('el rango usa solo fechas y colapsa si es el mismo día', () => {
  assert.equal(formatRange('2024-01-02T09:30:00', '2024-01-19T10:00:00'), '02/01/2024 – 19/01/2024')
  assert.equal(formatRange('2024-01-02T09:30:00', '2024-01-02T18:00:00'), '02/01/2024')
  assert.equal(formatRange(null, '2024-01-19T10:00:00'), null)
  assert.equal(formatRange('2024-01-02T09:30:00', null), null)
})

test('el intervalo publicado usa dos unidades como máximo', () => {
  assert.equal(formatGap(601200), '6 d 23 h') // max_gap del fixture sintético
  assert.equal(formatGap(434700), '5 d') // median_gap: las horas sobrantes no llegan a 1
  assert.equal(formatGap(9000), '2 h 30 min')
  assert.equal(formatGap(7200), '2 h')
  assert.equal(formatGap(2700), '45 min')
  assert.equal(formatGap(0), 'mismo instante')
  assert.equal(formatGap(null), null)
  assert.equal(formatGap(undefined), null)
})

test('los días publicados conservan el decimal solo si existe', () => {
  assert.equal(formatDays(17), '17 días')
  assert.equal(formatDays(1), '1 día')
  assert.equal(formatDays(0.5), '0,5 días')
  assert.equal(formatDays(null), null)
})

test('los identificadores largos se acortan y los cortos no se tocan', () => {
  assert.equal(shortId('5C8BC443D5C60DC1A34D561B4995AE56'), '5C8BC443D5C6…')
  assert.equal(shortId('AB12'), 'AB12')
  assert.equal(shortId('5C8BC443D5C60DC1', 4), '5C8B…')
})

test('la familia de prestación se deduce del tipo publicado', () => {
  assert.equal(typeTone('ADMINIST.'), 'admin')
  assert.equal(typeTone('LABORATOR'), 'lab')
  assert.equal(typeTone('RADIOLOG.'), 'imaging')
  assert.equal(typeTone('PROVES'), 'test')
  assert.equal(typeTone('INFERMERI'), 'nursing')
  assert.equal(typeTone('laboratori de sang'), 'lab')
  assert.equal(typeTone('OTRA COSA'), 'other')
  assert.equal(typeTone(null), 'other')
})
