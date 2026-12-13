// Mapa del Administrador: edificios de Vall d'Hebron con etiqueta de número/código y nombre accesible. node --test tests/web/
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { BUILDING_BY_NUMBER, CAMPUS_BUILDINGS, CAMPUS_GEOJSON, CODE_LABELS } from '../../web/src/lib/campusBuildings.ts'

const read = (p: string) => readFileSync(new URL(`../../web/src/${p}`, import.meta.url), 'utf8')

const EXPECTED = [
  'Hospital General – Hospitalización (1A)',
  'Hospital General – Consultas externas (1B)',
  'Hospital General – Consultas externas (1C)',
  'Hospital Infantil – Consultas externas (2A)',
  'Hospital Infantil – Hospitalización (2B)',
  'Hospital de la Dona (3)',
  'Hospital de Traumatología, Rehabilitación y Quemados (4)',
  'Laboratorios Clínicos (5A)',
  'Banco de Sangre y Tejidos (5B)',
  'VHIR – Edificio Central (6)',
  'Pabellón Docente UAB (7)',
  'CEMCAT (8)',
  'VHIR – Edificio Collserola (9)',
  'VHIO – Edificio Cellex (10)',
  'Antigua Escuela de Enfermería (11)',
  'Servicios Funerarios (12)',
  'Edificio Mediterránea (13)',
  'Genética Clínica y Enfermedades Minoritarias (14)',
  'VHIR – Edificio Bioinformática (15)',
  'CAS – Centro de Atención y Seguimiento (16)',
  'Módulo C – Consultas externas (17)',
  'Urgencias Generales (U1)',
]

test('los edificios esperados, con nombre y número literales y en orden', () => {
  assert.deepEqual(CAMPUS_BUILDINGS.map((x) => x.label), EXPECTED)
  assert.equal(new Set(CAMPUS_BUILDINGS.map((x) => x.id)).size, EXPECTED.length)
})

test('cada marcador muestra su número/código y conserva el nombre completo como nombre accesible', () => {
  for (const x of CAMPUS_BUILDINGS) {
    assert.equal(x.badge, x.number)
    assert.ok(x.label.endsWith(`(${x.number})`), x.label)
    assert.equal(x.badgeVariant, CODE_LABELS.has(x.number) ? 'code' : 'number')
  }
  // 1A y U1 no son números de la lista oficial: etiqueta propia y distinta, sin número inventado.
  assert.deepEqual([...CODE_LABELS].sort(), ['1A', 'U1'])
  assert.equal(BUILDING_BY_NUMBER.get('U1')?.value, 'Código U1')
  const src = read('components/GeoMarkers.tsx')
  assert.match(src, /aria-label=\{m\.label\}/, 'nombre accesible = nombre completo')
  assert.match(src, /\{m\.badge \? <span aria-hidden="true">\{m\.badge\}<\/span> : <Icon/, 'la etiqueta visible sustituye al icono')
  assert.match(src, /group-focus-visible:block[^]*\{m\.label\}/, 'el nombre completo se ve también al enfocar con teclado')
  assert.match(src, /<p className="text-sm font-semibold">\{selected\.label\}<\/p>/, 'y en la tarjeta al seleccionar')
})

test('coordenadas dentro del campus y con fuente OSM', () => {
  for (const x of CAMPUS_BUILDINGS) {
    assert.ok(x.lat > 41.426 && x.lat < 41.430, `${x.label} lat ${x.lat}`)
    assert.ok(x.lng > 2.137 && x.lng < 2.144, `${x.label} lng ${x.lng}`)
    assert.match(x.osm, /^(way|relation|node)\/\d+$/)
  }
  assert.equal(BUILDING_BY_NUMBER.get('U1')?.osm, 'node/5914238479')
  assert.deepEqual(CAMPUS_BUILDINGS.filter((x) => x.approx).map((x) => x.number), ['2A', '2B', '3', '5A', '5B'])
})

test('los edificios son solo puntos (las rutas son una capa aparte)', () => {
  assert.equal(CAMPUS_GEOJSON.features.length, EXPECTED.length)
  assert.ok(CAMPUS_GEOJSON.features.every((f) => f.geometry.type === 'Point'))
})

test('la página del mapa no usa datos sintéticos y conserva el mapa base', () => {
  const page = read('pages/MapPage.tsx')
  assert.doesNotMatch(page, /fixtures\/synthetic|SYNTHETIC_/)
  assert.match(page, /LazyCampusMap/)
  assert.match(page, /styleUrl=\{streets \? styleById\(DEFAULT_STYLE_BY_THEME\[theme\]\)\.url : undefined\}/, 'el estilo base no depende del paciente')
  assert.match(page, /MapOverlayControls/)
  assert.match(page, /areas: false, lines: false, points: false, markers: true/)
})
