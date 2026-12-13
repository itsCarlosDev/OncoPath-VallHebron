import type { DatasetProfile } from '@/lib/contracts'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import type { Loadable } from './useDatasetExplorer'

const nf = new Intl.NumberFormat('es-ES')

function Scope({ profile }: { profile: DatasetProfile }) {
  return profile.scope === 'exact' ? (
    <p className="text-xs text-muted-foreground">Calculado sobre las {nf.format(profile.rows_examined)} filas del dataset. «Distintos» es una estimación (HyperLogLog), no un recuento exacto.</p>
  ) : (
    <p className="text-xs text-warning">
      Muestra: solo las primeras {nf.format(profile.rows_examined)} filas (archivo grande). Los nulos, mínimos y máximos no describen todo el dataset.
    </p>
  )
}

/** Perfil por columna: tipo, nulos, valores distintos (estimados) y rango. Etiqueta siempre si es exacto o una muestra. */
export function DatasetProfilePanel({ profile, onRetry }: { profile: Loadable<DatasetProfile>; onRetry: () => void }) {
  if (profile.status === 'loading') {
    return (
      <div role="status" aria-busy="true" className="space-y-2 rounded-xl border p-3">
        <span className="sr-only">Calculando perfil…</span>
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-4 w-full" />
        ))}
      </div>
    )
  }
  if (profile.status === 'error') return <ErrorState title="No se pudo calcular el perfil" message={profile.message} onRetry={onRetry} />
  const { data } = profile
  return (
    <div className="space-y-2">
      <Scope profile={data} />
      {data.warnings.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-warning">
          {data.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">Perfil de columnas</caption>
          <thead className="bg-muted/40 text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-1.5 font-medium">Columna</th>
              <th scope="col" className="px-3 py-1.5 font-medium">Tipo</th>
              <th scope="col" className="px-3 py-1.5 text-right font-medium">Nulos</th>
              <th scope="col" className="px-3 py-1.5 text-right font-medium">Distintos (aprox.)</th>
              <th scope="col" className="px-3 py-1.5 font-medium">Mín. – Máx.</th>
            </tr>
          </thead>
          <tbody>
            {data.columns.map((c) => (
              <tr key={c.name} className="border-t">
                <th scope="row" className="max-w-48 truncate px-3 py-1.5 font-medium" title={c.name}>{c.name}</th>
                <td className="px-3 py-1.5 text-muted-foreground">{c.type}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {nf.format(c.nulls)}
                  {c.null_pct !== null && <span className="ml-1 text-muted-foreground">({c.null_pct}%)</span>}
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums">{nf.format(c.distinct_approx)}</td>
                <td className="max-w-56 truncate px-3 py-1.5 text-muted-foreground">{c.min !== null && c.max !== null ? `${c.min} – ${c.max}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
