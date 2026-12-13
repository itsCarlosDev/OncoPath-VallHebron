import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { confirmImport, DECISIONS, DECISION_LABEL, fetchRules, groupContext, groupTitle, restageImport, uploadCsv } from '@/lib/dataAdminApi'
import type { AdminStatus, ImportMode, ImportRecord, RulesOverview } from '@/lib/dataAdminApi'
import { Field, Notice, REASON_NAME, Section, nf, useAction } from './common'

export function SavedRules({ version }: { version: number }) {
  const [search, setSearch] = useState('')
  const [rules, run] = useAction(fetchRules)
  useEffect(() => {
    const timer = setTimeout(() => void run(search), 250)
    return () => clearTimeout(timer)
  }, [search, version, run])
  const data: RulesOverview | null = rules.status === 'ready' ? rules.data : null
  return (
    <Section title="Reglas guardadas" hint="Versiones de solo añadir: cada Excel confirmado crea una versión que hereda las anteriores.">
      {rules.status === 'error' && <Notice tone="error">{rules.message}</Notice>}
      {data && data.versions.length === 0 && <Notice>Todavía no hay reglas. Confirma un Excel para crear la versión 1.</Notice>}
      {data && data.versions.length > 0 && (
        <>
          <ol className="space-y-1 text-sm" aria-label="Versiones de reglas">
            {[...data.versions].reverse().map((v) => (
              <li key={v.version} className="rounded-lg border px-2 py-1">
                <strong>v{v.version}</strong> · {v.source_name} · {v.created_utc.slice(0, 10)} · {nf.format(v.rules_total)} reglas ({DECISIONS.map((d) => `${nf.format(v.rules_by_decision[d] ?? 0)} ${DECISION_LABEL[d].split(' ')[0].toLowerCase()}`).join(', ')}) · {v.changed_rules} cambios{v.note ? ` · «${v.note}»` : ''}
              </li>
            ))}
          </ol>
          <Field label="Buscar en la última versión" className="max-w-sm">
            {(id) => <Input id={id} type="search" value={search} onChange={(e) => setSearch(e.target.value)} />}
          </Field>
          <ul className="max-h-64 space-y-1 overflow-auto text-sm">
            {data.groups.map((g) => (
              <li key={g.key} className="rounded-lg border px-2 py-1">
                <span className="font-medium">{groupTitle(g)}</span> <span className="text-xs text-muted-foreground">{groupContext(g)}</span> — {DECISION_LABEL[g.decision]}
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  )
}

const IMPORT_MODES: Record<ImportMode, string> = {
  replace: 'Sustituir la fuente completa',
  append: 'Incorporar registros complementarios',
  correct: 'Revisar y aplicar correcciones',
}

function ImportRow({ record, onChange }: { record: ImportRecord; onChange: () => void }) {
  const [restage, runRestage] = useAction(restageImport)
  const [confirm, runConfirm] = useAction(confirmImport)
  const preview = record.preview
  return (
    <li className="space-y-1 rounded-lg border p-2 text-sm">
      <p>
        <strong>{record.name}</strong> · {record.status === 'confirmed' ? 'confirmada' : 'pendiente de confirmar'} · reglas {record.rule_version === null ? 'ninguna' : `v${record.rule_version}`}
        {record.active && ' · fuente activa'}
        {record.stale && ' · previsualización desactualizada'}
      </p>
      <p>{IMPORT_MODES[record.mode]}{preview && (preview.grouped ? ' · datos agrupados' : ' · datos crudos')}</p>
      <p className="text-xs text-muted-foreground">
        Conservadas {nf.format(record.counts.keep ?? 0)} · excluidas {nf.format(record.counts.exclude ?? 0)} · pendientes de revisión {nf.format(record.counts.review ?? 0)}
      </p>
      {record.status === 'staged' && (
        <>
          {preview && (
            <div className="space-y-2">
              <p>Filas activas {nf.format(preview.previous_rows)} · resultado previsto {nf.format(preview.result_rows)}</p>
              <p>Nuevas {nf.format(preview.new)} · solapadas {nf.format(preview.overlaps)} · conflictos {nf.format(preview.conflicts)} · sin clave de comparación {nf.format(preview.unidentified)}</p>
              {preview.internal_conflicts > 0 && <Notice>{nf.format(preview.internal_conflicts)} filas entrantes en conflicto dentro del CSV.</Notice>}
              {preview.conflict_rows.length > 0 && (
                <details>
                  <summary>Revisar conflictos del CSV ({preview.conflict_rows.length} de {preview.conflicts})</summary>
                  <ul className="max-h-48 list-disc overflow-auto pl-5">
                    {preview.conflict_rows.map((conflict) => (
                      <li key={conflict.row}>Registro {conflict.row} · {conflict.active_rows} coincidencias · {conflict.changed_columns.join(', ')}</li>
                    ))}
                  </ul>
                </details>
              )}
              {preview.errors.map((error) => <Notice key={error} tone="error">{error}</Notice>)}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {record.stale && (
              <Button size="sm" variant="outline" disabled={restage.status === 'busy'} onClick={() => void runRestage(record.import_id).then((r) => r && onChange())}>
                {restage.status === 'busy' ? 'Actualizando…' : 'Actualizar previsualización'}
              </Button>
            )}
            <Button size="sm" disabled={record.stale || !preview || !record.preview_token || preview.errors.length > 0 || confirm.status === 'busy'} onClick={() => {
              if (record.preview_token) void runConfirm(record.import_id, record.preview_token).then((r) => r && onChange())
            }}>
              {confirm.status === 'busy' ? 'Confirmando…' : IMPORT_MODES[record.mode]}
            </Button>
          </div>
        </>
      )}
      {restage.status === 'error' && <Notice tone="error">{restage.message}</Notice>}
      {confirm.status === 'error' && <Notice tone="error">{confirm.message}</Notice>}
    </li>
  )
}

export function CsvImports({ status, onChange }: { status: AdminStatus; onChange: () => void }) {
  const [stage, run] = useAction(uploadCsv)
  const [mode, setMode] = useState<ImportMode | ''>('')
  const onFile = async (file: File | undefined) => {
    if (!file || !mode) return
    const result = await run(file, mode)
    if (result) onChange()
  }
  const staged = stage.status === 'ready' ? stage.data : null
  return (
    <Section title="2 · Carga de prestaciones (CSV)" hint="Revisa el resultado previsto antes de activar una versión. La fuente anterior y los originales se conservan.">
      <Field label="Operación" className="max-w-md">
        {(id) => (
          <select id={id} className="w-full rounded-md border bg-background px-2 py-2 text-sm" value={mode} disabled={stage.status === 'busy'} onChange={(e) => setMode(e.target.value as ImportMode | '')}>
            <option value="">Selecciona una operación</option>
            {Object.entries(IMPORT_MODES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        )}
      </Field>
      <Field label="CSV de prestaciones (separador «;»)" className="max-w-md">
        {(id) => <Input id={id} key={mode} disabled={!mode || stage.status === 'busy'} type="file" accept=".csv,text/csv" onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          void onFile(file)
        }} />}
      </Field>
      {stage.status === 'busy' && <Notice>Clasificando el fichero…</Notice>}
      {stage.status === 'error' && <Notice tone="error">{stage.message}</Notice>}
      {staged?.duplicate && <Notice>Ya se recibió un fichero idéntico. Consulta su estado en el historial de importaciones.</Notice>}
      {staged && staged.review_groups.length > 0 && (
        <div>
          <h3 className="mb-1 text-sm font-medium">Pendientes de revisión ({nf.format(staged.review_groups.length)} combinaciones principales)</h3>
          <ul className="max-h-56 space-y-1 overflow-auto text-sm">
            {staged.review_groups.map((g) => (
              <li key={`${g.labels.DESCR_PRESTACIO}|${g.labels.DESCR_UT_GESTORA}|${g.labels.DESCR_SERVEI_SOLICITANT}`} className="rounded-lg border px-2 py-1">
                {groupTitle(g)} <span className="text-xs text-muted-foreground">{groupContext(g)} · {nf.format(g.rows)} filas · {REASON_NAME[g.reason] ?? g.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <h3 className="text-sm font-medium">Importaciones</h3>
      {status.imports.length === 0 ? (
        <p className="text-xs text-muted-foreground">Ninguna todavía.</p>
      ) : (
        <ul className="space-y-2">{[...status.imports].reverse().map((r) => <ImportRow key={r.import_id} record={r} onChange={onChange} />)}</ul>
      )}
    </Section>
  )
}
