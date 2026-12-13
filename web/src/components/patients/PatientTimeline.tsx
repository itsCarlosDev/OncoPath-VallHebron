import type { ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatDateTime, formatGap, gapLevel, shortCode } from '@/lib/patientJourney'
import type { TimelineItem } from '@/lib/patientJourney'
import type { Activity } from '@/lib/patientsApi'
import { internalGaps } from '@/lib/patientTimeline'
import type { TimelineGroup } from '@/lib/patientTimeline'
import { cn } from '@/lib/utils'

const nf = new Intl.NumberFormat('es-ES')

const GAP_STYLE: Record<ReturnType<typeof gapLevel>, string> = {
  none: 'border-border text-muted-foreground',
  short: 'border-border text-foreground',
  medium: 'border-warning-border text-warning',
  long: 'border-destructive/50 text-destructive font-semibold',
}

type Common = {
  selected: number | null
  colorOf: (type: string | null) => string
  onToggle: (activity: Activity) => void
  nodeRef: (row: number, element: HTMLElement | null) => void
}

function Gap({ item }: { item: TimelineItem }) {
  return (
    <div className="flex items-center gap-3 py-1 pl-[0.4rem]" aria-hidden={item.visibleGap === null}>
      <span className="h-5 w-px shrink-0 bg-border" />
      <span className={cn('rounded-full border px-2 py-0.5 text-[11px] tabular-nums', GAP_STYLE[gapLevel(item.visibleGap)])}>{formatGap(item.visibleGap, item.visibleGapExact)}</span>
    </div>
  )
}

function Card({ item, selected, colorOf, onToggle, nodeRef }: Common & { item: TimelineItem }) {
  const a = item.activity
  const on = a.row === selected
  return (
    <button
      type="button"
      ref={(el) => nodeRef(a.row, el)}
      aria-pressed={on}
      data-activity
      onClick={() => onToggle(a)}
      className={cn('flex w-full items-start gap-3 rounded-xl border bg-card/70 p-2.5 text-left outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring', on && 'border-primary bg-accent/50 ring-1 ring-primary')}
    >
      <span aria-hidden="true" className="mt-1 size-3.5 shrink-0 rounded-full ring-2 ring-background" style={{ background: colorOf(a.type) }} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-snug font-medium break-words">{a.description ?? 'Sin descripción'}</span>
        <span className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          <span className="tabular-nums">{formatDateTime(a.performed_at, a.time_known !== false)}</span>
          <span>· {a.type ?? 'Sin tipo'}</span>
          {a.service && <span className="truncate">· {a.service}</span>}
        </span>
      </span>
      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">#{(a.index ?? 0) + 1}</span>
    </button>
  )
}

function GroupHeader({ group, open, color, onOpen }: { group: TimelineGroup; open: boolean; color: string; onOpen: () => void }) {
  const first = group.items[0].activity
  const last = group.items[group.items.length - 1].activity
  const gaps = internalGaps(group)
  return (
    <button type="button" aria-expanded={open} data-group onClick={onOpen} className="flex w-full items-start gap-3 rounded-xl border border-dashed bg-card/70 p-2.5 text-left outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring">
      <span aria-hidden="true" className="mt-1 size-3.5 shrink-0 rounded-full ring-2 ring-background" style={{ background: color }} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-snug font-medium break-words">{first.description ?? 'Sin descripción'} <span className="rounded border px-1 text-xs tabular-nums">×{nf.format(group.items.length)}</span></span>
        <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
          {formatDateTime(first.performed_at, first.time_known !== false)} – {formatDateTime(last.performed_at, last.time_known !== false)}
          {gaps && ` · intervalos entre repeticiones: ${formatGap(gaps.min, gaps.exact)}${gaps.min === gaps.max ? '' : ` a ${formatGap(gaps.max, gaps.exact)}`}`}
        </span>
      </span>
      {open ? <ChevronDown aria-hidden="true" className="size-4 shrink-0" /> : <ChevronRight aria-hidden="true" className="size-4 shrink-0" />}
    </button>
  )
}

type Props = Common & {
  groups: TimelineGroup[]
  limit: number
  page: number
  open: ReadonlySet<number>
  onOpen: (key: number) => void
  onMore: (limit: number) => void
  footer?: ReactNode
}

/** Línea temporal: las repeticiones consecutivas se pliegan en un grupo que al abrirse muestra cada evento y su intervalo. */
export function PatientTimeline({ groups, limit, page, open, onOpen, onMore, footer, ...card }: Props) {
  const shown = groups.slice(0, limit)
  return (
    <ol aria-label="Línea temporal de actividades" className="min-w-0">
      {shown.map((group, i) => {
        const first = group.items[0]
        const expanded = open.has(group.key)
        return (
          <li key={group.key}>
            {i > 0 && <Gap item={first} />}
            {first.episodeChanged && (
              <p className="my-1 ml-6 text-[11px] tracking-wide text-muted-foreground uppercase">Cambio de episodio · <span className="font-mono normal-case">{shortCode(first.activity.episode, 10)}</span></p>
            )}
            {group.items.length === 1 ? (
              <Card item={first} {...card} />
            ) : (
              <>
                <GroupHeader group={group} open={expanded} color={card.colorOf(first.activity.type)} onOpen={() => onOpen(group.key)} />
                {expanded && (
                  <ol className="mt-1 ml-3 border-l pl-3" aria-label={`Repeticiones de ${first.activity.description ?? 'la prestación'}`}>
                    {group.items.map((item, j) => (
                      <li key={item.activity.row}>
                        {j > 0 && <Gap item={item} />}
                        <Card item={item} {...card} />
                      </li>
                    ))}
                  </ol>
                )}
              </>
            )}
          </li>
        )
      })}
      {groups.length === 0 && <li className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No hay actividades visibles con los tipos seleccionados.</li>}
      {groups.length > limit && (
        <li className="flex flex-wrap items-center gap-2 pt-3">
          <Button variant="outline" size="sm" onClick={() => onMore(limit + page)}>Mostrar {nf.format(Math.min(page, groups.length - limit))} más</Button>
          <Button variant="ghost" size="sm" onClick={() => onMore(groups.length)}>Mostrar todo</Button>
          <span className="text-xs text-muted-foreground">{nf.format(limit)} de {nf.format(groups.length)} entradas</span>
        </li>
      )}
      {footer}
    </ol>
  )
}
