import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DatasetEncoding, DatasetInfo, DatasetList, DatasetProfile, DatasetRows } from '@/lib/contracts'
import { fetchDatasetInfo, fetchDatasetProfile, fetchDatasetRows, fetchDatasets } from '@/lib/datasetApi'
import { clampPage, INITIAL_QUERY, nextSort, selectionScope, setPage, toggleRow, toRowsQuery } from '@/lib/datasetQuery'
import type { ExplorerQuery, Selection } from '@/lib/datasetQuery'
import type { Row } from '@/lib/datasetExport'

export type Loadable<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T }

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'
const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Error desconocido.')

/**
 * Estado del explorador de datasets: lista → dataset → (información, perfil, filas). Cada petición se cancela al cambiar de
 * dataset o de consulta y una respuesta tardía nunca pisa a la vigente. Búsqueda y orden los resuelve el servidor.
 */
export function useDatasetExplorer() {
  const [list, setList] = useState<Loadable<DatasetList>>({ status: 'loading' })
  const [listAttempt, setListAttempt] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [encoding, setEncodingState] = useState<DatasetEncoding | undefined>(undefined)
  const [info, setInfo] = useState<Loadable<DatasetInfo>>({ status: 'loading' })
  const [profile, setProfile] = useState<Loadable<DatasetProfile>>({ status: 'loading' })
  const [rows, setRows] = useState<Loadable<DatasetRows>>({ status: 'loading' })
  const [fetching, setFetching] = useState(false)
  const [query, setQuery] = useState<ExplorerQuery>(INITIAL_QUERY)
  const [selection, setSelection] = useState<Selection>(new Map())
  const [attempt, setAttempt] = useState(0)

  // 1. Lista de datasets.
  useEffect(() => {
    const controller = new AbortController()
    setList({ status: 'loading' })
    fetchDatasets(controller.signal)
      .then((data) => {
        setList({ status: 'ready', data })
        setSelectedId((current) => (current && data.datasets.some((d) => d.id === current) ? current : (data.datasets[0]?.id ?? null)))
      })
      .catch((error: unknown) => {
        if (!isAbort(error)) setList({ status: 'error', message: messageOf(error) })
      })
    return () => controller.abort()
  }, [listAttempt])

  // 2. Información y perfil del dataset elegido (en paralelo e independientes).
  useEffect(() => {
    if (!selectedId) return
    const controller = new AbortController()
    setInfo({ status: 'loading' })
    setProfile({ status: 'loading' })
    fetchDatasetInfo(selectedId, encoding, controller.signal)
      .then((data) => setInfo({ status: 'ready', data }))
      .catch((error: unknown) => {
        if (!isAbort(error)) setInfo({ status: 'error', message: messageOf(error) })
      })
    fetchDatasetProfile(selectedId, encoding, controller.signal)
      .then((data) => setProfile({ status: 'ready', data }))
      .catch((error: unknown) => {
        if (!isAbort(error)) setProfile({ status: 'error', message: messageOf(error) })
      })
    return () => controller.abort()
  }, [selectedId, encoding, attempt])

  // 3. Filas de la página pedida. Mientras llega la siguiente página se conserva la anterior (sin saltos de layout).
  // Solo con la información DEL dataset elegido (evita pedir filas con la de otro dataset durante el cambio).
  const infoReady = info.status === 'ready' && info.data.id === selectedId
  useEffect(() => {
    if (!selectedId || !infoReady) return
    const controller = new AbortController()
    setFetching(true)
    fetchDatasetRows(selectedId, toRowsQuery({ ...query, encoding }), controller.signal)
      .then((data) => {
        setRows({ status: 'ready', data })
        setFetching(false)
        if (data.rows.length === 0 && data.total > 0 && query.page > 0) {
          setQuery((q) => ({ ...q, page: clampPage(q.page, data.total, q.pageSize) })) // el dataset encogió: última página válida
        }
      })
      .catch((error: unknown) => {
        if (isAbort(error)) return
        setRows({ status: 'error', message: messageOf(error) })
        setFetching(false)
      })
    return () => controller.abort()
  }, [selectedId, infoReady, query, encoding, attempt])

  // Si cambia lo que significan los números de fila, la selección ya no es válida.
  const scope = selectedId ? selectionScope(selectedId, { ...query, encoding }) : ''
  useEffect(() => setSelection(new Map()), [scope])

  const resetForDataset = useCallback(() => {
    setQuery(INITIAL_QUERY)
    setSelection(new Map())
    setRows({ status: 'loading' })
  }, [])

  const selectDataset = useCallback(
    (id: string) => {
      if (id === selectedId) return
      setEncodingState(undefined)
      resetForDataset()
      setSelectedId(id)
    },
    [selectedId, resetForDataset],
  )

  const setEncoding = useCallback(
    (value: DatasetEncoding | undefined) => {
      resetForDataset()
      setEncodingState(value)
    },
    [resetForDataset],
  )

  const setSearch = useCallback((search: string) => setQuery((q) => (q.search === search ? q : { ...q, search, page: 0 })), [])
  const toggleSort = useCallback((column: string) => setQuery((q) => ({ ...q, sort: nextSort(q.sort, column), page: 0 })), [])
  const goToPage = useCallback((page: number) => setQuery((q) => ({ ...q, page: Math.max(0, page) })), [])
  const setPageSize = useCallback((pageSize: number) => setQuery((q) => ({ ...q, pageSize, page: 0 })), [])
  const toggleOne = useCallback((key: string, row: Row) => setSelection((s) => toggleRow(s, key, row)), [])
  const togglePage = useCallback((keys: readonly string[], pageRows: readonly Row[], on: boolean) => setSelection((s) => setPage(s, keys, pageRows, on)), [])
  const clearSelection = useCallback(() => setSelection(new Map()), [])
  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const retryList = useCallback(() => setListAttempt((n) => n + 1), [])

  return useMemo(
    () => ({
      list, selectedId, encoding, info, profile, rows, fetching, query, selection,
      selectDataset, setEncoding, setSearch, toggleSort, goToPage, setPageSize, toggleOne, togglePage, clearSelection, retry, retryList,
    }),
    [list, selectedId, encoding, info, profile, rows, fetching, query, selection, selectDataset, setEncoding, setSearch, toggleSort, goToPage, setPageSize, toggleOne, togglePage, clearSelection, retry, retryList],
  )
}
