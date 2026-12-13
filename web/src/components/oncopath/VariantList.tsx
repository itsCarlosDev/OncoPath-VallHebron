import { Fragment, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { OncoPathExplore } from '@/lib/oncopathApi'
import { containsMark, matchesStep, paginate, transferBlocker } from '@/lib/oncopathTree'
import type { StepMark } from '@/lib/oncopathTree'
import { formatPct } from '@/lib/variantsApi'
import { cn } from '@/lib/utils'
import { gapText } from './format'
import { Pager } from './Pager'
import { ReferenceComparison } from './ReferenceComparison'

const n = new Intl.NumberFormat('es-ES')
const PAGE = 5

type Variant = OncoPathExplore['variants'][number]
type Props = {
  variants: Variant[]
  source: string
  /** Prestación señalada por un hallazgo o un cuello de botella. */
  mark: StepMark | null
  picked: string | null
  onPick: (variant: Variant) => void
  transfer: (steps: string[]) => void
}

/**
 * Vías observadas: paginadas y plegadas, con un resumen de una línea. Todas quedan montadas (las de otras páginas ocultas)
 * para que la impresión las incluya y una comparación ya consultada no se pierda al paginar.
 */
export function VariantList({ variants, source, mark, picked, onPick, transfer }: Props) {
  const matches = mark ? variants.filter((v) => containsMark(v.steps, mark)).length : 0
  // El componente se remonta (`key`) al cambiar la marca o la consulta: se abre en la página de la primera coincidencia.
  const [page, setPage] = useState(() => {
    const first = mark ? variants.findIndex((v) => containsMark(v.steps, mark)) : -1
    return first < 0 ? 0 : Math.floor(first / PAGE)
  })
  const view = paginate(variants, page, PAGE)
  return <section className="space-y-2" aria-label="Vías observadas">
    <h2 className="font-semibold">Vías observadas ({n.format(variants.length)})</h2>
    {mark && <p role="status" className="text-sm">
      {matches > 0 ? `${n.format(matches)} de las ${n.format(variants.length)} vías mostradas contienen la prestación señalada.` : 'Ninguna de las vías mostradas contiene la prestación señalada.'}
    </p>}
    <ol className="space-y-2">
      {variants.map((v, i) => {
        const visible = i >= view.start && i < view.start + view.items.length
        const marked = mark ? containsMark(v.steps, mark) : false
        const key = v.steps.join('\u0000')
        const blocker = transferBlocker(v.steps, v.truncated)
        return <li key={`${v.rank}-${key}`} className={cn('rounded-xl border', !visible && 'hidden print:list-item', picked === key && 'border-primary ring-1 ring-primary')}>
          <details open={marked || undefined}>
            <summary className="cursor-pointer p-3 text-sm">
              <strong>Secuencia {v.rank}</strong> · {n.format(v.patients)} {v.patients === 1 ? 'paciente' : 'pacientes'} · {formatPct(v.pct)} · {n.format(v.steps.length)} {v.steps.length === 1 ? 'paso' : 'pasos'}
              {marked && <span className="ml-1 rounded border border-primary px-1 text-xs">contiene la señalada</span>}
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">{v.steps[0]}{v.steps.length > 1 && ` → … → ${v.steps[v.steps.length - 1]}`}</span>
            </summary>
            <div className="space-y-2 border-t p-3">
              <ol className="flex flex-wrap items-center gap-y-2">
                {v.steps.map((step, j) => <Fragment key={`${j}-${step}`}>
                  <li className={cn('rounded border px-2 py-1 text-sm', mark && matchesStep(v.steps, j, mark) && 'border-primary bg-primary/10 font-semibold')}>{step}</li>
                  {j < v.steps.length - 1 && <li className="mx-2 text-xs text-muted-foreground" aria-label="Mediana e intervalo intercuartílico">→ {gapText(v.gaps_days[j])}</li>}
                </Fragment>)}
              </ol>
              <div className="flex flex-wrap gap-2 print:hidden">
                <Button size="sm" variant="outline" aria-pressed={picked === key} disabled={blocker !== null} onClick={() => onPick(v)}>
                  {picked === key ? 'Vía elegida para transferir' : 'Elegir esta vía'}
                </Button>
                <Button size="sm" variant="outline" disabled={blocker !== null} onClick={() => transfer(v.steps)}>Transferir esta vía al editor TO-BE</Button>
              </div>
              {blocker && <p className="text-xs text-muted-foreground">{blocker}</p>}
              <ReferenceComparison source={source} steps={v.steps} />
            </div>
          </details>
        </li>
      })}
    </ol>
    <Pager page={view.page} pages={view.pages} onPage={setPage} label="Páginas de vías observadas" />
  </section>
}
