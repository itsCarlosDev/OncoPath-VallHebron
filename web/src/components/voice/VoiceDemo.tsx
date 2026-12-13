import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { LevelEstimate } from './micLevelEstimator'
import { AiDock } from './AiDock'
import { AssistantAnswer } from './AssistantAnswer'
import { canSend, languageForRequest } from './assistantLogic'
import { useConversation } from './useConversation'
import { assistantPhase } from './speechPrefs'
import type { AssistantResponse } from '@/lib/contracts'
import { shouldOpenComposer } from './promptDraft'
import { usePromptDraft } from './usePromptDraft'
import { useAssistant } from './useAssistant'
import { speechActions, useSpeechState } from './useSpeech'
import { outputLevel } from './speechStore'
import { useMicLevel } from './useMicLevel'
import { useTranscription, type SttDebugEvent } from './useTranscription'
import { useTranscriptVisibility } from './useTranscriptVisibility'
import { useVoicePending } from './useVoicePending'
import { VoiceEdgeVisualizer } from './VoiceEdgeVisualizer'

/** Diagnóstico temporal de desarrollo: abre la web con `?voice-debug`. Solo muestra números; no guarda audio. */
const DEBUG = new URLSearchParams(window.location.search).has('voice-debug')

function VoiceDebugOverlay({ debugRef, levelRef }: { debugRef: RefObject<LevelEstimate | null>; levelRef: RefObject<number> }) {
  const ref = useRef<HTMLPreElement>(null)
  useEffect(() => {
    let raf = 0
    const loop = () => {
      const d = debugRef.current
      let text = d
        ? `rms ${d.rms.toFixed(4)}  floor ${d.floor.toFixed(4)}  active ${d.active ? 1 : 0}  target ${d.target.toFixed(2)}  level ${d.level.toFixed(2)}  canvas ${(levelRef.current ?? 0).toFixed(2)}`
        : 'sin señal'
      const log = (window as unknown as { __stt?: SttDebugEvent[] }).__stt
      const last = log?.[log.length - 1]
      if (last) text += `\nstt ${last.kind} lag ${last.lagS.toFixed(2)}s decode ${last.decodeMs}ms`
      if (ref.current) ref.current.textContent = text
      ;(window as unknown as { __micDebug?: string }).__micDebug = text
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [debugRef, levelRef])
  return <pre ref={ref} className="pointer-events-none fixed top-2 left-2 z-30 rounded bg-black/70 px-2 py-1 font-mono text-[11px] whitespace-pre text-lime-300" />
}

/**
 * Prueba de voz: micrófono → nivel → halo en el borde, y (si está instalado) transcripción local → subtítulos en el dock.
 * Aquí solo se coordina el ciclo de vida; la presentación vive en `AiDock`. Cuando exista audio de salida de un asistente,
 * basta con alimentar `VoiceEdgeVisualizer`.
 */
export function VoiceDemo() {
  // Nivel de ENTRADA (micrófono). El nivel de SALIDA es otra cosa: Web Speech no expone su audio (vale 0); la voz
  // neuronal local sí lo mide con un `AnalyserNode` y `outputLevel` lo expone en vivo (0..1).
  const { status, start, stop, levelRef, debugRef, pcmSinkRef } = useMicLevel()
  const outputLevelRef = outputLevel
  const speech = useSpeechState()
  // Editor de la pregunta completa (abierto con «Ver completo», con el resumen del dock o solo al terminar un dictado).
  const [composerOpen, setComposerOpen] = useState(false)
  // Borrador completo y editable, SEPARADO de los subtítulos: se alimenta de los eventos de Whisper, no de la lista reciente.
  const draft = usePromptDraft()
  // Asistente: la pregunta confirmada del borrador se envía al backend; el borrador NO se borra (se descarta a mano).
  const assistant = useAssistant()
  const [answerOpen, setAnswerOpen] = useState(false)
  // El modo conversación decide qué hacer al terminar el reconocimiento (ref: el hook se crea después de la transcripción).
  const conversationFinishRef = useRef<((result: 'done' | 'incomplete') => boolean) | null>(null)
  const { state, finals, partial, finish, language, begin, end, pushPcm } = useTranscription({
    onSessionStart: draft.store.startSession, // continúa el borrador: el texto actual (con sus correcciones) pasa a la base
    onEvent: draft.store.applyEvent,
    onFinish: (result) => {
      // Cierra la sesión: si fue incompleta se conserva el último provisional; si no, un provisional sin final se descarta.
      draft.store.settle(result === 'incomplete')
      if (conversationFinishRef.current?.(result)) return // modo conversación: cuenta atrás o editor según el caso
      // Terminado el reconocimiento, el editor se abre solo con toda la pregunta (si hay algo que revisar).
      if (shouldOpenComposer(result, draft.store.getPromptText() === '')) setComposerOpen(true)
    },
  })
  // `no-signal` sigue capturando (puede recuperarse): el halo base se mantiene, pero el dock avisa del problema.
  const capturing = status === 'listening' || status === 'no-signal'
  const micActive = capturing || status === 'requesting'
  // Voz real sin texto aún: actividad del estimador + eventos de Whisper (la clave cambia con cada parcial o final).
  const textKey = `${finals.length}:${finals.at(-1)?.seq ?? -1}:${partial?.seq ?? -1}:${partial?.text ?? ''}`
  const { pending, speaking } = useVoicePending(debugRef, capturing, textKey)
  // Los subtítulos se retiran solos, pero no con el editor abierto ni con voz nueva (hablando o pendiente): un temporizador
  // anterior no debe ocultar texto mientras el usuario sigue en la conversación.
  const transcript = useTranscriptVisibility(finals, partial, pending || speaking || composerOpen)
  const { reset, hasText, dismiss } = transcript
  // Fase de la IA para el dock: el micrófono manda; nunca conviven escuchar, procesar y hablar.
  const requestLoading = assistant.state.phase === 'loading'
  const phase = assistantPhase({ micOn: micActive, requestLoading, speech: speech.status })
  const speakingNow = phase === 'speaking' || phase === 'paused'

  // El mismo audio del micrófono alimenta la transcripción: sin segundo permiso ni segunda captura.
  useEffect(() => {
    pcmSinkRef.current = pushPcm
    return () => {
      pcmSinkRef.current = null
    }
  }, [pcmSinkRef, pushPcm])

  const handleStart = () => {
    speechActions.stop() // la voz del asistente no debe colarse en el dictado
    if (conversation.state.enabled) conversation.begin() // turno nuevo y pregunta limpia
    reset() // los `seq` de la sesión nueva empiezan en 0: no deben heredar un cierre anterior
    void begin() // en paralelo al permiso: el motor se prepara mientras el navegador pregunta
    void start()
  }

  const handleStop = useCallback(() => {
    stop()
    end()
  }, [stop, end])

  // El micrófono terminó por otra vía (permiso denegado, desconexión, error): se cierra también la transcripción.
  useEffect(() => {
    if (!micActive && state.phase !== 'off') end()
  }, [micActive, state.phase, end])

  const submitQuestion = useCallback(
    (question: string) => {
      setComposerOpen(false)
      dismiss()
      setAnswerOpen(true)
      assistant.send(question, languageForRequest(language))
    },
    [assistant, language, dismiss],
  )

  const sendQuestion = useCallback(() => {
    const question = draft.store.getPromptText()
    if (!canSend(question, assistant.state.phase === 'loading')) return
    submitQuestion(question)
  }, [draft.store, assistant, submitQuestion])

  const conversation = useConversation({
    debugRef,
    micActive,
    sttPhase: state.phase,
    hasText: textKey !== '0:-1:-1:',
    assistantState: assistant.state,
    stopMic: handleStop,
    discardDraft: draft.store.discard,
    getText: draft.store.getPromptText,
    sendQuestion: submitQuestion,
  })
  useEffect(() => {
    conversationFinishRef.current = conversation.handleFinish
  }, [conversation.handleFinish])
  // «Editar» (o un texto que conviene revisar) devuelve el control: se abre el editor y no se envía nada.
  useEffect(() => {
    if (conversation.state.openEditor) setComposerOpen(true)
  }, [conversation.state.openEditor, conversation.state.turn])
  // Escape y el botón del micrófono: en conversación «Terminar» sigue el camino del silencio.
  const stopListening = useCallback(() => {
    if (!conversation.finish()) handleStop()
  }, [conversation, handleStop])

  // El panel se desmonta al cerrar o cancelar: el foco pasa al dock (no se pierde en el body).
  const focusDock = () => requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-write-toggle], [data-voice-toggle]')?.focus())

  const closeAnswer = useCallback(() => {
    assistant.reset() // cierra el panel y descarta una petición en vuelo
    setAnswerOpen(false)
    focusDock()
  }, [assistant])

  // Autorización remota: SOLO para la pregunta mostrada y SOLO por este clic (no se guarda ni se reutiliza).
  const authorizeRemote = useCallback(
    (response: AssistantResponse) => {
      if (!response.remote_available) return
      setAnswerOpen(true)
      assistant.send(response.question, response.lang, true)
    },
    [assistant],
  )

  // Cancelar una consulta en vuelo: vuelve al reposo (la pregunta sigue en el borrador; no se reproduce nada).
  const cancelRequest = useCallback(() => {
    assistant.cancel()
    setAnswerOpen(false)
    focusDock()
  }, [assistant])

  // Cerrar el editor NO borra la pregunta: solo vuelve al dock compacto (que enseña su resumen).
  const closeComposer = useCallback(() => {
    setComposerOpen(false)
    dismiss() // los subtítulos antiguos no reaparecen: queda el resumen del borrador
  }, [dismiss])

  // Escape, por prioridad: cierra el editor; si no, detiene el micrófono; si no, cierra el texto del dock.
  useEffect(() => {
    const advancing = conversation.state.phase === 'finishing' || conversation.state.phase === 'countdown'
    if (!capturing && !hasText && !composerOpen && !advancing) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (advancing && !composerOpen) {
        conversation.cancel() // Escape detiene el envío automático (cuenta atrás o cierre de Whisper)
        focusDock()
      } else if (composerOpen) {
        closeComposer()
        requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-draft-summary], [data-voice-toggle]')?.focus())
      } else if (capturing) stopListening()
      else dismiss()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [capturing, hasText, composerOpen, stopListening, dismiss, closeComposer, conversation])

  return (
    <>
      {/* Luz ambiental: entrada = nivel real del micrófono; respuesta hablada = halo en reposo (sin nivel: no se finge energía);
          consultando = luz tenue. */}
      <VoiceEdgeVisualizer levelRef={capturing ? levelRef : outputLevelRef} active={capturing || speakingNow} arming={status === 'requesting' || (phase === 'processing')} />
      {DEBUG && <VoiceDebugOverlay debugRef={debugRef} levelRef={levelRef} />}
      <AiDock
        micStatus={status}
        stt={state}
        finals={transcript.finals}
        partial={transcript.partial}
        language={language}
        onToggleMic={() => (capturing ? stopListening() : handleStart())}
        onRetry={() => void begin()}
        onDismissTranscript={dismiss}
        pending={pending}
        speaking={speaking}
        suppressed={transcript.suppressed}
        fading={transcript.fading}
        levelRef={levelRef}
        outputLevelRef={speech.engine === 'neural' ? outputLevelRef : undefined}
        draft={{ text: draft.text, words: draft.words, provisional: draft.provisional }}
        finish={finish}
        composerOpen={composerOpen}
        onComposerOpenChange={(open) => {
          if (!open) return closeComposer()
          if (assistant.state.phase === 'loading') assistant.cancel() // editar una pregunta nueva descarta la petición en vuelo
          setComposerOpen(true)
        }}
        onSend={sendQuestion}
        assistantBusy={requestLoading}
        assistantRemote={assistant.state.phase === 'loading' && assistant.state.remote}
        assistantPhase={phase}
        conversation={{
          enabled: conversation.state.enabled,
          phase: conversation.state.phase,
          secondsLeft: conversation.state.secondsLeft,
          question: conversation.state.question,
          notice: conversation.state.notice,
          onToggle: conversation.toggle,
          onCancel: conversation.cancel,
          onEdit: conversation.edit,
        }}
        onStopSpeech={speechActions.stop}
        answerOpen={answerOpen && assistant.state.phase !== 'idle'}
        answerPanel={
          <AssistantAnswer state={assistant.state} onCancel={cancelRequest} onRetry={assistant.retry} onAuthorizeRemote={authorizeRemote} onClose={closeAnswer} micActive={micActive} />
        }
        onDraftEdit={draft.store.edit}
        onDraftDiscard={() => {
          draft.store.discard()
          setComposerOpen(false)
          dismiss()
        }}
      />
    </>
  )
}
