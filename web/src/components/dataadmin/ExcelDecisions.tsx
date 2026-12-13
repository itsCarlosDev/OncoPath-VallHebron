import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { confirmExcel, DECISIONS, DECISION_LABEL, fetchExcelPreview, groupContext, groupTitle, pct, setDecision, total, uploadExcel } from '@/lib/dataAdminApi'
import type { Decision, ExcelPreview } from '@/lib/dataAdminApi'
import { COLOR_NAME, Field, Notice, REASON_NAME, Section, nf, useAction } from './common'

/** Paso 1: el Excel revisado por los médicos se previsualiza, se corrige y se confirma como nueva versión de reglas. */
export function ExcelDecisions({ onConfirmed }: { onConfirmed: () => void }) {
  const [upload, runUpload] = useAction(uploadExcel)
  const [preview, setPreview] = useState<ExcelPreview | null>(null)
  const [search, setSearch] = useState('')
  const [note, setNote] = useState('')
  const [edit, runEdit] = useAction(setDecision)
  const [confirm, runConfirm] = useAction(confirmExcel)
  const [reload, runReload] = useAction(fetchExcelPreview)

  const sha = preview?.sha256
  useEffect(() => {
    if (!sha) return
    const timer = setTimeout(() => void runReload(sha, search).then((p) => p && setPreview(p)), 250)
    return () => clearTimeout(timer)
  }, [sha, search, runReload])

  const onFile = async (file: File | undefined) => {
    if (!file) return
    const result = await runUpload(file)
    if (result) setPreview(result)
  }
  const change = async (key: string, decision: Decision) => {
    if (!sha) return
    const ok = await runEdit(sha, key, decision)
    if (ok) setPreview((p) => (p ? { ...p, edited: Number(ok.edited), groups: p.groups.map((g) => (g.key === key ? { ...g, decision, reason: 'manual_review' } : g)) } : p))
  }
  const rows = preview ? total(preview.rows_by_color) : 0

  return (
    <Section title="1 · Decisiones médicas (Excel)" hint="Verde = conservar · Rojo = excluir de la vista analítica · Amarillo/otro = pendiente. El original nunca se modifica.">
      <Field label="Excel revisado (.xlsx, relleno de color manual)" className="max-w-md">
        {(id) => <Input id={id} type="file" accept=".xlsx,.xlsm" onChange={(e) => void onFile(e.target.files?.[0])} />}
      </Field>
      {upload.status === 'busy' && <Notice>Leyendo colores del Excel…</Notice>}
      {upload.status === 'error' && <Notice tone="error">{upload.message}</Notice>}

      {preview && (
        <div className="space-y-3">
          <p className="text-sm">
            <strong>{preview.name}</strong> · {nf.format(rows)} filas clasificadas
          </p>
          <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="Filas por color">
            {Object.entries(preview.rows_by_color).map(([state, n]) => (
              <li key={state} className="rounded-full border bg-card px-2.5 py-1">
                {COLOR_NAME[state] ?? state}: {nf.format(n)} ({pct(n, rows)})
              </li>
            ))}
          </ul>
          <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="Reglas por decisión">
            {DECISIONS.map((d) => (
              <li key={d} className="rounded-full border bg-muted px-2.5 py-1">
                {DECISION_LABEL[d]}: {nf.format(preview.rules_by_decision[d] ?? 0)} combinaciones
              </li>
            ))}
            <li className="rounded-full border px-2.5 py-1">Editadas a mano: {preview.edited}</li>
          </ul>

          <Field label="Buscar combinación" className="max-w-sm">
            {(id) => <Input id={id} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Prestación, unidad o servicio…" />}
          </Field>
          <div className="max-h-96 overflow-auto rounded-lg border">
            <table className="w-full text-sm">
              <caption className="sr-only">Combinaciones prestación · unidad gestora · servicio solicitante</caption>
              <thead className="sticky top-0 bg-muted text-left text-xs">
                <tr>
                  <th scope="col" className="p-2">Prestación</th>
                  <th scope="col" className="p-2">Unidad · servicio</th>
                  <th scope="col" className="p-2">Origen</th>
                  <th scope="col" className="p-2">Decisión</th>
                </tr>
              </thead>
              <tbody>
                {preview.groups.map((g) => (
                  <tr key={g.key} className="border-t align-top">
                    <td className="p-2 font-medium break-words">{groupTitle(g)}</td>
                    <td className="p-2 text-xs text-muted-foreground break-words">{groupContext(g) || '—'}</td>
                    <td className="p-2 text-xs">{REASON_NAME[g.reason] ?? g.reason}</td>
                    <td className="p-2">
                      <select aria-label={`Decisión para ${groupTitle(g)}`} value={g.decision} onChange={(e) => void change(g.key, e.target.value as Decision)} className="h-8 rounded-md border border-input bg-background px-1 text-sm">
                        {DECISIONS.map((d) => (
                          <option key={d} value={d}>{DECISION_LABEL[d]}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
                {preview.groups.length === 0 && (
                  <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">Ninguna combinación coincide.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">Se muestran {nf.format(preview.groups.length)} de {nf.format(preview.groups_total)} combinaciones.</p>
          {edit.status === 'error' && <Notice tone="error">{edit.message}</Notice>}

          <div className="flex flex-wrap items-end gap-2">
            <Field label="Nota de la versión (opcional)" className="min-w-60 flex-1">
              {(id) => <Input id={id} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />}
            </Field>
            <Button disabled={confirm.status === 'busy'} onClick={() => sha && void runConfirm(sha, note).then((r) => r && onConfirmed())}>
              Confirmar como nueva versión de reglas
            </Button>
          </div>
          {confirm.status === 'ready' && (
            <Notice tone="ok">
              {confirm.data.created ? `Versión ${String(confirm.data.version)} guardada.` : `Sin cambios: se mantiene la versión ${String(confirm.data.version)}.`}
            </Notice>
          )}
          {confirm.status === 'error' && <Notice tone="error">{confirm.message}</Notice>}
          {reload.status === 'error' && <Notice tone="error">{reload.message}</Notice>}
        </div>
      )}
    </Section>
  )
}
