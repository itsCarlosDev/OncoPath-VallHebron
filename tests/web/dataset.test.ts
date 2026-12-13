// Explorador de datasets (T-030): exportación, consulta, selección y cliente. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DatasetApiError,
  fetchDatasetRows,
  fetchDatasets,
  isDatasetInfo,
  isDatasetList,
  isDatasetProfile,
  isDatasetRows,
} from '../../web/src/lib/datasetApi.ts'
import { neutralizeFormula, safeFileName, toCsv, toJson, toTsv } from '../../web/src/lib/datasetExport.ts'
import {
  clampPage,
  createLatest,
  formatBytes,
  INITIAL_QUERY,
  nextSort,
  pageCount,
  pageSelectionState,
  rowKey,
  selectedRows,
  selectionScope,
  setPage,
  toRowsQuery,
  toggleRow,
} from '../../web/src/lib/datasetQuery.ts'

const cols = [
  { name: 'id', type: 'BIGINT' },
  { name: 'texto', type: 'VARCHAR' },
]

// --- Exportación ----------------------------------------------------------------------------------

test('toCsv: cabecera, nulos vacíos, comillas, comas y saltos de línea (RFC 4180, CRLF)', () => {
  const csv = toCsv(cols, [
    [1, 'a,b'],
    [2, 'dijo "hola"'],
    [3, 'línea1\nlínea2'],
    [4, null],
  ])
  assert.equal(csv, 'id,texto\r\n1,"a,b"\r\n2,"dijo ""hola"""\r\n3,"línea1\nlínea2"\r\n4,\r\n')
})

test('toCsv: neutraliza fórmulas en TEXTO pero no toca números ni textos normales', () => {
  const csv = toCsv(cols, [
    [1, '=1+1'],
    [-5, '+SUM(A1)'],
    [3, '-2+3'],
    [4, '@cmd'],
    [5, '\t=x'],
    [6, 'normal=ok'],
  ])
  const lines = csv.split('\r\n')
  assert.equal(lines[1], "1,'=1+1")
  assert.equal(lines[2], "-5,'+SUM(A1)") // el número -5 sigue siendo -5
  assert.equal(lines[3], "3,'-2+3")
  assert.equal(lines[4], "4,'@cmd")
  assert.equal(lines[5], "5,'	=x") // tabulador inicial: se antepone la comilla
  assert.equal(lines[6], '6,normal=ok')
})

test('toCsv: la cabecera también se neutraliza y se escapa', () => {
  assert.equal(toCsv([{ name: '=cmd', type: 'VARCHAR' }, { name: 'a,b', type: 'VARCHAR' }], []), "'=cmd,\"a,b\"\r\n")
})

test('neutralizeFormula', () => {
  for (const s of ['=a', '+a', '-a', '@a', '\ta', '\ra']) assert.equal(neutralizeFormula(s), `'${s}`)
  for (const s of ['a', '', "'=a", ' =a', '1-2']) assert.equal(neutralizeFormula(s), s)
})

test('toCsv no antepone comilla a números que el servidor envía como texto (DECIMAL, enteros enormes, NaN/Infinity)', () => {
  const csv = toCsv(cols, [['-1.50', '-9223372036854775808'], ['+3', '-Infinity'], ['NaN', '1e-5'], ['-.5', '-1.5abc'], ['-1+2', '=1']])
  const lines = csv.split('\r\n')
  assert.equal(lines[1], '-1.50,-9223372036854775808')
  assert.equal(lines[2], '+3,-Infinity')
  assert.equal(lines[3], 'NaN,1e-5')
  assert.equal(lines[4], "-.5,'-1.5abc") // casi numérico: se neutraliza
  assert.equal(lines[5], "'-1+2,'=1")
})

test('toJson conserva nulos, números, booleanos y textos; no neutraliza fórmulas', () => {
  const json = JSON.parse(toJson([...cols, { name: 'ok', type: 'BOOLEAN' }], [[1, '=1+1', true], [2, null, false]]))
  assert.deepEqual(json, [
    { id: 1, texto: '=1+1', ok: true },
    { id: 2, texto: null, ok: false },
  ])
})

test('toJson: un nombre de columna como __proto__ es un dato más, no un prototipo', () => {
  const out = JSON.parse(toJson([{ name: '__proto__', type: 'VARCHAR' }], [['x']]))
  assert.equal(Object.keys(out[0]).length, 1)
  assert.equal(Object.getPrototypeOf(out[0]), Object.prototype)
  assert.equal(Object.getOwnPropertyDescriptor(out[0], '__proto__')?.value, 'x')
})

test('toTsv usa tabuladores y la misma neutralización', () => {
  assert.equal(toTsv(cols, [[1, '=x\ty']]), "id\ttexto\n1\t\"'=x\ty\"\n")
})

test('safeFileName: sin rutas, sin caracteres reservados, acotado', () => {
  assert.equal(safeFileName('ventas.csv', 'pagina', 'csv'), 'ventas-pagina.csv')
  assert.equal(safeFileName('../../etc/passwd', 'seleccion', 'json'), 'etc-passwd-seleccion.json')
  assert.equal(safeFileName('a b\\c:d*e?.parquet', 'x', 'csv'), 'a-b-c-d-e-x.csv')
  assert.equal(safeFileName('', '', 'csv'), 'datos-export.csv')
  assert.ok(safeFileName('x'.repeat(500), 'y', 'csv').length < 80)
  assert.equal(safeFileName('Niño.csv', 'p', 'csv'), 'Nino-p.csv')
})

// --- Consulta, paginación y selección --------------------------------------------------------------

test('nextSort: ascendente → descendente → sin orden, y cambiar de columna reinicia', () => {
  let s = nextSort(null, 'a')
  assert.deepEqual(s, { column: 'a', dir: 'asc' })
  s = nextSort(s, 'a')
  assert.deepEqual(s, { column: 'a', dir: 'desc' })
  assert.equal(nextSort(s, 'a'), null)
  assert.deepEqual(nextSort({ column: 'a', dir: 'desc' }, 'b'), { column: 'b', dir: 'asc' })
})

test('toRowsQuery: offset por página, búsqueda recortada, orden y límites', () => {
  assert.deepEqual(toRowsQuery({ ...INITIAL_QUERY, page: 2, pageSize: 25 }), { offset: 50, limit: 25 })
  const q = toRowsQuery({ search: '  hola  ', sort: { column: 'c', dir: 'desc' }, page: 0, pageSize: 500, encoding: 'latin-1' })
  assert.deepEqual(q, { offset: 0, limit: 200, search: 'hola', sort: 'c', sort_dir: 'desc', encoding: 'latin-1' })
  assert.equal('search' in toRowsQuery({ ...INITIAL_QUERY, search: '   ' }), false)
  assert.equal(toRowsQuery({ ...INITIAL_QUERY, search: 'x'.repeat(999) }).search?.length, 200)
})

test('paginación: recuento y límites de página', () => {
  assert.equal(pageCount(0, 50), 1)
  assert.equal(pageCount(100, 50), 2)
  assert.equal(pageCount(101, 50), 3)
  assert.equal(clampPage(9, 101, 50), 2)
  assert.equal(clampPage(-3, 101, 50), 0)
})

test('selección: sobrevive entre páginas, se exporta en orden de resultado y se invalida al cambiar la consulta', () => {
  const page1 = [[1, 'a'], [2, 'b']] as const
  const page2 = [[3, 'c']] as const
  let sel = new Map() as ReadonlyMap<string, readonly (string | number | boolean | null)[]>
  sel = toggleRow(sel, rowKey(2, 0), page2[0]) // marcada antes (clave 2) que las de la página 1
  sel = setPage(sel, [rowKey(0, 0), rowKey(0, 1)], page1, true)
  assert.deepEqual(selectedRows(sel), [[1, 'a'], [2, 'b'], [3, 'c']])
  assert.equal(pageSelectionState(sel, ['0', '1']), 'all')
  assert.equal(pageSelectionState(sel, ['1', '2', '5']), 'some')
  assert.equal(pageSelectionState(sel, ['7']), 'none')
  sel = toggleRow(sel, '1', page1[1])
  assert.equal(pageSelectionState(sel, ['0', '1']), 'some')
  sel = setPage(sel, ['0', '1'], page1, false)
  assert.equal(pageSelectionState(sel, ['0', '1']), 'none')

  const base = selectionScope('ds_0123456789abcdef', INITIAL_QUERY)
  assert.equal(selectionScope('ds_0123456789abcdef', { ...INITIAL_QUERY, page: 5 }), base) // cambiar de página NO invalida
  assert.notEqual(selectionScope('ds_0123456789abcdef', { ...INITIAL_QUERY, search: 'x' }), base)
  assert.notEqual(selectionScope('ds_0123456789abcdef', { ...INITIAL_QUERY, sort: { column: 'a', dir: 'asc' } }), base)
  assert.notEqual(selectionScope('ds_fedcba9876543210', INITIAL_QUERY), base)
  assert.notEqual(selectionScope('ds_0123456789abcdef', { ...INITIAL_QUERY, pageSize: 25 }), base)
})

test('createLatest descarta respuestas tardías', () => {
  const latest = createLatest()
  const first = latest.next()
  const second = latest.next()
  assert.equal(latest.isCurrent(first), false)
  assert.equal(latest.isCurrent(second), true)
  latest.invalidate()
  assert.equal(latest.isCurrent(second), false)
})

test('formatBytes', () => {
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(1536), '1.5 KB')
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB')
  assert.equal(formatBytes(2 * 1024 ** 3), '2.0 GB')
})

// --- Validación en ejecución del contrato ----------------------------------------------------------

const ID = 'ds_0123456789abcdef'
const goodRows = {
  dataset_id: ID, offset: 0, limit: 50, total: 2, columns: cols, rows: [[1, 'a'], [2, null]], search: null, sort: null,
  sort_dir: null, stable_order: true, truncated_cells: 0, columns_truncated: false,
}
const goodInfo = {
  id: ID, name: 'a.csv', format: 'csv', bytes: 10, data_mode: 'sample', synthetic: true, encoding: null, column_count: 2,
  columns: cols, columns_truncated: false, row_count: 2, row_count_exact: true, warnings: [],
}

test('isDatasetRows acepta la forma válida y rechaza las inesperadas', () => {
  assert.equal(isDatasetRows(goodRows), true)
  assert.equal(isDatasetRows({ ...goodRows, rows: [[1]] }), false) // fila más corta que las columnas
  assert.equal(isDatasetRows({ ...goodRows, rows: [[1, { a: 1 }]] }), false) // celda objeto
  assert.equal(isDatasetRows({ ...goodRows, rows: [[1, Number.NaN]] }), false)
  assert.equal(isDatasetRows({ ...goodRows, limit: 5000 }), false)
  assert.equal(isDatasetRows({ ...goodRows, dataset_id: '../etc' }), false)
  assert.equal(isDatasetRows({ ...goodRows, total: -1 }), false)
  assert.equal(isDatasetRows({ ...goodRows, sort_dir: 'sideways' }), false)
  assert.equal(isDatasetRows({ ...goodRows, rows: Array.from({ length: 201 }, () => [1, 'a']) }), false)
  assert.equal(isDatasetRows(null), false)
  assert.equal(isDatasetRows([]), false)
})

test('isDatasetInfo / isDatasetProfile / isDatasetList', () => {
  assert.equal(isDatasetInfo(goodInfo), true)
  assert.equal(isDatasetInfo({ ...goodInfo, row_count: 'x' }), false)
  assert.equal(isDatasetInfo({ ...goodInfo, columns: [{ name: 'a' }] }), false)
  assert.equal(isDatasetInfo({ ...goodInfo, warnings: [1] }), false)
  const profile = { dataset_id: ID, scope: 'exact', rows_examined: 2, row_count: 2, columns: [{ name: 'a', type: 'BIGINT', nulls: 0, null_pct: 0, distinct_approx: 2, min: '1', max: '2' }], warnings: [] }
  assert.equal(isDatasetProfile(profile), true)
  assert.equal(isDatasetProfile({ ...profile, scope: 'whatever' }), false)
  assert.equal(isDatasetProfile({ ...profile, columns: [{ ...profile.columns[0], nulls: -1 }] }), false)
  const list = { mode: 'sample', synthetic: true, truncated: false, datasets: [{ id: ID, name: 'a.csv', format: 'csv', bytes: 1 }] }
  assert.equal(isDatasetList(list), true)
  assert.equal(isDatasetList({ ...list, datasets: [{ id: 'x', name: 'a', format: 'csv', bytes: 1 }] }), false)
})

// --- Cliente: errores, cancelación y respuestas tardías ---------------------------------------------

type FetchStub = (url: string, init?: RequestInit) => Promise<Response>
async function withFetch(stub: FetchStub, run: () => Promise<void>) {
  const original = globalThis.fetch
  globalThis.fetch = stub as typeof fetch
  try {
    await run()
  } finally {
    globalThis.fetch = original
  }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

test('fetchDatasetRows envía solo la consulta como cuerpo JSON y valida la respuesta', async () => {
  let seen: { url: string; init?: RequestInit } | undefined
  await withFetch(
    async (url, init) => {
      seen = { url, init }
      return json(goodRows)
    },
    async () => {
      const out = await fetchDatasetRows(ID, { offset: 0, limit: 50, sort: 'id', sort_dir: 'asc' })
      assert.equal(out.total, 2)
    },
  )
  assert.equal(seen?.url, `/api/datasets/${ID}/rows`)
  assert.equal(seen?.init?.method, 'POST')
  assert.deepEqual(JSON.parse(String(seen?.init?.body)), { offset: 0, limit: 50, sort: 'id', sort_dir: 'asc' })
})

test('errores del servidor llevan su detalle; una respuesta con otra forma se rechaza', async () => {
  await withFetch(async () => json({ detail: 'Dataset no encontrado.' }, 404), async () => {
    await assert.rejects(fetchDatasets(), (e: unknown) => e instanceof DatasetApiError && e.status === 404 && e.message === 'Dataset no encontrado.')
  })
  for (const status of [502, 503]) {
    await withFetch(async () => new Response('<html>', { status }), async () => {
      await assert.rejects(fetchDatasets(), (e: unknown) => e instanceof DatasetApiError && e.status === status && e.message === `Error ${status}`)
    })
  }
  await withFetch(async () => json({ nada: true }), async () => {
    await assert.rejects(fetchDatasets(), /respuesta inesperada/)
  })
  await withFetch(async () => { throw new TypeError('fetch failed') }, async () => {
    await assert.rejects(fetchDatasets(), /No se pudo conectar/)
  })
})

test('cancelación: una petición abortada relanza AbortError y una respuesta tardía no se entrega', async () => {
  const controller = new AbortController()
  await withFetch(
    (_url, init) =>
      new Promise((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Abortada', 'AbortError')))
        setTimeout(() => resolve(json(goodRows)), 30)
      }),
    async () => {
      const pending = fetchDatasetRows(ID, {}, controller.signal)
      controller.abort()
      await assert.rejects(pending, (e: unknown) => e instanceof DOMException && e.name === 'AbortError')
    },
  )
  // Respuesta que llega bien PERO el usuario ya canceló: no se entrega.
  const late = new AbortController()
  await withFetch(
    async () => {
      late.abort()
      return json(goodRows)
    },
    async () => {
      await assert.rejects(fetchDatasetRows(ID, {}, late.signal), (e: unknown) => e instanceof DOMException && e.name === 'AbortError')
    },
  )
})
