import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchSttStatus } from '@/lib/api'
import { wsUrl } from '@/lib/apiBase'
import type { SttReason } from '@/lib/contracts'
import { parseSttMessage } from '@/lib/stt'
import { PCM_SAMPLE_RATE } from './pcmTap'
import { nextFinish, type DraftEvent, type FinishEvent, type FinishState } from './promptDraft'

import { parseStoredLanguage, sttStartMessage, type SttLanguage } from './sttLanguage'

export type { SttLanguage }

export type TranscriptionState =
  | { phase: 'off' }
  | { phase: 'preparing' } // consultando el estado, conectando y cargando el modelo
  | { phase: 'listening' } // motor listo; esperando voz
  | { phase: 'transcribing' } // hay una frase en curso (texto provisional)
  | { phase: 'unavailable'; reason: SttReason | 'no-api'; detail: string }
  | { phase: 'error'; detail: string; recoverable: boolean }

export interface Caption {
  seq: number
  text: string
}

/**
 * Solo para los SUBTÍTULOS: cuántas frases recientes conserva `finals`. NO limita la pregunta: el borrador completo
 * (`promptDraft`) se alimenta directamente de los eventos (`onEvent`) y no depende de esta lista.
 */
const MAX_SUBTITLE_FINALS = 8
/** Audio acumulado mientras el motor carga: evita perder las primeras palabras. Acotado. */
const MAX_STARTUP_CHUNKS = 30 // 3 s
/** Si el socket acumula más que esto sin enviar, se descartan trozos antes que crecer sin límite. */
const MAX_BUFFERED_BYTES = 512 * 1024
const STOP_GRACE_MS = 4000

/** Medidas para validar la latencia (solo con `?voice-debug`): no se guarda audio ni texto fuera de memoria. */
export interface SttDebugEvent {
  kind: string
  seq: number
  text: string
  /** Segundos de audio enviados cuando llegó el evento y fin del audio que cubre: su resta es el retraso. */
  sentS: number
  endS: number
  lagS: number
  decodeMs: number
}

const DEBUG = new URLSearchParams(window.location.search).has('voice-debug')

const LANGUAGE_KEY = 'hack.stt.language'
/** El idioma elegido se recuerda durante la sesión del navegador (sessionStorage; puede no estar disponible). */
function loadLanguage(): SttLanguage {
  try {
    return parseStoredLanguage(window.sessionStorage.getItem(LANGUAGE_KEY))
  } catch {
    return parseStoredLanguage(null)
  }
}

/**
 * Cliente del canal local de transcripción (`/api/stt/ws`). Es opcional: si el motor no está instalado o falla, el
 * estado lo explica y la visualización de voz sigue funcionando. No abre el micrófono: recibe PCM por `pushPcm`.
 */
export interface TranscriptionCallbacks {
  /** Empieza una sesión (síncrono, antes de cualquier evento). `session` identifica a TODOS sus eventos. */
  onSessionStart?: (session: number) => void
  /** Cada texto provisional o final de Whisper, con la sesión que lo generó. */
  onEvent?: (event: DraftEvent) => void
  /** Terminó el reconocimiento tras «Detener»: `done` (completo) o `incomplete` (timeout o conexión perdida). */
  onFinish?: (result: 'done' | 'incomplete') => void
}

export function useTranscription(callbacks: TranscriptionCallbacks = {}) {
  const [state, setState] = useState<TranscriptionState>({ phase: 'off' })
  const [finals, setFinals] = useState<Caption[]>([])
  const [partial, setPartial] = useState<Caption | null>(null)
  const [language, setLanguageState] = useState<SttLanguage>(loadLanguage)
  // «Terminando transcripción…» (finishing), completa (done) o posiblemente incompleta (incomplete).
  const [finish, setFinishState] = useState<FinishState>('idle')
  const finishRef = useRef<FinishState>('idle')
  const callbacksRef = useRef(callbacks)
  useEffect(() => {
    callbacksRef.current = callbacks // siempre la versión más reciente, sin recrear los manejadores del WebSocket
  })
  const advanceFinish = useCallback((event: FinishEvent) => {
    finishRef.current = nextFinish(finishRef.current, event)
    setFinishState(finishRef.current)
  }, [])

  const wsRef = useRef<WebSocket | null>(null)
  const readyRef = useRef(false)
  const stoppingRef = useRef(false)
  const stopTimerRef = useRef<number | undefined>(undefined)
  const startupRef = useRef<Int16Array[]>([])
  const sentSamplesRef = useRef(0)
  const attemptRef = useRef(0)
  const languageRef = useRef<SttLanguage>(language)
  const abortRef = useRef<AbortController | null>(null)

  const teardown = useCallback(() => {
    attemptRef.current++
    window.clearTimeout(stopTimerRef.current)
    abortRef.current?.abort()
    abortRef.current = null
    const ws = wsRef.current
    wsRef.current = null
    if (ws) {
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close()
    }
    readyRef.current = false
    stoppingRef.current = false
    startupRef.current = []
  }, [])

  const send = useCallback((pcm: Int16Array) => {
    const ws = wsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) return // cola local llena: se prefiere perder audio a acumular
    ws.send(pcm as Int16Array<ArrayBuffer>) // siempre un ArrayBuffer completo (ver pcmTap)
    sentSamplesRef.current += pcm.length
  }, [])

  /** Receptor de PCM 16 kHz mono (trozos de 100 ms) desde la sesión de micrófono existente. */
  const pushPcm = useCallback(
    (pcm: Int16Array) => {
      const ws = wsRef.current
      if (!ws || stoppingRef.current) return
      if (readyRef.current) return send(pcm)
      startupRef.current.push(pcm)
      if (startupRef.current.length > MAX_STARTUP_CHUNKS) startupRef.current.shift()
    },
    [send],
  )

  const begin = useCallback(
    async (lang: SttLanguage = languageRef.current) => {
      teardown() // reinicia limpio también si ya había una sesión (p. ej. «Reintentar»)
      const attempt = attemptRef.current
      const controller = new AbortController()
      abortRef.current = controller
      sentSamplesRef.current = 0
      advanceFinish('begin')
      callbacksRef.current.onSessionStart?.(attempt) // antes de cualquier evento: el borrador continúa o empieza limpio
      setFinals([])
      setPartial(null)
      setState({ phase: 'preparing' })
      try {
        const status = await fetchSttStatus(controller.signal)
        if (attempt !== attemptRef.current) return
        if (!status.available) {
          setState({ phase: 'unavailable', reason: status.reason, detail: status.detail })
          return
        }
      } catch (error) {
        if (attempt !== attemptRef.current) return
        const detail = error instanceof Error ? error.message : 'No se pudo consultar el motor local.'
        setState({ phase: 'unavailable', reason: 'no-api', detail })
        return
      }

      const ws = new WebSocket(wsUrl('/api/stt/ws'))
      ws.binaryType = 'arraybuffer'
      wsRef.current = ws
      ws.onopen = () => ws.send(sttStartMessage(lang))
      ws.onmessage = (event: MessageEvent<unknown>) => {
        if (attempt !== attemptRef.current) return
        const message = parseSttMessage(event.data)
        if (!message) return
        if (message.type === 'status') {
          if (message.state === 'ready') {
            readyRef.current = true
            setState({ phase: 'listening' })
            for (const chunk of startupRef.current) send(chunk) // lo hablado mientras cargaba el modelo
            startupRef.current = []
          } else if (message.state === 'unavailable') {
            setState({ phase: 'unavailable', reason: message.reason, detail: message.detail })
          } else if (message.state === 'error') {
            setState({ phase: 'error', detail: message.detail, recoverable: message.recoverable })
          }
          return
        }
        callbacksRef.current.onEvent?.({ session: attempt, kind: message.kind, seq: message.seq, text: message.text })
        const caption = { seq: message.seq, text: message.text }
        if (DEBUG) {
          const sentS = sentSamplesRef.current / PCM_SAMPLE_RATE
          const log = ((window as unknown as { __stt?: SttDebugEvent[] }).__stt ??= [])
          log.push({ kind: message.kind, seq: message.seq, text: message.text, sentS, endS: message.end_s, lagS: sentS - message.end_s, decodeMs: message.decode_ms })
        }
        if (message.kind === 'partial') {
          setPartial(caption)
          setState((s) => (s.phase === 'listening' || s.phase === 'error' ? { phase: 'transcribing' } : s))
        } else {
          setPartial((p) => (p && p.seq === caption.seq ? null : p))
          setFinals((list) => [...list.filter((c) => c.seq !== caption.seq), caption].slice(-MAX_SUBTITLE_FINALS))
          setState((s) => (s.phase === 'transcribing' || s.phase === 'error' ? { phase: 'listening' } : s))
        }
      }
      ws.onerror = () => undefined // el detalle llega por onclose
      ws.onclose = () => {
        if (attempt !== attemptRef.current) return
        const wasReady = readyRef.current
        wsRef.current = null
        readyRef.current = false
        startupRef.current = []
        setPartial(null)
        if (stoppingRef.current) {
          stoppingRef.current = false
          window.clearTimeout(stopTimerRef.current) // cierre normal: el plazo de 4 s ya no aplica (si no, marcaría «incompleta» después)
          setState({ phase: 'off' })
          advanceFinish('closed') // el servidor envió lo pendiente y cerró: la pregunta está completa
          callbacksRef.current.onFinish?.('done')
          return
        }
        if (wasReady) advanceFinish('lost') // conexión perdida durante el dictado: lo recuperado puede estar incompleto
        // Cierre del servidor tras unavailable/error se conserva; un cierre inesperado es un error recuperable.
        setState((s) =>
          s.phase === 'unavailable' || (s.phase === 'error' && !s.recoverable)
            ? s
            : { phase: 'error', detail: 'Se perdió la conexión con el motor local.', recoverable: true },
        )
      }
    },
    [advanceFinish, send, teardown],
  )

  /** Detiene la transcripción: el servidor cierra la frase en curso y envía su final antes de despedirse. */
  const end = useCallback(() => {
    const ws = wsRef.current
    if (!ws) {
      teardown()
      setPartial(null)
      setState((s) => (s.phase === 'unavailable' || s.phase === 'error' ? s : { phase: 'off' }))
      // La conexión ya se había perdido durante el dictado: al parar se avisa de que puede faltar el final.
      if (finishRef.current === 'incomplete') callbacksRef.current.onFinish?.('incomplete')
      return
    }
    stoppingRef.current = true
    startupRef.current = []
    advanceFinish('stop-sent') // «Terminando transcripción…»: se espera el final pendiente del servidor
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }))
    window.clearTimeout(stopTimerRef.current)
    stopTimerRef.current = window.setTimeout(() => {
      // Si el servidor no responde, se corta: nada queda abierto y se avisa de que puede faltar la última parte.
      const current = wsRef.current
      teardown()
      if (current) setState({ phase: 'off' })
      setPartial(null)
      advanceFinish('timeout')
      callbacksRef.current.onFinish?.('incomplete')
    }, STOP_GRACE_MS)
  }, [advanceFinish, teardown])

  const setLanguage = useCallback((lang: SttLanguage) => {
    languageRef.current = lang
    setLanguageState(lang)
    try {
      window.sessionStorage.setItem(LANGUAGE_KEY, lang)
    } catch {
      /* sin almacenamiento: solo se pierde la memoria entre recargas */
    }
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'language', language: lang }))
  }, [])

  useEffect(() => teardown, [teardown])

  return { state, finals, partial, finish, language, setLanguage, begin, end, pushPcm }
}
