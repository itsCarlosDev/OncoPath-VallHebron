import { useCallback, useEffect, useState } from 'react'
import {
  applyDismissal,
  contentKey,
  dismissMark,
  fadeActive,
  isSuppressed,
  lingerShouldRun,
  TRANSCRIPT_FADE_MS,
} from './transcriptState'
import type { Caption } from './useTranscription'

/** Tras la última frase confirmada el texto se queda este tiempo y se retira solo; el usuario puede quitarlo antes. */
export const TRANSCRIPT_LINGER_MS = 6000

/**
 * Qué parte de la transcripción se muestra. No borra nada del estado de transcripción: solo recuerda hasta qué frase
 * (`seq`) se ha descartado (ver `transcriptState`), así que una actualización tardía de una frase cerrada no la reabre y
 * una frase nueva reaparece sola.
 *
 * - `dismiss()` retira el texto actual al instante (botón X, clic fuera o Escape).
 * - `inProgress`: hay una frase en curso. `suppressed`: esa frase fue descartada y sigue llegando.
 * - Retirada automática: ~6 s tras la última novedad, con un fundido de salida (`fading`). No corre con una frase en
 *   curso ni mientras `hold` (voz pendiente o el usuario leyendo el texto completo) y, si llega voz o texto nuevo durante
 *   el fundido, se cancela y el texto vuelve a verse: un temporizador anterior nunca oculta contenido nuevo.
 * - `reset()` se llama al empezar una sesión nueva: los `seq` vuelven a 0 en cada sesión.
 */
export function useTranscriptVisibility(
  finals: Caption[],
  partial: Caption | null,
  hold: boolean = false,
  lingerMs: number = TRANSCRIPT_LINGER_MS,
) {
  const [dismissedUpTo, setDismissedUpTo] = useState(-1)
  const [fadingKey, setFadingKey] = useState<string | null>(null)

  const visible = applyDismissal(finals, partial, dismissedUpTo)
  const hasText = visible.finals.length > 0 || visible.partial !== null
  const inProgress = partial !== null
  const suppressed = isSuppressed(partial, visible.partial)
  const key = contentKey(visible.finals, visible.partial)
  const lingerRun = lingerShouldRun({ hasText, inProgress, pending: hold })

  const dismiss = useCallback(() => setDismissedUpTo(dismissMark(finals, partial)), [finals, partial])
  const reset = useCallback(() => setDismissedUpTo(-1), [])

  useEffect(() => {
    if (!lingerRun) return
    const fade = window.setTimeout(() => setFadingKey(key), lingerMs)
    const hide = window.setTimeout(dismiss, lingerMs + TRANSCRIPT_FADE_MS)
    return () => {
      window.clearTimeout(fade)
      window.clearTimeout(hide)
      setFadingKey(null) // cualquier novedad cancela el fundido en curso
    }
  }, [lingerRun, key, dismiss, lingerMs])

  return {
    finals: visible.finals,
    partial: visible.partial,
    hasText,
    inProgress,
    suppressed,
    fading: fadeActive({ lingerRun, fadingKey, contentKey: key }),
    dismiss,
    reset,
  }
}
