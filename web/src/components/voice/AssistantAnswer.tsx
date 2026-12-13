import { useEffect, useRef } from 'react'
import { Map as MapIcon, Square, Volume2, X } from 'lucide-react'
import { navigate } from '@/app/router'
import { routes } from '@/app/routes'
import { DataTable } from '@/components/data/DataTable'
import { KpiCard } from '@/components/data/KpiCard'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import type { AssistantKpiBlock, AssistantResponse, AssistantTableBlock } from '@/lib/contracts'
import { LANG_NAMES, viewOf, visibleActions, type AssistantState } from './assistantLogic'
import { describeNeuralVoice, neuralFallbackNotice } from './neuralVoices'
import { describeVoice, fallbackNotice } from './speechPrefs'
import { currentChoice } from './speechStore'
import { speechActions, useSpeechState } from './useSpeech'
import { VoiceSettings } from './VoiceSettings'

type Props = {
  state: AssistantState
  onCancel: () => void
  onRetry: () => void
  /** Autoriza enviar el ejemplo sintético mostrado al proveedor configurado. */
  onAuthorizeRemote: (response: AssistantResponse) => void
  onClose: () => void
  /** El micrófono está activo: no se reproduce voz a la vez (el dictado manda). */
  micActive: boolean
}

function TableBlock({ block }: { block: AssistantTableBlock }) {
  const rows = block.rows.map((row, index) => ({ ...row, __key: String(index) }))
  return (
    <div className="space-y-1">
      <DataTable
        columns={block.columns.map((c) => ({ key: c.key, header: c.header, cell: (row: Record<string, string>) => row[c.key] }))}
        state={{ status: 'ready', rows }}
        getRowKey={(row) => row.__key}
        caption={block.caption}
        emptyMessage="Sin filas."
      />
      {block.truncated && <p className="text-xs text-warning">Se muestran solo las primeras filas.</p>}
    </div>
  )
}

function Blocks({ response }: { response: AssistantResponse }) {
  const kpis = response.blocks.filter((b): b is AssistantKpiBlock => b.type === 'kpi')
  const tables = response.blocks.filter((b): b is AssistantTableBlock => b.type === 'table')
  return (
    <>
      {kpis.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-3">
          {kpis.map((k) => (
            <KpiCard key={k.label} label={k.label} value={k.value} hint={k.hint ?? undefined} />
          ))}
        </div>
      )}
      {tables.map((t) => (
        <TableBlock key={t.caption} block={t} />
      ))}
    </>
  )
}

function SpeechControls({ response, micActive }: { response: AssistantResponse; micActive: boolean }) {
  const speech = useSpeechState()
  const lang = response.lang
  const language = LANG_NAMES[lang]
  const choice = currentChoice(lang, true)
  // Cambiar de respuesta o cerrar el panel corta la lectura (el estado es compartido con el dock).
  useEffect(() => () => speechActions.stop(), [response])
  if (!speech.supported && choice.kind !== 'neural') return <p className="text-xs text-muted-foreground">Este navegador no ofrece voz; puedes leer la respuesta.</p>
  const active = speech.status !== 'idle'
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {active ? (
          <Button variant="outline" size="sm" onClick={speechActions.stop}>
            <Square aria-hidden="true" /> Detener
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled={micActive || choice.kind === 'none'} onClick={() => speechActions.speak(response.tts_text, lang, true)}>
            <Volume2 aria-hidden="true" /> Escuchar
          </Button>
        )}
        {micActive && <p className="text-xs text-muted-foreground">Detén el micrófono para escuchar la respuesta.</p>}
        {!micActive && choice.kind === 'none' && (
          <p className="text-xs text-muted-foreground">Elige una voz local en {language} para escuchar la respuesta.</p>
        )}
      </div>
      {choice.kind === 'neural' && !micActive && (
        <p data-effective-voice className="text-[11px] text-muted-foreground">
          Voz: {describeNeuralVoice(choice.voice)}
        </p>
      )}
      {choice.kind === 'browser' && !micActive && (
        <p data-effective-voice className="text-[11px] text-muted-foreground">
          Voz: {describeVoice(choice.voice)}
          {fallbackNotice({ voice: choice.voice, fallback: choice.fallback }) && (
            <span className="text-warning"> · {neuralFallbackNotice(choice, speech.prefs, lang) ?? fallbackNotice({ voice: choice.voice, fallback: choice.fallback })}</span>
          )}
        </p>
      )}
      {speech.notice && (
        <p role="status" data-speech-notice className="text-xs text-warning">
          {speech.notice}
        </p>
      )}
      {speech.error && (
        <p role="alert" className="text-xs text-destructive">
          {speech.error}
        </p>
      )}
      <VoiceSettings lang={lang} />
    </div>
  )
}

function Result({ response, onClose, micActive, onAuthorizeRemote }: {
  response: AssistantResponse
  onClose: () => void
  micActive: boolean
  onAuthorizeRemote: Props['onAuthorizeRemote']
}) {
  const actions = visibleActions(response.actions, routes)
  return (
    <div className="space-y-3">
      <p className="text-base leading-relaxed text-foreground">{response.answer}</p>
      {response.source && <p className="text-xs text-muted-foreground">Fuente · {response.source}</p>}
      {response.provider && <p className="text-xs text-muted-foreground">Interpretación · {response.provider}</p>}
      {response.notice && <p className="text-xs text-warning">{response.notice}</p>}
      <Blocks response={response} />
      {actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {actions.map(({ action, path }) => (
            <Button
              key={action.route_id}
              size="sm"
              onClick={() => {
                navigate(path) // solo tras el clic del usuario y a una ruta real de la app
                onClose()
              }}
            >
              <MapIcon aria-hidden="true" /> {action.label}
            </Button>
          ))}
        </div>
      )}
      {response.status === 'ok' && <SpeechControls response={response} micActive={micActive} />}
      {response.remote_available && (
        <Button variant="outline" size="sm" onClick={() => onAuthorizeRemote(response)}>
          Interpretar este ejemplo sintético con IA
        </Button>
      )}
    </div>
  )
}

/**
 * Respuesta del asistente, anclada sobre el AI Dock (una sola instancia). Loading, éxito, vacío, sin coincidencia y error
 * son estados distintos; el texto siempre está visible (la voz es opcional y nunca se reproduce sola).
 */
export function AssistantAnswer({ state, onCancel, onRetry, onAuthorizeRemote, onClose, micActive }: Props) {
  const view = viewOf(state)
  // Al enviar, el foco pasa al panel (el editor se desmonta): Escape lo cierra y el teclado no queda en el body.
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true })
  }, [])
  // Al cambiar de vista (cargando → error/respuesta, «Reintentar»…) el elemento enfocado puede desaparecer: el foco vuelve al panel.
  useEffect(() => {
    const active = document.activeElement
    if (!active || active === document.body) panelRef.current?.focus({ preventScroll: true })
  }, [view])
  if (view === 'idle') return null
  const response = state.phase === 'done' ? state.response : null
  // Región viva PERSISTENTE (siempre montada): anuncia «consultando…» y luego el resultado o el error.
  const remotePending = state.phase === 'loading' && state.remote
  const live =
    view === 'loading'
      ? remotePending
        ? 'Interpretando el ejemplo sintético con IA…'
        : 'Consultando los datos locales…'
      : state.phase === 'failed'
          ? state.message
          : (response?.answer ?? '')
  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      role="region"
      aria-label="Respuesta del asistente"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
 className="animate-in fade-in slide-in-from-bottom-2 dock-scroll absolute outline-none inset-x-0 bottom-[calc(100%+0.5rem)] flex max-h-[min(70vh,34rem)] flex-col gap-3 overflow-y-auto rounded-2xl ai-surface p-3 duration-200 motion-reduce:animate-none"
    >
      <p role="status" aria-live="polite" className="sr-only">
        {live}
      </p>
      <div className="flex items-start justify-between gap-3">
        <p className="line-clamp-2 min-w-0 text-xs text-muted-foreground">
          <span className="font-medium tracking-wide uppercase">Tu pregunta</span> · «{state.phase === 'idle' ? '' : state.question}»
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar respuesta"
          title="Cerrar (Esc)"
          className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>

      {view === 'loading' && (
        <div aria-hidden="true" className="space-y-2">
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="h-16 w-full" />
          {remotePending && <p className="text-xs text-warning">Interpretando el ejemplo sintético con IA…</p>}
          <Button variant="outline" size="sm" onClick={onCancel}>
            Cancelar
          </Button>
        </div>
      )}
      {view === 'failed' && state.phase === 'failed' && (
        <ErrorState title="No se pudo obtener la respuesta" message={state.message} onRetry={onRetry} />
      )}
      {view === 'error' && response && (
        <ErrorState
          title="No se pudo calcular la consulta"
          message={response.error?.message ?? response.answer}
          onRetry={response.error?.retryable ? onRetry : undefined}
        />
      )}
      {(view === 'no_match' || view === 'needs_remote') && response && (
        <EmptyState title="Aclara la consulta" message={response.answer} />
      )}
      {(view === 'success' || view === 'empty') && response && (
        <Result response={response} onClose={onClose} micActive={micActive} onAuthorizeRemote={onAuthorizeRemote} />
      )}
    </div>
  )
}
