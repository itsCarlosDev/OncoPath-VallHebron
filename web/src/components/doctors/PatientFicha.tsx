import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity as ActivityIcon, Building2, Check, ClipboardList, Clock, Copy, FlaskConical, Map as MapIcon, Microscope, Scan, Stethoscope, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Link } from '@/app/router'
import { cn } from '@/lib/utils'
import type { Activity, PatientJourney } from '@/lib/patientsApi'
import type { AssignedJourney, DoctorPatient } from '@/lib/doctorsApi'
import { formatDays, formatGap, formatRange, formatStamp, shortId, typeTone } from './ficha'
import type { TypeTone } from './ficha'

/**
 * Ficha del paciente asignado. Presenta lo que publica `patient_journey`: resumen, recorrido cronológico por episodio y
 * prestaciones sin fecha. No calcula métricas: los intervalos y los recuentos llegan ya resueltos del backend.
 */

/** Color e icono por familia de prestación. El texto del tipo acompaña siempre al color: nunca es la única señal. */
const TONES: Record<TypeTone, { icon: typeof ActivityIcon; chip: string; rail: string }> = {
  admin: { icon: ClipboardList, chip: 'border-chart-1/30 bg-chart-1/10 text-chart-1', rail: 'bg-chart-1' },
  lab: { icon: FlaskConical, chip: 'border-chart-5/30 bg-chart-5/10 text-chart-5', rail: 'bg-chart-5' },
  imaging: { icon: Scan, chip: 'border-chart-2/30 bg-chart-2/10 text-chart-2', rail: 'bg-chart-2' },
  test: { icon: Microscope, chip: 'border-chart-3/30 bg-chart-3/10 text-chart-3', rail: 'bg-chart-3' },
  nursing: { icon: Stethoscope, chip: 'border-chart-4/30 bg-chart-4/10 text-chart-4', rail: 'bg-chart-4' },
  other: { icon: ActivityIcon, chip: 'border-border bg-muted text-muted-foreground', rail: 'bg-muted-foreground/40' },
}

function CopyId({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => undefined)}
      aria-label={copied ? `${label} copiado` : `Copiar ${label} completo`}
      title={copied ? 'Copiado' : value}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      {copied ? <Check aria-hidden="true" className="size-3.5 text-chart-5" /> : <Copy aria-hidden="true" className="size-3.5" />}
    </button>
  )
}

/** Dato del resumen. `value` ausente se muestra como «No disponible»: nunca como 0 ni como una estimación. */
function Stat({ label, value, hint }: { label: string; value: string | number | null | undefined; hint?: string | null }) {
  return (
    <div className="min-w-0 rounded-lg border bg-background/60 px-3 py-2">
      <dt className="text-[11px] tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className="truncate text-sm font-semibold tabular-nums" title={typeof value === 'string' ? value : undefined}>
        {value ?? <span className="font-normal text-muted-foreground">No disponible</span>}
      </dd>
      {hint && <dd className="truncate text-[11px] text-muted-foreground">{hint}</dd>}
    </div>
  )
}

function Meta({ items }: { items: (string | null | undefined)[] }) {
  const present = items.filter((item): item is string => Boolean(item))
  if (!present.length) return null
  return (
    <p className="mt-1 truncate text-xs text-muted-foreground" title={present.join(' · ')}>
      {present.join(' · ')}
    </p>
  )
}

function ActivityRow({ activity, first }: { activity: Activity; first: boolean }) {
  const tone = TONES[typeTone(activity.type)]
  const Icon = tone.icon
  const stamp = formatStamp(activity.performed_at, activity.time_known)
  const gap = formatGap(activity.gap_seconds)
  const approximate = activity.gap_exact === false
  return (
    <li className="relative flex gap-3 py-3">
      <span aria-hidden="true" className={cn('absolute top-5 left-[-1.4rem] size-2.5 rounded-full ring-2 ring-card', tone.rail)} />
      {/* Columna de fecha: el eje del recorrido. */}
      <div className="w-20 shrink-0 pt-0.5 text-xs tabular-nums">
        {stamp ? (
          <time dateTime={stamp.iso}>
            <span className="block font-medium">{stamp.date}</span>
            {stamp.time && <span className="block text-muted-foreground">{stamp.time}</span>}
          </time>
        ) : (
          <span className="text-muted-foreground">Sin fecha</span>
        )}
      </div>
      <span aria-hidden="true" className={cn('mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg border', tone.chip)}>
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <p className="text-sm font-medium">{activity.description ?? 'Prestación sin descripción'}</p>
          {activity.code && <span className="font-mono text-[11px] text-muted-foreground">{activity.code}</span>}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {activity.type && <span className={cn('rounded border px-1.5 py-0.5 text-[11px] font-medium', tone.chip)}>{activity.type}</span>}
          {activity.status && <span className="rounded border border-border bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{activity.status}</span>}
          {first ? (
            <span className="text-[11px] text-muted-foreground">Inicio del recorrido</span>
          ) : (
            gap && (
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums" title={approximate ? 'Intervalo fiable solo a nivel de día' : undefined}>
                <Clock aria-hidden="true" className="size-3" />
                {approximate ? `≈ ${gap}` : gap} desde la anterior
              </span>
            )
          )}
        </div>
        <Meta items={[activity.service, activity.performer, activity.agenda]} />
      </div>
    </li>
  )
}

type EpisodeSummary = NonNullable<PatientJourney['summary']>['episodes'][number]

function EpisodeBlock({ index, total, episode, activities }: { index: number; total: number; episode: EpisodeSummary | undefined; activities: Activity[] }) {
  const range = formatRange(episode?.first_at, episode?.last_at)
  const id = episode?.episode ?? activities[0]?.episode ?? null
  return (
    <section>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-muted px-3 py-2">
        <h4 className="text-xs font-semibold">
          Episodio {index} de {total}
        </h4>
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {activities.length} {activities.length === 1 ? 'prestación' : 'prestaciones'}
          {range && ` · ${range}`}
        </span>
        {id && (
          <span className="ml-auto flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
            {shortId(id, 8)}
            <CopyId value={id} label="identificador de episodio" />
          </span>
        )}
      </div>
      <ol className="mt-1 ml-5 divide-y divide-border border-l border-border pl-4">
        {activities.map((activity, i) => (
          <ActivityRow key={`${activity.row}-${activity.index ?? i}`} activity={activity} first={index === 1 && i === 0} />
        ))}
      </ol>
    </section>
  )
}

export function PatientFicha({
  patient,
  journey,
  error,
  onClose,
}: {
  patient: DoctorPatient
  journey: AssignedJourney | undefined
  error: string
  onClose: () => void
}) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => headingRef.current?.focus(), [patient.nhc])

  const summary = journey?.summary
  const dated = useMemo(() => journey?.activities ?? [], [journey])
  const undated = journey?.undated ?? []

  // Agrupación por episodio respetando el orden cronológico que ya trae el backend.
  const groups = useMemo(() => {
    const order: (string | null)[] = []
    const byEpisode = new Map<string | null, Activity[]>()
    for (const activity of dated) {
      const key = activity.episode ?? null
      if (!byEpisode.has(key)) {
        byEpisode.set(key, [])
        order.push(key)
      }
      byEpisode.get(key)?.push(activity)
    }
    return order.map((key) => ({ key, activities: byEpisode.get(key) ?? [], summary: summary?.episodes.find((e) => e.episode === key) }))
  }, [dated, summary])

  const codes = summary?.diagnosis_codes ?? []

  return (
    <section aria-label="Ficha del paciente" className="overflow-hidden rounded-xl border bg-card">
      <header className="flex flex-wrap items-start gap-3 border-b border-border px-4 py-3 md:px-5">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] tracking-wide text-muted-foreground uppercase">Ficha del paciente</p>
          <h3 ref={headingRef} tabIndex={-1} className="flex items-center gap-1.5 font-mono text-base font-semibold outline-none" title={patient.nhc}>
            {shortId(patient.nhc)}
            <CopyId value={patient.nhc} label="NHC" />
          </h3>
          {/* Diagnóstico: el código separado del texto para localizarlo de un vistazo. */}
          {codes.length > 0 ? (
            <ul className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              {codes.map((code) => (
                <li key={code.code} className="flex items-center gap-1.5 text-sm">
                  <span className="rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 font-mono text-xs font-semibold text-primary-strong">{code.code}</span>
                  <span>{code.label ?? 'Sin descripción'}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1.5 text-sm">{patient.main_diagnosis ?? <span className="text-muted-foreground">Diagnóstico no disponible</span>}</p>
          )}
        </div>
        <Button variant="outline" size="sm" onClick={onClose}>
          <X aria-hidden="true" />
          Cerrar ficha
        </Button>
      </header>

      <div className="space-y-5 px-4 py-4 md:px-5">
        {/* Resumen publicado */}
        <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <Stat
            label="Prestaciones"
            value={summary?.n_activities ?? patient.n_activities}
            hint={summary ? `${summary.n_dated} con fecha${summary.n_undated ? ` · ${summary.n_undated} sin fecha` : ''}` : null}
          />
          <Stat label="Episodios" value={summary?.n_episodes ?? patient.n_episodes} hint={summary ? `${summary.n_types} tipos de prestación` : null} />
          <Stat label="Periodo" value={formatRange(summary?.first_at, summary?.last_at)} />
          <Stat label="Duración" value={formatDays(summary?.duration_days)} />
          <Stat label="Intervalo mediano" value={formatGap(summary?.median_gap_seconds)} hint={formatGap(summary?.max_gap_seconds) && `máximo ${formatGap(summary?.max_gap_seconds)}`} />
        </dl>

        {/* Ubicación: enlaces reales con aspecto de botón (navegan, se pueden abrir en otra pestaña). */}
        <nav aria-label="Ubicación en el hospital" className="flex flex-wrap items-center gap-2 rounded-lg border bg-background/60 px-3 py-2.5">
          <span className="mr-1 text-[11px] tracking-wide text-muted-foreground uppercase">Ubicación</span>
          <Button asChild variant="outline" size="default">
            <Link to="/mapa">
              <MapIcon aria-hidden="true" />
              Mapa del campus
            </Link>
          </Button>
          <Button asChild variant="outline" size="default">
            <Link to="/mapa-3d">
              <Building2 aria-hidden="true" />
              Mapa 3D
            </Link>
          </Button>
        </nav>

        {/* Recorrido */}
        <div>
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Recorrido cronológico</h3>
          {error ? (
            <p role="alert" className="mt-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : !journey ? (
            <p aria-busy="true" className="mt-2 text-sm text-muted-foreground">
              Cargando ficha autorizada…
            </p>
          ) : dated.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">Sin prestaciones con fecha de realización.</p>
          ) : (
            <div className="mt-2 space-y-4">
              {groups.map((group, i) => (
                <EpisodeBlock key={group.key ?? `sin-episodio-${i}`} index={i + 1} total={groups.length} episode={group.summary} activities={group.activities} />
              ))}
            </div>
          )}
        </div>

        {/* Prestaciones sin fecha: el backend las devuelve aparte y aquí no se colocan en la línea temporal. */}
        {undated.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Sin fecha de realización ({undated.length})
            </h3>
            <ul className="mt-2 divide-y divide-border rounded-lg border border-dashed">
              {undated.map((activity, i) => {
                const tone = TONES[typeTone(activity.type)]
                return (
                  <li key={`${activity.row}-${i}`} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <span className="text-sm font-medium">{activity.description ?? 'Prestación sin descripción'}</span>
                    {activity.code && <span className="font-mono text-[11px] text-muted-foreground">{activity.code}</span>}
                    {activity.type && <span className={cn('rounded border px-1.5 py-0.5 text-[11px] font-medium', tone.chip)}>{activity.type}</span>}
                    {activity.status && <span className="ml-auto text-[11px] text-muted-foreground">{activity.status}</span>}
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {journey?.truncated && (
          <p className="text-xs text-warning">El backend ha truncado el recorrido: no se muestran todas las prestaciones.</p>
        )}

        <footer className="border-t border-border pt-3 text-xs text-muted-foreground">
          Demostración sintética. Las prestaciones y los intervalos llegan del backend sin recalcularse.
        </footer>
      </div>
    </section>
  )
}
