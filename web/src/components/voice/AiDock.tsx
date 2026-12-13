import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ChevronsDown, MessagesSquare, Mic, MicOff, PencilLine, Square, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { FeatureCoachmark } from '../onboarding/FeatureCoachmark'
import { AI_DOCK_COACHMARK } from '../onboarding/coachmarks'
import { useCoachmark } from '../onboarding/useCoachmark'
import { canSend, languageForRequest } from './assistantLogic'
import { NOTICE_TEXT, type ConversationNotice, type ConversationPhase } from './conversationLogic'
import type { AssistantPhase } from './speechPrefs'
import { VoiceSettings } from './VoiceSettings'
import { useDockMorph } from './useDockMorph'
import { AssistantOrb, ORB_IDLE_FPS, ORB_MORPH_FPS } from './AssistantOrb'
import { useDockLayout } from './DockLayoutContext'
import { isDockBusy, resolveDockMinimized, type DockPreference } from './dockLayout'
import { PromptComposer } from './PromptComposer'
import { wordCount, type FinishState } from './promptDraft'
import { currentLine, showSkeleton } from './transcriptState'
import type { MicStatus } from './useMicLevel'
import type { Caption, SttLanguage, TranscriptionState } from './useTranscription'

/** Modo conversación (T-024): estado visible y acciones. La lógica vive en `useConversation`. */
export type ConversationUi = {
  enabled: boolean
  phase: ConversationPhase
  secondsLeft: number
  /** Pregunta reconocida que se enviará al terminar la cuenta atrás. */
  question: string | null
  notice: ConversationNotice | null
  onToggle: (enabled: boolean) => void
  onCancel: () => void
  onEdit: () => void
}

type Props = {
  micStatus: MicStatus
  stt: TranscriptionState
  /** Texto confirmado y provisional que se debe MOSTRAR (la visibilidad la decide `useTranscriptVisibility`). */
  finals: Caption[]
  partial: Caption | null
  language: SttLanguage
  onToggleMic: () => void
  onRetry: () => void
  onDismissTranscript: () => void
  /** Hay voz real detectada que Whisper aún no ha convertido en texto (ver `useVoicePending`). */
  pending: boolean
  /** Hay voz ahora mismo (con tolerancia a pausas): el orbe se funde en tres puntos de escucha. */
  speaking: boolean
  /** La frase en curso fue descartada por el usuario: no se muestra ni texto ni skeleton hasta una frase nueva. */
  suppressed: boolean
  /** El texto está en fundido de salida (se retirará en unos instantes). */
  fading: boolean
  /** Nivel del micrófono (0..1) para la amplitud de los tres puntos. */
  levelRef: RefObject<number>
  /** Amplitud REAL de la voz del asistente; solo se pasa si el motor la mide (voz neuronal local). */
  outputLevelRef?: RefObject<number>
  /** Borrador de la pregunta: texto completo acumulado y editable, SEPARADO de los subtítulos (ver `promptDraft`). */
  draft: { text: string; words: number; provisional: string }
  /** «Terminando transcripción…» tras pulsar Detener (finishing), completa (done) o posiblemente incompleta (incomplete). */
  finish: FinishState
  /** Editor de la pregunta abierto. El estado vive fuera para suspender la retirada automática de los subtítulos. */
  composerOpen: boolean
  onComposerOpenChange: (open: boolean) => void
  onDraftEdit: (text: string) => void
  onDraftDiscard: () => void
  /** Envía la pregunta del borrador al asistente (la valida y cierra el editor quien lo pasa). */
  onSend: () => void
  /** Hay una petición al asistente en curso. */
  assistantBusy: boolean
  /** Panel de respuesta (`AssistantAnswer`) y si está visible: mientras lo está, el dock no se minimiza. */
  answerPanel?: ReactNode
  answerOpen: boolean
  /** Fase de la IA: consultando el backend o reproduciendo la respuesta (nunca con el micrófono activo). */
  assistantPhase: AssistantPhase
  /** Detiene la reproducción de la respuesta. */
  onStopSpeech: () => void
  /** La consulta en curso es una consulta remota autorizada (Sonnet): el dock lo dice, no la presenta como local. */
  assistantRemote?: boolean
  /** Modo conversación: opcional; sin él el dock se comporta como siempre (dictado manual). */
  conversation?: ConversationUi
  /** Hueco para la futura entrada «Pregunta a la IA…» (input de texto). Sin ella se muestra un texto de ayuda. */
  promptSlot?: ReactNode
}

const MIC_ERRORS: Partial<Record<MicStatus, string>> = {
  denied: 'Permiso de micrófono denegado. Actívalo en los ajustes del navegador para este sitio y vuelve a probar.',
  'no-device': 'No se ha encontrado ningún micrófono. Conecta uno y vuelve a probar.',
  unsupported: 'Este navegador o contexto no permite acceder al micrófono (se necesita HTTPS o localhost).',
  lost: 'El micrófono se ha desconectado o se ha revocado el permiso. Puedes volver a activarlo.',
  error: 'No se ha podido iniciar el micrófono. Inténtalo de nuevo.',
}

/** Aviso breve cuando la transcripción no está disponible; la visualización de voz sigue funcionando. */
function sttNotice(stt: TranscriptionState): string | null {
  if (stt.phase !== 'unavailable') return null
  if (stt.reason === 'missing-package') return 'Transcripción no instalada (arranca con start.py)'
  if (stt.reason === 'missing-model') return 'Falta el modelo de Whisper (start.py --with-voice-model)'
  return 'Motor de transcripción no accesible'
}

const DOT = {
  info: 'bg-primary',
  warn: 'bg-amber-500',
  error: 'bg-red-600',
} as const

/**
 * Dock de IA inferior: una sola pieza flotante, de altura controlada. Una fila fija: identidad del asistente (orbe, o tres
 * puntos mientras se oye voz), zona central (ayuda, skeleton o UNA frase recortada a 3 líneas) y controles anclados a la
 * derecha. El orbe y los controles se alinean abajo: no se mueven cuando el texto crece hacia arriba. El texto completo se
 * lee bajo demanda («Ver completo»); el dock nunca muestra una barra de desplazamiento.
 */
export function AiDock(props: Props) {
  const { micStatus, stt, finals, partial, language, onToggleMic, onRetry, onDismissTranscript } = props
  const { pending, speaking, suppressed, fading, levelRef, outputLevelRef, draft, finish, composerOpen, onComposerOpenChange } = props
  const { onDraftEdit, onDraftDiscard, promptSlot, onSend, assistantBusy, answerPanel, answerOpen, assistantPhase, onStopSpeech, assistantRemote, conversation } = props
  const dockRef = useRef<HTMLElement>(null)
  const textRef = useRef<HTMLElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const summaryRef = useRef<HTMLButtonElement>(null)
  const micRef = useRef<HTMLButtonElement>(null)
  const writeRef = useRef<HTMLButtonElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const orbButtonRef = useRef<HTMLButtonElement>(null)
  const [overflowing, setOverflowing] = useState(false)
  const [preference, setPreference] = useState<DockPreference>('auto')
  const { sidebarExpanded, inert, overlayOpen, compact } = useDockLayout()
  const slotRef = useRef<HTMLSpanElement>(null)
  // Solo desarrollo: minimización TEMPORAL para la vista previa del coachmark (no toca `preference`; termina con la vista previa).
  const [previewMinimized, setPreviewMinimized] = useState(false)

  const requesting = micStatus === 'requesting'
  const capturing = micStatus === 'listening' || micStatus === 'no-signal'
  const micOn = capturing || requesting
  const noSignal = micStatus === 'no-signal'
  const hasText = finals.length > 0 || partial !== null
  const inProgress = partial !== null
  const micError = MIC_ERRORS[micStatus]
  const notice = sttNotice(stt)

  const line = currentLine(finals, partial)
  const shown = line?.text ?? ''
  // Con el editor abierto los subtítulos del dock se ocultan (el editor ya lo muestra todo): sin texto duplicado.
  const hasLive = hasText && !composerOpen
  const finishing = finish === 'finishing'
  const hasDraft = draft.words > 0
  // «Ver completo» solo si hay MÁS de lo que enseña el dock: texto recortado, o frases anteriores en el borrador.
  const needsMore = hasLive && (overflowing || draft.words > wordCount(shown))
  const lastFinal = finals.at(-1)?.text ?? ''

  // Presentación respecto al sidebar: se minimiza a su orbe solo en reposo (ver `dockLayout.ts`). Es la misma instancia:
  // la sección sigue montada (inerte y oculta), así que no se pierde estado ni se reinicia nada.
  const conversationActive = conversation !== undefined && (conversation.phase !== 'idle' || conversation.notice !== null)
  const busy = isDockBusy({ micOn, finishing, composerOpen, hasLive, pending, micError: Boolean(micError), answerOpen: answerOpen || conversationActive })
  const minimized = resolveDockMinimized({ sidebarExpanded, preference, busy, overlayOpen: overlayOpen || previewMinimized, compact })
  // Fase visual de la transición (el orbe es UNO: vive en el hueco del panel salvo cuando el dock está del todo minimizado).
  const view = useDockMorph(minimized, { panelRef: dockRef, slotRef, buttonRef: orbButtonRef })
  const orbInPanel = view !== 'closed'

  // Coachmark del orbe minimizado: solo con el orbe visible (minimizado), sin borrador (ya la usó) y sin drawer superpuesto.
  const coach = useCoachmark({ id: AI_DOCK_COACHMARK.id, eligible: minimized && !inert && !hasDraft, previewEligible: minimized && !inert })
  const { markUsed, previewing } = coach
  useEffect(() => {
    if (!previewing) setPreviewMinimized(false) // al salir de la vista previa el dock vuelve a su estado real
  }, [previewing])
  useEffect(() => {
    if (micOn) markUsed() // usar el micrófono = ya conoce la función
  }, [micOn, markUsed])

  // Espacio que ocupa el dock cuando está expandido Y no se puede minimizar (grabando, editor…): el menú de perfil lo usa para
  // colocarse por encima en lugar de quedar debajo. Con el dock minimizado o en reposo vale 0.
  useEffect(() => {
    const root = document.documentElement.style
    const el = dockRef.current
    if (minimized || !busy || !el) {
      root.setProperty('--dock-clearance', '0px')
      return
    }
    const update = () => root.setProperty('--dock-clearance', `${Math.ceil(el.getBoundingClientRect().height) + 24}px`)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => {
      observer.disconnect()
      root.setProperty('--dock-clearance', '0px')
    }
  }, [minimized, busy])

  // Móvil: el contenido reserva EXACTAMENTE el alto del componente visible (barra minimizada o panel abierto) más el margen
  // inferior y el área segura, y lo publica como `--dock-reserve-live` (AppShell lo usa en `--dock-reserve`). `offsetHeight`
  // y no el rectángulo: la transición aplica `transform` al panel y falsearía la medida. En escritorio no se publica.
  useEffect(() => {
    const root = document.documentElement.style
    const el = minimized ? orbButtonRef.current : dockRef.current
    if (!compact || !el) {
      root.removeProperty('--dock-reserve-live')
      return
    }
    const update = () => root.setProperty('--dock-reserve-live', `calc(${el.offsetHeight}px + var(--dock-bottom) + 1rem)`)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => {
      observer.disconnect()
      root.removeProperty('--dock-reserve-live')
    }
  }, [compact, minimized])

  // Móvil: el asistente ocupa la zona inferior (barra, editor, respuesta…) mientras no está minimizado. Lo publica como atributo de
  // <html> para que la barra de navegación se aparte y el espacio inferior (`--dock-bottom`) vuelva al borde (ver `index.css`).
  useEffect(() => {
    const root = document.documentElement
    if (compact && !minimized) root.setAttribute('data-dock-expanded', '')
    else root.removeAttribute('data-dock-expanded')
    return () => root.removeAttribute('data-dock-expanded')
  }, [compact, minimized])

  // Móvil: con el asistente abierto y en reposo, Escape lo vuelve a la barra (con actividad en curso no se cierra).
  useEffect(() => {
    if (!compact || minimized || busy) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // Solo si el foco está en el asistente (o en ninguna parte): otro Escape de la página no debe minimizarlo a la vez.
      const active = document.activeElement
      if (active && active !== document.body && !dockRef.current?.contains(active)) return
      setPreference('minimized')
      requestAnimationFrame(() => orbButtonRef.current?.focus())
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [compact, minimized, busy])

  // Solo desarrollo: permite a `/showcase` minimizar el asistente para previsualizar el coachmark del orbe.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const onMinimize = () => setPreviewMinimized(true)
    window.addEventListener('ai-dock:minimize', onMinimize)
    return () => window.removeEventListener('ai-dock:minimize', onMinimize)
  }, [])

  const openDock = () => {
    markUsed()
    setPreference('open')
    requestAnimationFrame(() => micRef.current?.focus())
  }
  const minimizeDock = () => {
    setPreference('minimized')
    requestAnimationFrame(() => orbButtonRef.current?.focus())
  }

  // Si el dock se minimiza solo (p. ej. al cerrar el editor) mientras tenía el foco, este pasa al orbe y no se pierde.
  const wasMinimized = useRef(minimized)
  useEffect(() => {
    if (minimized && !wasMinimized.current) {
      const active = document.activeElement
      if (!active || active === document.body || dockRef.current?.contains(active)) orbButtonRef.current?.focus()
    }
    wasMinimized.current = minimized
  }, [minimized])

  const openComposer = (opener: HTMLElement | null) => {
    openerRef.current = opener
    onComposerOpenChange(true)
  }
  const closeComposer = () => {
    onComposerOpenChange(false)
    // El foco vuelve a quien abrió el editor (o al micrófono si se abrió solo al terminar el dictado).
    const target = openerRef.current?.isConnected ? openerRef.current : micRef.current
    requestAnimationFrame(() => target?.focus())
  }

  // ¿El texto está recortado por el límite de 3 líneas? Se mide fuera del render (callbacks de rAF y de ResizeObserver).
  useEffect(() => {
    const el = textRef.current
    if (!el) return
    // En el texto en curso (anclado abajo) el desbordamiento es hacia arriba y no cuenta en `scrollHeight`: se mide el contenido.
    const measure = () => {
      const inner = el.dataset.dockText === 'partial' ? (el.firstElementChild as HTMLElement | null) : null
      setOverflowing((inner ? inner.offsetHeight : el.scrollHeight) > el.clientHeight + 1)
    }
    const raf = requestAnimationFrame(measure)
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [shown, hasLive])

  // Clic fuera = cerrar el texto, salvo que se esté reconociendo una frase en este momento.
  useEffect(() => {
    if (!hasText || inProgress) return
    const onDown = (event: PointerEvent) => {
      if (!dockRef.current?.contains(event.target as Node)) onDismissTranscript()
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [hasText, inProgress, onDismissTranscript])

  // ---- zona central (sin texto reconocido)
  // Reposo: sin prometer una entrada de texto que todavía no existe (ver `promptSlot`).
  let message = 'Pulsa Hablar para empezar'
  let messageTone = 'text-muted-foreground'
  if (micError) {
    message = 'Micrófono no disponible'
  } else if (finishing) {
    message = 'Terminando transcripción…'
    messageTone = 'text-foreground'
  } else if (requesting) {
    message = 'Esperando permiso del micrófono…'
  } else if (capturing) {
    messageTone = 'text-foreground'
    if (noSignal) message = 'No llega señal del micrófono'
    else if (stt.phase === 'preparing') message = 'Preparando motor local…'
    else if (stt.phase === 'error') message = 'Se interrumpió la transcripción'
    else if (stt.phase === 'unavailable') message = 'Micrófono activo'
    else message = conversation?.enabled ? 'Te escucho…' : 'Escuchando…'
  }
  // Skeleton: solo con voz real pendiente, motor listo y ningún texto visible. Nunca en silencio, sin motor o con error.
  const skeleton = showSkeleton({ capturing, noSignal, sttPhase: stt.phase, pending, hasText, suppressed })
  // En reposo con una pregunta en borrador: resumen compacto para abrir el editor (no es un panel aparte).
  const summary = !hasLive && !micOn && !finishing && hasDraft

  // ---- línea de estado compacta (dentro del dock)
  let meta: { text: string; tone: keyof typeof DOT; role?: 'alert' | 'status' } | null = null
  if (micError) meta = { text: micError, tone: 'error', role: 'alert' }
  else if (requesting) meta = { text: 'Esperando permiso del micrófono', tone: 'info', role: 'status' }
  else if (finishing) meta = { text: 'Terminando transcripción…', tone: 'info', role: 'status' }
  else if (noSignal)
    meta = { text: 'Sin señal: el micrófono puede estar silenciado o ser la entrada equivocada', tone: 'warn', role: 'alert' }
  else if (capturing) {
    const tone = stt.phase === 'error' ? 'error' : notice ? 'warn' : 'info'
    const idle = conversation?.enabled ? 'Modo conversación: termino solo tras unos 2 s de silencio' : 'Micrófono activo'
    meta = { text: notice ?? (stt.phase === 'error' ? stt.detail : idle), tone, role: 'status' }
  } else if (conversation?.phase === 'countdown') meta = { text: `Enviando en ${conversation.secondsLeft} s`, tone: 'info' }
  else if (assistantPhase === 'processing') meta = { text: assistantRemote ? 'Interpretando ejemplo sintético…' : 'Consultando datos locales…', tone: 'info', role: 'status' }
  else if (assistantPhase === 'speaking' || assistantPhase === 'paused')
    meta = { text: assistantPhase === 'paused' ? 'Respuesta en pausa' : 'Reproduciendo respuesta', tone: 'info', role: 'status' }
  else if (conversation?.notice) meta = { text: NOTICE_TEXT[conversation.notice], tone: 'warn', role: 'status' }
  else if (hasLive) meta = { text: 'Micrófono desactivado', tone: 'info', role: 'status' }
  const privacy =
    capturing && !noSignal
      ? stt.phase === 'listening' || stt.phase === 'transcribing'
        ? 'Audio transcrito solo en este equipo'
        : 'Solo se analiza el volumen'
      : null

  return (
    // `--dock-left` (definida por AppShell) = ancho real del sidebar en escritorio: el dock se centra en el ÁREA DE CONTENIDO.
    <div
      inert={inert}
      className="pointer-events-none fixed right-0 bottom-0 left-[var(--dock-left,0px)] z-30 flex justify-center pr-[max(0.75rem,var(--safe-right))] pb-[var(--dock-bottom)] pl-3 transition-[left] duration-200 motion-reduce:transition-none sm:pr-[max(1rem,var(--safe-right))] sm:pl-4"
    >
      {/* Móvil, editor o respuesta abiertos: velo muy ligero que separa el asistente de la página. NO es modal (`pointer-events-none`:
          la página sigue interactiva) y va dentro del contexto de apilamiento del dock, detrás de sus paneles. */}
      {compact && !minimized && (composerOpen || (answerOpen && answerPanel)) && (
        <div aria-hidden="true" data-dock-scrim className="animate-in fade-in pointer-events-none fixed inset-0 -z-10 bg-slate-900/40 duration-200 motion-reduce:animate-none" />
      )}
      <button
        ref={orbButtonRef}
        type="button"
        data-dock-orb
        onClick={openDock}
        inert={!minimized}
        aria-label={
          hasDraft
            ? `Abrir asistente de IA, pregunta en borrador de ${draft.words} ${draft.words === 1 ? 'palabra' : 'palabras'}`
            : micError
              ? 'Abrir asistente de IA, hay un error del micrófono'
              : 'Abrir asistente de IA, toca para preguntar o hablar'
        }
        className={cn(
          // Launcher B+ (T-036): Nodi flotante, sin disco ni aro. El botón es una zona transparente de 64 × 64 px (≥ 44) y lo único visible es el personaje.
          'group absolute right-[max(0.75rem,var(--safe-right))] bottom-[var(--dock-bottom)] grid size-16 place-items-center rounded-full bg-transparent sm:right-[max(1rem,var(--safe-right))]',
          // Sin transición de opacidad propia: su fundido lo anima `useDockMorph` junto con el panel. Solo se transforma al pasar el puntero (sin mover el layout).
          'transition-transform duration-200 [@media(hover:hover)]:hover:-translate-y-0.5 active:scale-95 motion-reduce:transition-none motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none',
          minimized ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
        )}
      >
        {/* Sombra de apoyo muy sutil: ancla a Nodi al suelo sin dibujar una plataforma. */}
        <span aria-hidden="true" className="pointer-events-none absolute bottom-1 left-1/2 h-1.5 w-8 -translate-x-1/2 rounded-full bg-primary/15 blur-[5px] transition-colors group-hover:bg-primary/25" />
        <span className="relative grid size-11 place-items-center">
          {view === 'closed' && <AssistantOrb active={false} floating phase={assistantPhase} error={Boolean(micError)} levelRef={levelRef} outputLevelRef={outputLevelRef} />}
        </span>
        {/* Indicación contextual: aparece al pasar el puntero o con el foco de teclado. Es absoluta (no mueve nada), no intercepta clics y es decorativa (el nombre lo da `aria-label`). */}
        <span
          aria-hidden="true"
          data-dock-orb-tip
          className="pointer-events-none absolute right-full mr-2 rounded-full border border-border bg-popover/95 px-3 py-1 text-xs font-medium whitespace-nowrap text-foreground opacity-0 transition-opacity duration-150 [@media(hover:hover)]:group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
        >
          Preguntar a Nodi
        </span>
        {hasDraft && <span aria-hidden="true" className="absolute top-2.5 right-2.5 size-2.5 rounded-full bg-primary ring-2 ring-ring" />}
      </button>
      {/* Debajo del orbe en el DOM: el orden de tabulación es orbe → consejo. Se ancla encima del orbe, alineado a su borde derecho. */}
      <FeatureCoachmark
        visible={coach.visible}
        title={AI_DOCK_COACHMARK.title}
        body={AI_DOCK_COACHMARK.body({ sttUnavailable: stt.phase === 'unavailable' })}
        actionLabel={AI_DOCK_COACHMARK.actionLabel}
        onAction={openDock}
        onClose={coach.dismiss}
        closeLabel={AI_DOCK_COACHMARK.closeLabel}
        targetRef={orbButtonRef}
        className="right-[max(0.75rem,var(--safe-right))] bottom-[calc(var(--dock-bottom)+4rem+0.75rem)] sm:right-[max(1rem,var(--safe-right))]"
      />
      <section
        ref={dockRef}
        aria-label="Asistente de IA"
        aria-hidden={minimized || undefined}
        inert={minimized}
        data-ai-dock
        data-minimized={minimized ? 'true' : 'false'}
        // La transformación de la transición se aplica al panel entero con origen arriba a la izquierda (ver `dockMorph.ts`).
        style={{ transformOrigin: '0 0' }}
        className={cn(
          'relative isolate w-[min(52rem,100%)] rounded-[1.75rem] p-2.5 text-foreground',
          minimized ? 'pointer-events-none' : 'pointer-events-auto',
        )}
      >
        {/* Fondo del panel en su propia capa: se desvanece sin arrastrar al orbe, que va por encima y no se funde nunca. */}
        <div
          aria-hidden="true"
          data-dock-bg
          className={cn(
            'ai-surface pointer-events-none absolute inset-0 -z-10 rounded-[1.75rem] transition-[box-shadow,border-color] duration-500 motion-reduce:transition-none',
            micOn && 'ai-surface--live',
          )}
        />
        {composerOpen && (
          <div data-dock-fade>
          <PromptComposer
            canSend={canSend(draft.text, micOn || finishing || Boolean(draft.provisional) || assistantBusy)}
            sending={assistantBusy}
            onSend={onSend}
            voiceSettings={<VoiceSettings lang={languageForRequest(language) ?? 'es'} />}
            text={draft.text}
            words={draft.words}
            provisional={draft.provisional}
            editable={!micOn && !finishing}
            capturing={micOn}
            finishing={finishing}
            incomplete={finish === 'incomplete'}
            onEdit={onDraftEdit}
            onClose={closeComposer}
            onDiscard={() => {
              onDraftDiscard()
              closeComposer()
            }}
          />
          </div>
        )}

        {answerOpen && !composerOpen && answerPanel && <div data-dock-fade>{answerPanel}</div>}

        {/* Fila fija: el orbe y los controles se alinean abajo y no se mueven cuando el texto crece hacia arriba. */}
        <div className="flex items-end gap-2 max-md:flex-wrap max-md:items-center sm:gap-3">
          {/* Hueco fijo del orbe: se mide como origen de la transición y mantiene el layout con o sin orbe dentro. */}
          <span ref={slotRef} data-dock-slot className="relative block size-11 shrink-0">
            {orbInPanel && (
              <span data-dock-orb-wrap className="block origin-center">
                {/* 60 fps solo mientras la fase real de la transición es closing/opening; `view` vuelve a open/closed al terminar, cancelarse o interrumpirse. */}
                <AssistantOrb active={micOn} speaking={speaking && capturing && !noSignal} phase={assistantPhase} error={Boolean(micError)} levelRef={levelRef} outputLevelRef={outputLevelRef} fps={view === 'closing' || view === 'opening' ? ORB_MORPH_FPS : ORB_IDLE_FPS} />
              </span>
            )}
          </span>

          <div
            data-dock-fade
            className={cn(
              'relative min-w-0 flex-1 transition-opacity duration-200 motion-reduce:transition-none',
              fading ? 'opacity-0' : 'opacity-100',
            )}
          >
            {/* Solo el texto CONFIRMADO se anuncia a lectores de pantalla; el provisional cambia demasiado. */}
            <p className="sr-only" aria-live="polite">
              {hasLive ? lastFinal : ''}
            </p>
            {conversation?.phase === 'countdown' && conversation.question ? (
              <div key="countdown" className="animate-in fade-in flex min-h-11 items-center duration-200 motion-reduce:animate-none">
                {/* Una sola vez (no cada segundo): la cuenta atrás visible va en la línea de estado. */}
                <p className="sr-only" role="status">
                  Pregunta reconocida: {conversation.question}. Se enviará en {conversation.secondsLeft} segundos. Puedes cancelar o editar.
                </p>
                <p aria-hidden="true" data-conversation-question className="line-clamp-3 text-base leading-snug break-words text-foreground sm:text-lg">
                  «{conversation.question}»
                </p>
              </div>
            ) : hasLive ? (
              <div key="text" className="animate-in fade-in flex min-h-11 items-start gap-1 duration-200 motion-reduce:animate-none sm:gap-2">
                <div className="relative min-w-0 flex-1 self-center py-0.5">
                  {/* Frase EN CURSO: anclada abajo, se ven las ÚLTIMAS 3 líneas (lo más reciente) con un fundido arriba.
                      Frase CONFIRMADA: se ve el principio, recortado a 3 líneas. Nunca hay barra de desplazamiento. */}
                  {inProgress ? (
                    <div
                      ref={textRef as React.RefObject<HTMLDivElement>}
                      aria-hidden="true"
                      data-dock-text="partial"
                      className={cn(
                        'flex max-h-[4.125em] flex-col justify-end overflow-hidden text-base leading-snug break-words text-foreground/85 italic sm:text-lg',
                        overflowing && 'dock-fade-top',
                      )}
                    >
                      <p>
                        {shown}
                        {/* \u2060 (unir palabras): el cursor no cae solo en una línea nueva */}
                        {'\u2060'}
                        <span className="ml-1 inline-block animate-pulse text-primary not-italic motion-reduce:animate-none">▍</span>
                      </p>
                    </div>
                  ) : (
                    <p
                      ref={textRef as React.RefObject<HTMLParagraphElement>}
                      aria-hidden="true"
                      data-dock-text="final"
                      className="line-clamp-3 text-base leading-snug break-words text-foreground sm:text-lg"
                    >
                      {shown}
                      {pending && (
                        <>
                          {'\u2060'}
                          <span className="ml-1 inline-block animate-pulse text-primary motion-reduce:animate-none">▍</span>
                        </>
                      )}
                    </p>
                  )}
                  {needsMore && (
                    // Superpuesto (no ocupa altura): así «Ver completo» no hace saltar el dock cuando el parcial se alarga.
                    <button
                      ref={moreRef}
                      type="button"
                      aria-expanded={composerOpen}
                      onClick={() => openComposer(moreRef.current)}
                      className={cn(
                        'absolute right-0 rounded bg-gradient-to-l from-white from-65% to-transparent pl-8 text-xs text-primary underline-offset-2 transition-colors hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        inProgress ? 'top-0.5' : 'bottom-0.5',
                      )}
                    >
                      Ver completo
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onDismissTranscript}
                  aria-label="Cerrar subtítulos"
                  title="Cerrar (Esc)"
                  className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:size-8"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              </div>
            ) : skeleton ? (
              // Procesamiento real (voz detectada, texto aún no entregado). Decorativo: sin anuncios ni porcentajes.
              <div
                key="skeleton"
                aria-hidden="true"
                data-dock-skeleton
                className="animate-in fade-in flex min-h-11 flex-col justify-center gap-2 py-1 duration-200 motion-reduce:animate-none"
              >
                <span className="skeleton-shimmer block h-3 w-4/5 rounded-full bg-primary/15" />
                <span className="skeleton-shimmer block h-3 w-1/2 rounded-full bg-primary/10" />
              </div>
            ) : summary ? (
              <div key="summary" className="animate-in fade-in flex min-h-11 items-center duration-200 motion-reduce:animate-none">
                <button
                  ref={summaryRef}
                  type="button"
                  data-draft-summary
                  aria-expanded={composerOpen}
                  aria-label={`${composerOpen ? 'Cerrar' : 'Abrir'} la pregunta en borrador, ${draft.words} ${draft.words === 1 ? 'palabra' : 'palabras'}`}
                  onClick={() => (composerOpen ? closeComposer() : openComposer(summaryRef.current))}
                  className="flex min-w-0 items-center gap-2 rounded-full py-1 text-left text-sm text-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:text-base"
                >
                  <span className="truncate">
                    Pregunta<span className="hidden sm:inline"> en borrador</span> · {draft.words} {draft.words === 1 ? 'palabra' : 'palabras'}
                    {finish === 'incomplete' && <span className="text-warning"> · incompleta</span>}
                  </span>
                  <span className="hidden shrink-0 text-xs text-primary underline underline-offset-2 sm:inline">{composerOpen ? 'Cerrar' : 'Abrir'}</span>
                </button>
              </div>
            ) : (
              <div key="message" className="animate-in fade-in flex min-h-11 items-center duration-200 motion-reduce:animate-none">
                {promptSlot && !micOn ? promptSlot : <p className={cn('text-sm sm:text-base', messageTone)}>{message}</p>}
              </div>
            )}
          </div>

          <div data-dock-fade className="flex shrink-0 items-center gap-2 max-md:w-full max-md:flex-wrap max-md:justify-end">
            {conversation && !micOn && !finishing && (
              <button
                type="button"
                data-conversation-toggle
                aria-pressed={conversation.enabled}
                aria-label={conversation.enabled ? 'Modo conversación activado: pulsa para volver al dictado manual' : 'Activar modo conversación por voz'}
                title={conversation.enabled ? 'Conversación: activada' : 'Conversación: desactivada'}
                onClick={() => conversation.onToggle(!conversation.enabled)}
                className={cn(
                  'flex h-11 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-4',
                  conversation.enabled ? 'border-primary/50 bg-primary/15 text-foreground hover:bg-primary/25' : 'border-border text-foreground hover:bg-foreground/5',
                )}
              >
                <MessagesSquare aria-hidden="true" className="size-4" />
                <span className="hidden sm:inline">Conversación</span>
              </button>
            )}
            {!micOn && !finishing && !composerOpen && (
              <button
                ref={writeRef}
                type="button"
                data-write-toggle
                aria-label="Escribir una pregunta"
                title="Escribir una pregunta"
                onClick={() => openComposer(writeRef.current)}
                className="flex h-11 items-center gap-2 rounded-full border border-border px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-4"
              >
                <PencilLine aria-hidden="true" className="size-4" />
                <span className="hidden sm:inline">Escribir</span>
              </button>
            )}
            {!busy && (
              <button
                type="button"
                onClick={minimizeDock}
                aria-label="Minimizar asistente"
                title="Minimizar"
                className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <ChevronsDown aria-hidden="true" className="size-4" />
              </button>
            )}
            <button
              ref={micRef}
              type="button"
              data-voice-toggle
              aria-pressed={capturing}
              aria-label={
                capturing
                  ? conversation?.enabled
                    ? 'Terminar y enviar'
                    : 'Detener micrófono'
                  : requesting
                    ? 'Esperando permiso del micrófono'
                    : finishing
                      ? 'Terminando transcripción'
                      : hasDraft
                        ? 'Continuar dictado: se añadirá a la pregunta'
                        : 'Activar micrófono'
              }
              disabled={requesting || finishing}
              onClick={onToggleMic}
              className={cn(
                'flex h-11 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60 sm:px-4',
                capturing
                  ? 'border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20'
                  : 'border-primary/40 bg-primary/10 text-primary-strong hover:bg-primary/20',
              )}
            >
              {capturing ? (
                <>
                  <span aria-hidden="true" className="relative flex size-2">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-600 opacity-60 motion-reduce:animate-none" />
                    <span className="relative inline-flex size-2 rounded-full bg-red-600" />
                  </span>
                  <MicOff aria-hidden="true" className="size-4" />
                  {/* Con el micrófono activo la acción de parar se lee también en móvil (sin etiqueta era solo un icono tras la fila de texto). */}
                  <span>{conversation?.enabled ? 'Terminar' : 'Detener'}</span>
                </>
              ) : (
                <>
                  <Mic aria-hidden="true" className="size-4" />
                  <span className="hidden sm:inline">{requesting ? 'Permiso…' : finishing ? 'Terminando…' : hasDraft ? 'Continuar' : 'Hablar'}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {meta && (
          <div data-dock-fade className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border px-1 pt-2 text-xs text-muted-foreground">
            <p role={meta.role} className="flex min-w-0 items-center gap-2">
              <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', DOT[meta.tone], meta.tone === 'info' && micOn && 'animate-pulse motion-reduce:animate-none')} />
              <span className={cn('min-w-0', meta.tone === 'error' && 'text-destructive', meta.tone === 'warn' && 'text-warning')}>{meta.text}</span>
              {stt.phase === 'error' && stt.recoverable && capturing && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="shrink-0 rounded text-primary underline underline-offset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  Reintentar
                </button>
              )}
            </p>
            {conversation && (conversation.phase === 'listening' || conversation.phase === 'finishing' || conversation.phase === 'countdown') && (
              <span className="flex items-center gap-2">
                {conversation.phase === 'countdown' && (
                  <button
                    type="button"
                    data-conversation-edit
                    onClick={conversation.onEdit}
                    className="inline-flex items-center gap-1 rounded-full border border-primary/40 px-2.5 py-1 text-primary transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <PencilLine aria-hidden="true" className="size-3" />
                    Editar
                  </button>
                )}
                <button
                  type="button"
                  data-conversation-cancel
                  onClick={() => {
                    conversation.onCancel()
                    requestAnimationFrame(() => micRef.current?.focus()) // el botón desaparece: el foco no se pierde en el body
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-foreground transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <X aria-hidden="true" className="size-3" />
                  Cancelar
                </button>
              </span>
            )}
            {(assistantPhase === 'speaking' || assistantPhase === 'paused') && (
              <button
                type="button"
                onClick={onStopSpeech}
                className="inline-flex items-center gap-1 rounded-full border border-teal-700/40 px-2.5 py-1 text-teal-800 transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Square aria-hidden="true" className="size-3" />
                Detener
              </button>
            )}
            {privacy && (
              <p className="text-muted-foreground">
                {privacy} · <kbd className="font-mono">Esc</kbd> para detener
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
