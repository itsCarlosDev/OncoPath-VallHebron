import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { ClipboardCopy, Download, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { DatasetColumn } from '@/lib/contracts'
import { safeFileName, toCsv, toJson, toTsv } from '@/lib/datasetExport'
import type { Row } from '@/lib/datasetExport'

type Props = {
  /** Nombre del dataset (solo para el nombre del archivo). */
  name: string
  columns: readonly DatasetColumn[]
  /** Filas de la página visible. */
  pageRows: readonly Row[]
  /** Filas marcadas (de cualquier página del resultado actual). */
  selectedRows: readonly Row[]
}

function download(fileName: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const COMPACT_QUERY = '(max-width: 767px)' // = por debajo de `md`: el mismo corte que el shell (drawer y barra del asistente)
const PANEL_WIDTH = 288
const MARGIN = 8

function subscribeCompact(callback: () => void) {
  const query = window.matchMedia(COMPACT_QUERY)
  query.addEventListener('change', callback)
  return () => query.removeEventListener('change', callback)
}
const compactSnapshot = () => window.matchMedia(COMPACT_QUERY).matches
const useCompact = () => useSyncExternalStore(subscribeCompact, compactSnapshot, () => false)

/**
 * Exportación reutilizable (CSV, JSON, copiar). Cada botón dice EXACTAMENTE qué exporta: la página visible o las filas marcadas.
 * No hay «dataset completo»: una descarga completa necesitaría streaming en el servidor (fuera de alcance, ver la receta).
 * El CSV lleva BOM UTF-8 (Excel lo necesita para leer tildes) y neutraliza fórmulas (ver `datasetExport.ts`).
 *
 * Presentación: en escritorio, un panel anclado al botón y acotado al viewport; en móvil (< 768 px), una hoja inferior modal con
 * scroll interno. El panel va en un portal (a `document.body`): ningún `overflow` ni `transform` de un ancestro lo recorta y queda
 * por encima del AI Dock (z-30). Escape o tocar fuera lo cierran y el foco vuelve al botón.
 */
export function ExportMenu({ name, columns, pageRows, selectedRows }: Props) {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState('')
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const compact = useCompact()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const titleId = useId()

  const close = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])

  // Escritorio: ancla el panel al botón sin salirse del viewport (izquierda, derecha ni abajo) y lo recoloca al desplazar,
  // redimensionar o girar. Móvil: la hoja inferior no necesita medidas.
  const place = useCallback(() => {
    const trigger = triggerRef.current
    const panel = panelRef.current
    if (!trigger || !panel || compact) return
    const rect = trigger.getBoundingClientRect()
    const height = panel.offsetHeight
    const left = Math.min(Math.max(MARGIN, rect.right - PANEL_WIDTH), Math.max(MARGIN, window.innerWidth - PANEL_WIDTH - MARGIN))
    const below = rect.bottom + 4
    const top = below + height > window.innerHeight - MARGIN ? Math.max(MARGIN, rect.top - height - 4) : below
    setPos((prev) => (prev && prev.left === left && prev.top === top ? prev : { left, top }))
  }, [compact])

  useLayoutEffect(() => {
    if (open) place()
  }, [open, place, status])
  useEffect(() => {
    if (!open || compact) return
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, compact, place])

  // Tabulación atrapada en móvil (hoja modal); Escape cierra siempre; en escritorio, pulsar fuera también.
  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    const focusables = () => [...(panel?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])]
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        close()
      } else if (event.key === 'Tab' && compact) {
        const items = focusables()
        if (items.length === 0) return
        const first = items[0]
        const last = items[items.length - 1]
        const active = document.activeElement
        if (!panel?.contains(active) || (event.shiftKey && active === first)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        } else if (!event.shiftKey && active === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    // Escritorio: pulsar fuera también cierra (en móvil lo hace el fondo de la hoja).
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!compact && !panel?.contains(target) && !triggerRef.current?.contains(target)) setOpen(false)
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open, compact, close])

  // Foco al abrir, cuando el panel ya está colocado. Ojo: no se oculta con `visibility`: los botones tienen `transition-all` y
  // heredarían la transición (siguen «hidden» un fotograma y no admiten foco); fuera de pantalla basta mientras se mide.
  const ready = compact || pos !== null
  useEffect(() => {
    if (!open || !ready) return
    const panel = panelRef.current
    ;(panel?.querySelector<HTMLElement>('button:not([disabled])') ?? panel)?.focus()
  }, [open, ready, compact]) // `compact`: al cambiar de presentación con el menú abierto el foco vuelve a entrar en él

  const run = (scope: 'pagina' | 'seleccion', rows: readonly Row[], format: 'csv' | 'json') => {
    const text = format === 'csv' ? `﻿${toCsv(columns, rows)}` : toJson(columns, rows)
    const file = safeFileName(name, scope, format)
    download(file, text, format === 'csv' ? 'text/csv' : 'application/json')
    setStatus(`Descargado ${file} (${rows.length} filas).`)
  }

  const copy = async (rows: readonly Row[], label: string) => {
    try {
      await navigator.clipboard.writeText(toTsv(columns, rows))
      setStatus(`Copiadas ${rows.length} filas (${label}) como texto separado por tabuladores.`)
    } catch {
      setStatus('No se pudo copiar: el navegador bloqueó el portapapeles.')
    }
  }

  const noSelection = selectedRows.length === 0
  const noPage = pageRows.length === 0
  const content = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p id={titleId} className="text-xs text-muted-foreground">
          Se exporta lo que ves o lo que marcas, no el dataset completo.
        </p>
        {compact && (
          <button
            type="button"
            onClick={close}
            aria-label="Cerrar exportación"
            className="-mt-1 -mr-1 grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>
      <fieldset className="space-y-1.5">
        <legend className="text-xs font-medium">Página visible ({pageRows.length} filas)</legend>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" disabled={noPage} onClick={() => run('pagina', pageRows, 'csv')}>CSV</Button>
          <Button size="sm" variant="outline" disabled={noPage} onClick={() => run('pagina', pageRows, 'json')}>JSON</Button>
          <Button size="sm" variant="ghost" disabled={noPage} onClick={() => copy(pageRows, 'página')}>
            <ClipboardCopy aria-hidden="true" /> Copiar
          </Button>
        </div>
      </fieldset>
      <fieldset className="space-y-1.5">
        <legend className="text-xs font-medium">Filas marcadas ({selectedRows.length})</legend>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" disabled={noSelection} onClick={() => run('seleccion', selectedRows, 'csv')}>CSV</Button>
          <Button size="sm" variant="outline" disabled={noSelection} onClick={() => run('seleccion', selectedRows, 'json')}>JSON</Button>
          <Button size="sm" variant="ghost" disabled={noSelection} onClick={() => copy(selectedRows, 'selección')}>
            <ClipboardCopy aria-hidden="true" /> Copiar
          </Button>
        </div>
      </fieldset>
      <p role="status" aria-live="polite" className="min-h-4 text-xs text-muted-foreground">{status}</p>
    </>
  )

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-export-trigger
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-background px-2.5 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Download aria-hidden="true" className="size-4" />
        Exportar
      </button>
      {open &&
        createPortal(
          compact ? (
            <div className="fixed inset-0 z-[70]" data-export-sheet>
              {/* Fondo: tocar fuera cierra, y nada de lo de debajo (AI Dock incluido) recibe la pulsación. */}
              <div aria-hidden="true" className="absolute inset-0 bg-slate-900/40" onClick={close} />
              <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                data-export-panel
                className="glass-popover absolute inset-x-0 bottom-0 max-h-[min(75dvh,30rem)] space-y-3 overflow-y-auto overscroll-contain rounded-t-2xl p-4 pr-[max(1rem,var(--safe-right))] pb-[max(1rem,var(--safe-bottom))] pl-[max(1rem,var(--safe-left))] text-sm outline-none"
              >
                {content}
              </div>
            </div>
          ) : (
            <div
              ref={panelRef}
              role="dialog"
              aria-labelledby={titleId}
              tabIndex={-1}
              data-export-panel
              style={{ position: 'fixed', left: pos?.left ?? -9999, top: pos?.top ?? 0, width: PANEL_WIDTH }}
              className="glass-popover z-[70] max-h-[calc(100dvh-1rem)] space-y-3 overflow-y-auto rounded-xl p-3 text-sm outline-none"
            >
              {content}
            </div>
          ),
          document.body,
        )}
    </>
  )
}
