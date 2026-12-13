import { useEffect, useRef, useState, type RefObject } from 'react'
import { initialPending, stepPending, type PendingState } from './transcriptState'
import type { LevelEstimate } from './micLevelEstimator'

const TICK_MS = 100

/**
 * Dos señales derivadas de datos que ya existen (actividad de voz del estimador del micrófono en `debugRef` y eventos de
 * texto en `eventKey`), sin progreso inventado:
 *  - `pending`: hay voz que Whisper aún no ha convertido en texto (alimenta el skeleton; ver `stepPending`).
 *  - `speaking`: hay voz ahora mismo, tolerando los valles entre sílabas (alimenta los tres puntos de escucha).
 */
export function useVoicePending(
  debugRef: RefObject<LevelEstimate | null>,
  enabled: boolean,
  eventKey: string,
): { pending: boolean; speaking: boolean } {
  const [signal, setSignal] = useState({ pending: false, speaking: false })
  const keyRef = useRef(eventKey)
  useEffect(() => {
    keyRef.current = eventKey // se lee en el intervalo; no provoca renders
  })

  useEffect(() => {
    if (!enabled) return
    let state: PendingState = initialPending(keyRef.current)
    const id = window.setInterval(() => {
      state = stepPending(state, {
        active: debugRef.current?.active === true,
        now: performance.now(),
        dtMs: TICK_MS,
        key: keyRef.current,
      })
      // Solo se re-renderiza cuando cambia algo: la señal se evalúa cada 100 ms, los renders son raros.
      setSignal((prev) => (prev.pending === state.pending && prev.speaking === state.speaking ? prev : { pending: state.pending, speaking: state.speaking }))
    }, TICK_MS)
    return () => {
      window.clearInterval(id)
      setSignal({ pending: false, speaking: false })
    }
  }, [debugRef, enabled])

  return enabled ? signal : { pending: false, speaking: false }
}
