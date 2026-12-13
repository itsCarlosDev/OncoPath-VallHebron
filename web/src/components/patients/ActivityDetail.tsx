import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatDateTime, formatGap, formatSecondsAsDays, shortCode } from '@/lib/patientJourney'
import type { Activity } from '@/lib/patientsApi'

function Field({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  const empty = children === null || children === undefined || children === ''
  return (
    <div className="grid grid-cols-[8.5rem_1fr] gap-2 border-b border-border/60 py-1.5 last:border-b-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={mono ? 'font-mono text-xs break-all' : 'text-sm break-words'}>{empty ? <span className="text-muted-foreground">—</span> : children}</dd>
    </div>
  )
}

const withCode = (text: string | null, code: string | null) => (text || code ? `${text ?? '—'}${code ? ` (${code})` : ''}` : null)

/**
 * Detalle de una actividad: todos los campos del registro original, sin reinterpretar. Escape cierra; las flechas del panel
 * recorren las actividades visibles en orden.
 */
export function ActivityDetail({
  activity,
  color,
  position,
  onClose,
  onPrev,
  onNext,
}: {
  activity: Activity
  color: string
  position: string
  onClose: () => void
  onPrev?: () => void
  onNext?: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <section aria-label="Detalle de la actividad" className="rounded-xl border bg-card/80 p-3 shadow-sm">
      <div className="mb-2 flex items-start gap-2">
        <span aria-hidden="true" className="mt-1.5 size-3 shrink-0 rounded-full" style={{ background: color }} />
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">{position}</p>
          <h2 className="text-base leading-snug font-semibold break-words">{activity.description ?? 'Sin descripción'}</h2>
        </div>
        <div className="flex shrink-0 gap-0.5">
          <Button variant="ghost" size="icon-sm" onClick={onPrev} disabled={!onPrev} aria-label="Actividad anterior">
            <ChevronUp aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={onNext} disabled={!onNext} aria-label="Actividad siguiente">
            <ChevronDown aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Cerrar detalle">
            <X aria-hidden="true" />
          </Button>
        </div>
      </div>
      <dl>
        <Field label="Tipo (TIPUS)">{activity.type}</Field>
        <Field label="Código prestación" mono>
          {activity.code}
        </Field>
        <Field label="Estado">{activity.status}</Field>
        <Field label="Realizada">{formatDateTime(activity.performed_at, activity.time_known !== false)}</Field>
        <Field label="Orden clínica">{activity.ordered_at ? formatDateTime(activity.ordered_at) : null}</Field>
        <Field label="Orden → realización">{activity.wait_seconds === null ? null : formatSecondsAsDays(activity.wait_seconds)}</Field>
        <Field label="Desde la anterior">{activity.index === 0 ? 'Primera actividad registrada' : activity.gap_seconds === null ? null : formatGap(activity.gap_seconds, activity.gap_exact !== false)}</Field>
        <Field label="Desde el inicio">{activity.since_start_seconds === null ? null : formatSecondsAsDays(activity.since_start_seconds)}</Field>
        <Field label="Servicio solicitante">{withCode(activity.service, activity.service_code)}</Field>
        <Field label="Unidad solicitante">{withCode(activity.unit_requester, activity.unit_requester_code)}</Field>
        <Field label="Unidad gestora">{withCode(activity.unit_manager, activity.unit_manager_code)}</Field>
        <Field label="Plan monográfico">{activity.plan}</Field>
        <Field label="Diagnóstico episodio">{activity.diagnosis_episode}</Field>
        <Field label="Diagnóstico orden">{activity.diagnosis_order}</Field>
        <Field label="Realizador">{activity.performer}</Field>
        <Field label="Agenda">{activity.agenda}</Field>
        <Field label="Episodio" mono>
          <span title={activity.episode ?? undefined}>{shortCode(activity.episode, 16)}</span>
        </Field>
        <Field label="Nº prestación" mono>
          <span title={activity.activity_id ?? undefined}>{shortCode(activity.activity_id, 16)}</span>
        </Field>
        <Field label="Fila del fichero">{activity.row}</Field>
      </dl>
    </section>
  )
}
