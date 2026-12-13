// Nodos geográficos universales (T-031): lógica pura, guardas de red y vínculo tabla ↔ mapa. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import type { GeoNode, GeoNodes } from '../../web/src/lib/contracts.ts'
import { fetchGeoNodes, isGeoNodes, isGeoSuggestion } from '../../web/src/lib/geoApi.ts'
import { GENERIC_NODE_COLOR, categoryColor, categoryLegend, nodeBounds, nodeForRow, nodesToFeatureCollection } from '../../web/src/lib/geoNodes.ts'

const DS = 'ds_0123456789abcdef'
const node = (over: Partial<GeoNode> = {}): GeoNode => ({
  id: 'row-1', row: 1, title: 'Punto A', lat: 41.5, lng: 2.1, category: null, status: null, description: null, properties: {}, ...over,
})
const result = (nodes: GeoNode[], over: Partial<GeoNodes> = {}): GeoNodes => ({
  dataset_id: DS, total_rows: nodes.length, valid: nodes.length, shown: nodes.length, sampled: false,
  skipped: { missing: 0, non_finite: 0, out_of_range: 0 }, zero_zero: 0, duplicate_coordinates: 0, suspected_swapped: 0,
  bbox: null, warnings: [], properties_truncated: false, nodes, ...over,
})

test('categoría: estable, sin lista cerrada y con estilo genérico si falta', () => {
  assert.equal(categoryColor(null), GENERIC_NODE_COLOR)
  assert.equal(categoryColor(''), GENERIC_NODE_COLOR)
  assert.equal(categoryColor('sensor'), categoryColor('sensor'))
  assert.match(categoryColor('categoría-que-nadie-previó <b>'), /^#[0-9a-f]{6}$/i)
})

test('leyenda: cuenta por categoría, más frecuentes primero', () => {
  const nodes = [node({ category: 'b' }), node({ id: 'x', category: 'a' }), node({ id: 'y', category: 'a' }), node({ id: 'z' })]
  assert.deepEqual(categoryLegend(nodes).map((l) => [l.category, l.count]), [['a', 2], ['b', 1], [null, 1]])
})

test('GeoJSON: [lng, lat] y solo identidad y color en las propiedades', () => {
  const fc = nodesToFeatureCollection([node({ title: '<script>alert(1)</script>', properties: { secreto: 1 } })])
  assert.deepEqual(fc.features[0].geometry.coordinates, [2.1, 41.5])
  assert.deepEqual(Object.keys(fc.features[0].properties ?? {}).sort(), ['_color', 'nodeId'])
  assert.equal(nodesToFeatureCollection([]).features.length, 0)
})

test('encuadre: bbox del servidor, o derivado de los nodos, o nulo si no hay', () => {
  assert.deepEqual(nodeBounds({ bbox: [1, 2, 3, 4], nodes: [] }), [[1, 2], [3, 4]])
  assert.deepEqual(nodeBounds({ bbox: null, nodes: [node(), node({ id: 'b', lat: 40, lng: 3 })] }), [[2.1, 40], [3, 41.5]])
  assert.equal(nodeBounds({ bbox: null, nodes: [] }), null)
  assert.deepEqual(nodeBounds({ bbox: null, nodes: [node()] }), [[2.1, 41.5], [2.1, 41.5]]) // un nodo: caja de tamaño cero
})

test('tabla → mapa: por identificador si existe, si no por coordenadas y título', () => {
  const nodes = [node({ id: 'k1', row: 1 }), node({ id: 'k2', row: 2, title: 'B', lat: 40, lng: 3 }), node({ id: 'k3', row: 3, title: 'C', lat: 40, lng: 3 })]
  const columns = [{ name: 'id' }, { name: 'nombre' }, { name: 'lat' }, { name: 'lng' }]
  assert.equal(nodeForRow(nodes, columns, ['k2', 'x', 0, 0], { lat: 'lat', lng: 'lng', id: 'id' })?.id, 'k2')
  assert.equal(nodeForRow(nodes, columns, [null, 'C', '40', '3'], { lat: 'lat', lng: 'lng', title: 'nombre' })?.id, 'k3')
  assert.equal(nodeForRow(nodes, columns, [null, 'zzz', 40, 3], { lat: 'lat', lng: 'lng', title: 'nombre' })?.id, 'k2') // mismas coordenadas
  assert.equal(nodeForRow(nodes, columns, [null, 'C', null, 3], { lat: 'lat', lng: 'lng' }), undefined)
  assert.equal(nodeForRow(nodes, columns, [null, 'C', 10, 10], { lat: 'lat', lng: 'lng' }), undefined)
  assert.equal(nodeForRow([], columns, ['k1', 'x', 1, 1], { lat: 'lat', lng: 'lng', id: 'id' }), undefined)
})

test('guarda de sugerencia', () => {
  const ok = { dataset_id: DS, lat: 'lat', lng: 'lng', title: null, id: null, category: null, status: null, description: null }
  assert.equal(isGeoSuggestion(ok), true)
  assert.equal(isGeoSuggestion({ ...ok, dataset_id: '../etc' }), false)
  assert.equal(isGeoSuggestion({ ...ok, lat: 3 }), false)
  assert.equal(isGeoSuggestion(null), false)
})

test('guarda de nodos: forma, rango y coherencia', () => {
  assert.equal(isGeoNodes(result([node()])), true)
  assert.equal(isGeoNodes(result([])), true)
  assert.equal(isGeoNodes(result([node({ lat: 91 })])), false)
  assert.equal(isGeoNodes(result([node({ lng: Number.NaN })])), false)
  assert.equal(isGeoNodes(result([node({ properties: { a: {} as never } })])), false)
  assert.equal(isGeoNodes({ ...result([node()]), shown: 5 }), false) // shown no coincide con los nodos
  assert.equal(isGeoNodes({ ...result([node()]), bbox: [1, 2, 3] }), false)
  assert.equal(isGeoNodes({ ...result([node()]), nodes: 'no' }), false)
  assert.equal(isGeoNodes({ ...result([node()]), skipped: { missing: -1, non_finite: 0, out_of_range: 0 } }), false)
})

test('cliente: envía el cuerpo, valida la respuesta y no filtra detalles internos', async () => {
  const original = globalThis.fetch
  try {
    let seen: { url: string; body: unknown } | null = null
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      seen = { url, body: JSON.parse(String(init.body)) }
      return new Response(JSON.stringify(result([node()])), { status: 200 })
    }) as typeof fetch
    const data = await fetchGeoNodes(DS, { lat: 'lat', lng: 'lng', title: 'n' })
    assert.equal(data.shown, 1)
    assert.deepEqual(seen, { url: `/api/datasets/${DS}/geo/nodes`, body: { lat: 'lat', lng: 'lng', title: 'n' } })

    globalThis.fetch = (async () => new Response(JSON.stringify({ detail: 'La columna «x» no es numérica.' }), { status: 422 })) as typeof fetch
    await assert.rejects(fetchGeoNodes(DS, { lat: 'x', lng: 'y' }), /no es numérica/)

    globalThis.fetch = (async () => new Response('{"nodes": 7}', { status: 200 })) as typeof fetch
    await assert.rejects(fetchGeoNodes(DS, { lat: 'a', lng: 'b' }), /inesperada/)

    globalThis.fetch = (async () => {
      throw new TypeError('network')
    }) as typeof fetch
    await assert.rejects(fetchGeoNodes(DS, { lat: 'a', lng: 'b' }), /No se pudo conectar/)
  } finally {
    globalThis.fetch = original
  }
})
