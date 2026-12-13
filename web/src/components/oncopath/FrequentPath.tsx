import { Fragment, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { OncoPathExplore } from '@/lib/oncopathApi'
import { transferBlocker } from '@/lib/oncopathTree'
import { formatPct } from '@/lib/variantsApi'

const COMPACT_STEPS = 12

export function FrequentPath({ variant, denominator, transfer }: {
  variant: NonNullable<OncoPathExplore['most_frequent']>
  denominator: number
  transfer: (steps: string[]) => void
}) {
  const [all, setAll] = useState(false)
  const blocker = transferBlocker(variant.steps, variant.truncated)
  const shown = all ? variant.steps : variant.steps.slice(0, COMPACT_STEPS)
  return <section aria-label="Vía más frecuente" className="space-y-2 rounded-lg border border-primary/40 p-3">
    <h2 className="font-semibold">Vía más frecuente</h2>
    <p className="text-sm">{variant.patients} de {denominator} pacientes · {formatPct(variant.pct)} · {variant.steps.length} pasos</p>
    <ol className="flex flex-wrap items-center gap-2 text-sm">{shown.map((step, index) =>
      <Fragment key={index}>
        {index > 0 && <li aria-hidden="true">→</li>}
        <li className="rounded border p-1">{step}</li>
      </Fragment>
    )}</ol>
    {variant.steps.length > COMPACT_STEPS && <button type="button" aria-expanded={all} className="text-sm text-primary underline" onClick={() => setAll(!all)}>
      {all ? 'Mostrar menos' : `Mostrar los ${variant.steps.length} pasos`}
    </button>}
    <div>
      <Button size="sm" variant="outline" disabled={blocker !== null} onClick={() => transfer(variant.steps)}>
        Transferir vía más frecuente al editor TO-BE
      </Button>
    </div>
    {blocker && <p className="text-xs text-muted-foreground">{blocker}</p>}
  </section>
}
