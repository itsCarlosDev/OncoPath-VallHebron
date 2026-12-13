import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { compareObserved, PathwaysApiError } from '@/lib/pathwaysApi'

type Result = Awaited<ReturnType<typeof compareObserved>>

export function ReferenceComparison({ source, steps }: { source: string; steps: string[] }) {
  const [state, setState] = useState<
    { kind: 'idle' | 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; data: Result }
  >({ kind: 'idle' })

  async function compare() {
    setState({ kind: 'loading' })
    try {
      setState({ kind: 'ready', data: await compareObserved(source, steps) })
    } catch (error) {
      const message = error instanceof PathwaysApiError && error.status === 404
        ? 'La vía de referencia clínica no está configurada para esta fuente.'
        : 'No se pudo consultar la vía de referencia.'
      setState({ kind: 'error', message })
    }
  }

  return (
    <div className="space-y-2">
      <Button size="sm" variant="outline" disabled={state.kind === 'loading'} onClick={() => void compare()}>
        {state.kind === 'loading' ? 'Consultando referencia…' : 'Comparar con la referencia'}
      </Button>
      {state.kind === 'error' && <p role="status" className="text-sm">{state.message}</p>}
      {state.kind === 'ready' && <div className="space-y-1 text-sm">
        <p>{state.data.method}</p>
        <p>Coincidencias: {state.data.matched.join(', ') || '—'}</p>
        <p>Solo en la variante observada: {state.data.observed_only.join(', ') || '—'}</p>
        <p>Solo en la referencia: {state.data.reference_only.join(', ') || '—'}</p>
        <details>
          <summary>Transiciones de la secuencia observada</summary>
          <ol>{state.data.observed_transitions.map((edge, index) => (
            <li key={index}>{edge.from} → {edge.to} · {edge.in_reference ? 'En la referencia' : 'Sin arista equivalente por etiqueta'}</li>
          ))}</ol>
        </details>
        <details>
          <summary>Conexiones planificadas</summary>
          <ul>{state.data.reference.transitions.map((edge) => {
            const label = (id: string) => state.data.reference.activities.find((item) => item.id === id)?.label ?? id
            const interval = edge.planned_interval
            return <li key={`${edge.source}-${edge.target}`}>
              {label(edge.source)} → {label(edge.target)}{edge.condition && ` · ${edge.condition}`}
              {interval && ` · ${interval.value} ${interval.unit}`}
            </li>
          })}</ul>
        </details>
      </div>}
    </div>
  )
}
