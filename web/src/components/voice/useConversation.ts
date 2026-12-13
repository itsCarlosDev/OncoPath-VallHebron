import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { canSend, type AssistantState } from './assistantLogic'
import {
  COUNTDOWN_SECONDS,
  CONVERSATION_IDLE,
  conversationReducer,
  createEndpointDetector,
  finishDisposition,
  FINISH_TIMEOUT_MS,
  spokenSummary,
  type ConversationEvent,
  type ConversationState,
} from './conversationLogic'
import type { LevelEstimate } from './micLevelEstimator'
import * as speechStore from './speechStore'
import { useSpeechState } from './useSpeech'
import type { TranscriptionState } from './useTranscription'

const POLL_MS = 100
const NOTICE_MS = 10_000
/** Si el navegador no ha empezado a hablar tras este tiempo (política de audio, voz que no arranca), no se afirma que suene. */
const SPEECH_START_TIMEOUT_MS = 4000

type Deps = {
  debugRef: RefObject<LevelEstimate | null>
  micActive: boolean
  sttPhase: TranscriptionState['phase']
  /** Whisper ya ha entregado texto de esta grabación. */
  hasText: boolean
  assistantState: AssistantState
  /** Detiene el micrófono y pide el cierre de la transcripción (mismo camino que «Detener»). */
  stopMic: () => void
  discardDraft: () => void
  getText: () => string
  /** Envía una pregunta al asistente (sin consentimiento remoto: eso solo lo concede un clic). */
  sendQuestion: (question: string) => void
}

/**
 * Modo conversación: orquesta el turno hablar → (silencio) → transcribir → cuenta atrás → enviar → leer la respuesta.
 * Todas las transiciones viven en `conversationReducer` (puro y probado); aquí solo hay temporizadores y efectos, y todos
 * se limpian al cambiar de fase o desmontar. El estado vive en un ref síncrono (los eventos asíncronos de Whisper lo
 * leen sin esperar a un render) y se refleja en React para la interfaz.
 *
 * Nada se activa solo: el micrófono solo se abre con «Hablar», la voz solo suena para una respuesta de ESTE modo y nunca
 * se activa el ejemplo remoto durante el dictado.
 */
export function useConversation(deps: Deps) {
  const { micActive, sttPhase, assistantState, stopMic } = deps
  const [state, setState] = useState<ConversationState>(CONVERSATION_IDLE)
  const stateRef = useRef<ConversationState>(CONVERSATION_IDLE)
  const [speechWatch, setSpeechWatch] = useState<number | null>(null)
  const spokeRef = useRef(false) // esta instancia inició una lectura: al desmontar se corta
  const speakTimerRef = useRef<number | undefined>(undefined)
  /** Se canceló o abandonó mientras se grababa: el texto que Whisper entregue tarde se descarta. */
  const discardPendingRef = useRef(false)
  const depsRef = useRef(deps)
  useEffect(() => {
    depsRef.current = deps
  })

  const dispatch = useCallback((event: ConversationEvent) => {
    const next = conversationReducer(stateRef.current, event)
    if (next === stateRef.current) return
    stateRef.current = next
    setState(next)
  }, [])

  // ---- acciones de la interfaz
  const toggle = useCallback(
    (enabled: boolean) => {
      window.clearTimeout(speakTimerRef.current)
      if (!enabled) setSpeechWatch(null)
      dispatch({ type: 'enable', enabled })
    },
    [dispatch],
  )

  /** «Hablar» con el modo activo: turno nuevo y pregunta limpia (no se continúa el borrador de otra). */
  const begin = useCallback(() => {
    window.clearTimeout(speakTimerRef.current) // una lectura pendiente del turno anterior ya no procede
    discardPendingRef.current = false
    depsRef.current.discardDraft()
    dispatch({ type: 'start' })
  }, [dispatch])

  /** Terminar la grabación a mano (botón o Escape): sigue el mismo camino que el silencio. */
  const finish = useCallback(() => {
    if (stateRef.current.phase !== 'listening') return false
    dispatch({ type: 'end' })
    depsRef.current.stopMic()
    return true
  }, [dispatch])

  const cancel = useCallback(() => {
    const phase = stateRef.current.phase
    if (phase === 'idle') return
    dispatch({ type: 'cancel' })
    window.clearTimeout(speakTimerRef.current)
    if (phase === 'listening' || phase === 'finishing') {
      discardPendingRef.current = true
      depsRef.current.discardDraft()
      if (phase === 'listening') depsRef.current.stopMic()
    }
  }, [dispatch])

  /** Abandona el turno en curso (sin voz, micrófono perdido, motor no disponible) sin enviar nada. */
  const abort = useCallback(
    (notice: 'no-speech' | 'mic' | 'unavailable') => {
      discardPendingRef.current = true
      dispatch({ type: 'abort', notice })
    },
    [dispatch],
  )

  const edit = useCallback(() => dispatch({ type: 'edit' }), [dispatch])

  /**
   * Fin del reconocimiento (callback de `useTranscription`). Devuelve true si el modo conversación lo gestiona (entonces el
   * editor no se abre por su cuenta). Un turno cancelado o abandonado descarta lo que llegara tarde.
   */
  const handleFinish = useCallback(
    (result: 'done' | 'incomplete') => {
      const current = stateRef.current
      if (!current.enabled) return false
      const action = finishDisposition(current.phase, discardPendingRef.current)
      if (action === 'finish') {
        const text = depsRef.current.getText()
        // Una pregunta que el asistente rechazaría (demasiado larga) tampoco se envía sola: se revisa.
        const sendable = text === '' || canSend(text, false)
        dispatch({ type: 'finished', turn: current.turn, text, result: sendable ? result : 'incomplete' })
      }
      else if (action === 'discard') depsRef.current.discardDraft()
      discardPendingRef.current = false
      return true
    },
    [dispatch],
  )

  // ---- detector de fin de voz (solo escuchando)
  const listening = state.phase === 'listening'
  const turn = state.turn
  useEffect(() => {
    if (!listening) return
    const detector = createEndpointDetector()
    const id = window.setInterval(() => {
      const d = depsRef.current
      const ready = d.sttPhase === 'listening' || d.sttPhase === 'transcribing'
      const verdict = detector.step({ active: d.debugRef.current?.active === true, hasText: d.hasText, ready, dtMs: POLL_MS })
      if (verdict === 'silence' || verdict === 'max') {
        window.clearInterval(id)
        finish()
      } else if (verdict === 'no-speech') {
        window.clearInterval(id)
        abort('no-speech')
        d.stopMic()
        d.discardDraft()
      }
    }, POLL_MS)
    return () => window.clearInterval(id)
  }, [listening, turn, finish, abort])

  // Sin micrófono (permiso denegado, desconexión, error) o sin motor de transcripción: se abandona el turno.
  useEffect(() => {
    if (!listening) return
    if (!micActive) abort('mic')
    else if (sttPhase === 'unavailable') {
      abort('unavailable')
      stopMic()
    }
  }, [listening, micActive, sttPhase, abort, stopMic])

  // «Terminando…» no puede quedarse colgado: pasado el plazo, el control vuelve al usuario con el texto para revisar.
  useEffect(() => {
    if (state.phase !== 'finishing') return
    const id = window.setTimeout(() => dispatch({ type: 'finish-timeout', turn }), FINISH_TIMEOUT_MS)
    return () => window.clearTimeout(id)
  }, [state.phase, turn, dispatch])

  // Cuenta atrás: un tick por segundo; cualquier salida de la fase (cancelar, editar, apagar el modo) limpia el temporizador.
  useEffect(() => {
    if (state.phase !== 'countdown') return
    const id = window.setTimeout(() => dispatch({ type: 'tick', turn }), 1000)
    return () => window.clearTimeout(id)
  }, [state.phase, state.secondsLeft, turn, dispatch])

  // Envío automático: UNA vez por turno (el ref lo garantiza aunque el efecto se repita) y solo con texto válido.
  const sentTurnRef = useRef(-1)
  const sawLoadingRef = useRef(false)
  useEffect(() => {
    if (state.phase !== 'awaiting' || sentTurnRef.current === turn || !state.question) return
    sentTurnRef.current = turn
    sawLoadingRef.current = false
    depsRef.current.sendQuestion(state.question)
  }, [state.phase, state.question, turn])

  // Respuesta: se lee solo si es de ESTE turno, correcta y con el modo aún activo. Cancelada o fallida: no se lee nada.
  useEffect(() => {
    if (state.phase !== 'awaiting' || sentTurnRef.current !== turn) return
    if (assistantState.phase === 'loading') {
      sawLoadingRef.current = true
      return
    }
    // Solo cuenta lo que llega TRAS ver la petición de este turno: una respuesta anterior de la misma pregunta no se lee.
    if (!sawLoadingRef.current) return
    if (assistantState.phase === 'idle') dispatch({ type: 'answer-failed', turn }) // cancelada o cerrada por el usuario
    else if (assistantState.phase === 'failed') {
      if (assistantState.question === state.question) dispatch({ type: 'answer-failed', turn })
    } else if (assistantState.question === state.question) {
      const response = assistantState.response
      dispatch({ type: 'responded', turn })
      if (response.status === 'ok') {
        // La lectura se difiere un ciclo: el panel de respuesta acaba de montarse y su limpieza de montaje (StrictMode en
        // desarrollo) llama a `stop()`; leída en el mismo ciclo, la voz se cancelaba a los ~8 ms (observado en QA).
        // Sigue siendo de ESTE turno: pulsar Hablar, cancelar o apagar el modo (turno nuevo) la anula.
        const text = spokenSummary(response.tts_text || response.answer)
        const lang = response.lang
        window.clearTimeout(speakTimerRef.current)
        speakTimerRef.current = window.setTimeout(() => {
          const now = stateRef.current
          if (!now.enabled || now.turn !== turn || now.phase !== 'idle') return
          const spoke = speechStore.speak(text, lang, true)
          spokeRef.current = spoke
          if (spoke) setSpeechWatch(turn)
          else dispatch({ type: 'speech-blocked' }) // sin voz utilizable o sin soporte: queda «Escuchar», sin fingir que suena
        }, 0)
      }
    }
  }, [state.phase, state.question, turn, assistantState, dispatch])

  // Vigilancia del arranque de la voz: error real del navegador o «starting» eterno ⇒ aviso (nunca se afirma que sonó).
  const speech = useSpeechState()
  useEffect(() => {
    if (speechWatch === null) return
    if (speech.error) {
      setSpeechWatch(null)
      dispatch({ type: 'speech-blocked' })
      return
    }
    if (speech.status !== 'starting') {
      setSpeechWatch(null) // empezó a hablar (o terminó): la vigilancia ya no hace falta
      return
    }
    const id = window.setTimeout(() => {
      if (speechStore.getState().status === 'starting') {
        speechStore.stop()
        dispatch({ type: 'speech-blocked' })
      }
      setSpeechWatch(null)
    }, SPEECH_START_TIMEOUT_MS)
    return () => window.clearTimeout(id)
  }, [speechWatch, speech.status, speech.error, dispatch])

  // Los avisos se retiran solos.
  useEffect(() => {
    if (!state.notice) return
    const id = window.setTimeout(() => dispatch({ type: 'ack-notice' }), NOTICE_MS)
    return () => window.clearTimeout(id)
  }, [state.notice, dispatch])

  // Al desmontar: si la voz es de este modo, se corta. (Micrófono, transcripción y petición se limpian en sus hooks.)
  useEffect(
    () => () => {
      window.clearTimeout(speakTimerRef.current)
      if (spokeRef.current) speechStore.stop()
    },
    [],
  )

  return useMemo(
    () => ({ state, toggle, begin, finish, cancel, edit, handleFinish, countdownSeconds: COUNTDOWN_SECONDS }),
    [state, toggle, begin, finish, cancel, edit, handleFinish],
  )
}
