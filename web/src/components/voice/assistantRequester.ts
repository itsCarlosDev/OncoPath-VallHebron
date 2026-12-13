// Control de peticiones al asistente, SIN React: una sola petición vigente, cancelación real, descarte de respuestas obsoletas y
// deduplicación. `useAssistant` es solo un envoltorio; aquí está lo que hay que probar (`tests/web/assistantRequester.test.ts`).
import type { AssistantLang, AssistantResponse } from '../../lib/contracts.ts'
import type { AssistantEvent } from './assistantLogic.ts'

export type PostFn = (question: string, lang: AssistantLang | undefined, signal: AbortSignal, allowRemote: boolean) => Promise<AssistantResponse>

export type AssistantRequester = {
  /**
   * Lanza una consulta. `allowRemote` es la autorización EXPLÍCITA del usuario para enviar esa pregunta al proveedor remoto:
   * vale solo para esta llamada (no se guarda). Devuelve false (sin hacer nada) si la MISMA consulta ya está en vuelo.
   */
  send: (question: string, lang?: AssistantLang, allowRemote?: boolean) => boolean
  /** Cancela la consulta en vuelo (aborta el fetch y descarta cualquier respuesta posterior). No toca la pregunta. */
  cancel: () => void
  /**
   * Repite la última pregunta (tras un fallo o una cancelación) SIN autorización remota: reintentar nunca reenvía una pregunta
   * a un proveedor externo; si sigue sin resolverse en local, se vuelve a ofrecer la autorización. No hace nada si ya hay una en vuelo.
   */
  retry: () => boolean
  /** Cancela y olvida todo lo vigente (cerrar el panel, desmontar). */
  dispose: () => void
}

/**
 * Abortar una petición HTTP solo corta la espera del navegador: el servidor puede seguir calculando (y un proveedor remoto,
 * llegar a responder) hasta su propio límite de tiempo. Por eso la respuesta tardía se descarta aquí, además de abortar.
 */
export function createAssistantRequester(post: PostFn, dispatch: (event: AssistantEvent) => void): AssistantRequester {
  let counter = 0
  let activeId = 0 // 0 = ninguna vigente; cualquier respuesta con otro id es obsoleta
  let controller: AbortController | null = null
  let inflight: { question: string; lang?: AssistantLang; remote: boolean } | null = null
  let last: { question: string; lang?: AssistantLang } | null = null

  const settle = () => {
    activeId = 0
    controller = null
    inflight = null
  }

  const send: AssistantRequester['send'] = (question, lang, allowRemote = false) => {
    if (inflight && inflight.question === question && inflight.lang === lang && inflight.remote === allowRemote) return false
    controller?.abort() // otra pregunta en vuelo queda descartada
    const mine = new AbortController()
    controller = mine
    const id = ++counter
    activeId = id
    inflight = { question, lang, remote: allowRemote }
    last = { question, lang }
    dispatch({ type: 'send', question, requestId: id, remote: allowRemote })
    post(question, lang, mine.signal, allowRemote).then(
      (response) => {
        if (activeId !== id || mine.signal.aborted) return // obsoleta o cancelada: no pisa nada
        settle()
        dispatch({ type: 'resolve', requestId: id, response })
      },
      (error: unknown) => {
        if (activeId !== id || mine.signal.aborted) return
        settle()
        dispatch({ type: 'fail', requestId: id, message: error instanceof Error ? error.message : String(error) })
      },
    )
    return true
  }

  const cancel = () => {
    controller?.abort()
    settle()
    dispatch({ type: 'cancel' })
  }

  const retry = () => (last && !inflight ? send(last.question, last.lang) : false)

  const dispose = () => {
    controller?.abort()
    settle()
  }

  return { send, cancel, retry, dispose }
}
