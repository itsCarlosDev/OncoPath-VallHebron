import { useCallback, useId, useState } from 'react'
import type { ReactNode } from 'react'

export type Busy<T> = { status: 'idle' } | { status: 'busy' } | { status: 'error'; message: string } | { status: 'ready'; data: T }

/** Ejecuta una acción asíncrona de la administración y expone su estado (cargando / error / resultado). */
export function useAction<T, A extends unknown[]>(fn: (...args: A) => Promise<T>) {
  const [state, setState] = useState<Busy<T>>({ status: 'idle' })
  const run = useCallback(
    async (...args: A) => {
      setState({ status: 'busy' })
      try {
        const data = await fn(...args)
        setState({ status: 'ready', data })
        return data
      } catch (error) {
        setState({ status: 'error', message: error instanceof Error ? error.message : 'Error inesperado' })
        return null
      }
    },
    [fn],
  )
  return [state, run, setState] as const
}

export const nf = new Intl.NumberFormat('es-ES')

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'error' | 'ok'; children: ReactNode }) {
  const style = { info: 'border-border bg-muted/40', ok: 'border-primary/40 bg-primary/10', error: 'border-destructive/40 bg-destructive/10 text-destructive' }[tone]
  return (
    <p role={tone === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-3 py-2 text-sm ${style}`}>
      {children}
    </p>
  )
}

export const COLOR_NAME: Record<string, string> = { VERDE: 'Verde', ROJO: 'Rojo', AMARILLO: 'Amarillo', SIN_COLOR: 'Sin color', COLOR_DESCONOCIDO: 'Color desconocido' }
export const REASON_NAME: Record<string, string> = {
  unanimous_green: 'Todo verde',
  unanimous_red: 'Todo rojo',
  conflict_green_red: 'Contradictorio (verde y rojo)',
  conflict_rule_history: 'Contradice una versión anterior',
  chemotherapy_red: 'Quimioterapia marcada en rojo: requiere revisión específica',
  unconfirmed: 'Sin confirmar (amarillo, sin color o desconocido)',
  manual_review: 'Decidido manualmente',
  unknown_combination: 'Combinación nueva sin regla',
  missing_key: 'Sin prestación identificable',
}

/** Etiqueta asociada a su control por id (los controles son componentes propios: la regla a11y exige `htmlFor`). */
export function Field({ label, className, children }: { label: string; className?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className={`grid gap-1 text-xs text-muted-foreground ${className ?? ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  )
}
