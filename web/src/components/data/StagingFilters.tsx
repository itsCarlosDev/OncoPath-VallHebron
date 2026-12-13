import { STAGING_LABELS } from '@/lib/cohortApi'
import type { Modality, StagingFilters as Filters } from '@/lib/cohortApi'

export function StagingFilters({ value, onChange }: { value: Filters; onChange: (value: Filters) => void }) {
  const modalities = Object.keys(STAGING_LABELS) as Modality[]
  return (
    <fieldset className="grid gap-2 rounded-xl border p-3 text-sm">
      <legend className="px-1 font-medium">Filtros de estadiaje</legend>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={value.untilJune} onChange={(event) => onChange({ ...value, untilJune: event.target.checked })} />
        Fin de estadiaje hasta el 30 de junio de 2025
      </label>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {modalities.map((key) => {
          const checked = value.modalities.includes(key)
          return (
            <label key={key} className="flex items-center gap-2">
              <input type="checkbox" checked={checked} onChange={() => onChange({
                ...value,
                modalities: checked ? value.modalities.filter((item) => item !== key) : [...value.modalities, key].sort(),
              })} />
              {STAGING_LABELS[key]}
            </label>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">Cada paciente debe tener todas las modalidades seleccionadas.</p>
    </fieldset>
  )
}
