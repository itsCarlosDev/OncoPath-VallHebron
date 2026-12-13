import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { PageHeaderActions } from '@/app/headerSlot'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { apiUrl, unreachableMessage } from '@/lib/apiBase'
import { fetchStatus } from '@/lib/pathwaysApi'
import PathwayEditorPage from './PathwayEditorPage'

/**
 * Explorador visual de vías y diseñador de protocolos (HTML autónomo del equipo).
 * El HTML lleva datos de pacientes reales, así que NO está en el repositorio: el backend lo sirve desde
 * la ruta privada de `HACK_PATHWAY_EXPLORER_HTML` con una política que bloquea cualquier conexión de red.
 * Aquí se incrusta en un iframe aislado (`sandbox` sin `allow-same-origin`): no ve la aplicación ni su almacenamiento.
 * Sin ese HTML configurado, la ruta muestra el editor de vías del equipo sobre los datos sintéticos.
 */

const PATH = '/api/pathway-explorer'

type Load = { status: 'loading' } | { status: 'editor' } | { status: 'ready' } | { status: 'missing'; reason: 'not-configured' | 'invalid' } | { status: 'error'; message: string }

export default function PathwayExplorerPage() {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const src = apiUrl(PATH)

  useEffect(() => {
    const controller = new AbortController()
    // HEAD: comprueba que existe sin descargar los datos dos veces (el iframe hace la descarga real).
    const probe = () => fetch(src, { method: 'HEAD', signal: controller.signal, cache: 'no-store' })
      .then((response) => {
        if (response.ok) setLoad({ status: 'ready' })
        else if (response.status === 404) setLoad({ status: 'missing', reason: 'not-configured' })
        else if (response.status === 400) setLoad({ status: 'missing', reason: 'invalid' })
        else setLoad({ status: 'error', message: `El backend respondió ${response.status}.` })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setLoad({ status: 'error', message: unreachableMessage(error, 'No se pudo conectar con la API.') })
      })
    fetchStatus()
      .then((s) => s.explorer_configured === false, () => false)
      .then((unset) => {
        if (controller.signal.aborted) return
        if (unset) setLoad({ status: 'editor' })
        else void probe()
      })
    return () => controller.abort()
  }, [src, attempt])

  const reload = useCallback(() => {
    setLoad({ status: 'loading' })
    setAttempt((n) => n + 1)
  }, [])

  if (load.status === 'editor') {
    return (
      <div className="h-full overflow-y-auto px-4 pt-5 pb-[var(--dock-reserve)] md:px-6">
        <PathwayEditorPage />
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <h1 className="sr-only">Editor de vías</h1>
      <PageHeaderActions>
        <Button variant="outline" size="sm" onClick={reload} aria-label="Recargar el explorador">
          <RefreshCw aria-hidden="true" />
          <span className="hidden sm:inline">Recargar</span>
        </Button>
        {load.status === 'ready' && (
          <Button asChild size="sm">
            <a href={src} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" />
              <span className="hidden sm:inline">Abrir en pestaña nueva</span>
            </a>
          </Button>
        )}
      </PageHeaderActions>

      {load.status === 'loading' && <Skeleton className="m-4 flex-1 rounded-xl" />}

      {load.status === 'missing' && (
        <div className="m-4 md:m-6">
          <EmptyState
            title={load.reason === 'not-configured' ? 'Explorador de vías no configurado' : 'El fichero configurado no es válido'}
            message={
              load.reason === 'not-configured'
                ? 'El explorador contiene datos de pacientes y no se guarda en el repositorio. Copia el HTML a una carpeta privada (fuera de Git o en data/raw), define HACK_PATHWAY_EXPLORER_HTML en .env con su ruta y reinicia el backend.'
                : 'HACK_PATHWAY_EXPLORER_HTML debe apuntar a un fichero .html no vacío de 5 MB como máximo.'
            }
            action={
              <Button variant="outline" size="sm" onClick={reload}>
                Comprobar de nuevo
              </Button>
            }
          />
        </div>
      )}

      {load.status === 'error' && (
        <div className="m-4 md:m-6">
          <ErrorState message={load.message} onRetry={reload} />
        </div>
      )}

      {load.status === 'ready' && (
        <iframe
          key={attempt}
          src={src}
          title="Explorador visual de vías clínicas y diseñador de protocolos"
          // Scripts propios, impresión (PDF) y descarga del JSON; sin acceso al origen de la aplicación.
          sandbox="allow-scripts allow-modals allow-downloads"
          allow="clipboard-write"
          referrerPolicy="no-referrer"
          className="min-h-0 w-full flex-1 border-0 bg-background"
        />
      )}
    </div>
  )
}
