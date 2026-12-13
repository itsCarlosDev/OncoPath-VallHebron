import { useEffect, useMemo, useReducer } from 'react'
import { routes } from '@/app/routes'
import { postAssistantQuery } from '@/lib/api'
import { ASSISTANT_IDLE, assistantReducer, clinicalViewContext, isPatientCode, type AssistantEvent } from './assistantLogic'
import { createAssistantRequester } from './assistantRequester'

function createClinicalRequester(dispatch: (event: AssistantEvent) => void) {
  let previous: { view: string; nhc: string } | null = null
  let navigationCount = 0
  const requester = createAssistantRequester(async (q, lang, signal, allowRemote) => {
    const context = clinicalViewContext(window.location, routes)
    const view = window.location.pathname + ':' + (context.selected_nhc ?? '')
    if (previous?.view !== view) previous = null
    if (previous) context.previous_nhc = previous.nhc
    const requestNavigation = navigationCount
    const response = await postAssistantQuery(q, lang, signal, undefined, allowRemote, context)
    const tool = response.tool
    if (!signal.aborted && requestNavigation === navigationCount && !allowRemote &&
        response.status === 'ok' && tool?.name.startsWith('clinical_') &&
        tool.name !== 'clinical_help') {
      const nhc = tool.params.nhc
      previous = isPatientCode(nhc) ? { view, nhc } : null
    }
    return response
  }, dispatch)
  return {
    requester,
    clearFollowup: () => {
      previous = null
      navigationCount++
    },
  }
}

/**
 * Petición al asistente con estados reales: `send` (no duplica la misma pregunta en vuelo), `cancel`, `retry` (misma pregunta,
 * sin duplicar) y `reset`. La lógica está en `assistantRequester.ts`. El borrador de la pregunta NO se toca aquí.
 */
export function useAssistant() {
  const [state, dispatch] = useReducer(assistantReducer, ASSISTANT_IDLE)
  const { requester, clearFollowup } = useMemo(() => createClinicalRequester(dispatch), [])
  useEffect(() => {
    window.addEventListener('app:navigate', clearFollowup)
    window.addEventListener('popstate', clearFollowup)
    return () => {
      window.removeEventListener('app:navigate', clearFollowup)
      window.removeEventListener('popstate', clearFollowup)
    }
  }, [clearFollowup])
  useEffect(() => () => requester.dispose(), [requester])

  return useMemo(
    () => ({
      state,
      send: requester.send,
      cancel: requester.cancel,
      retry: requester.retry,
      reset: () => {
        requester.dispose()
        dispatch({ type: 'reset' })
      },
    }),
    [state, requester],
  )
}
