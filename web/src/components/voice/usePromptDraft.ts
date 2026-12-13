import { useMemo, useState, useSyncExternalStore } from 'react'
import { createDraftStore, draftText, isDraftEmpty, wordCount } from './promptDraft'

/**
 * Borrador de la pregunta dictada: texto completo, acumulado y editable, SEPARADO de los subtítulos. Vive solo en memoria
 * de la aplicación (no se guarda en `localStorage`, `sessionStorage`, logs ni archivos).
 *
 * `store` es lo que alimenta a Whisper (eventos) y a las acciones del usuario (editar, descartar). `store.getPromptText()`
 * devuelve el texto validado por el usuario: es la entrada prevista de una futura consulta a la IA (hoy no se envía a
 * ningún sitio).
 */
export function usePromptDraft() {
  const [store] = useState(createDraftStore)
  const state = useSyncExternalStore(store.subscribe, store.getState)
  return useMemo(() => {
    const text = draftText(state)
    return { store, state, text, words: wordCount(text), isEmpty: isDraftEmpty(state), provisional: state.partial?.text ?? '' }
  }, [store, state])
}
