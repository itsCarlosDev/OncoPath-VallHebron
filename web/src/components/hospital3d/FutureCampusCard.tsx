import { useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { CampusMode } from './futureCampus'
import { TEIXONERA_INFO, teixoneraConceptualArea } from './futureCampus'

const nf = new Intl.NumberFormat('es-ES')

/** Selector «Campus actual (AS-IS) / Campus futuro (TO-BE)». */
export function CampusModeToggle({ mode, onMode }: { mode: CampusMode; onMode: (mode: CampusMode) => void }) {
  const option = (value: CampusMode, label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={mode === value}
      onClick={() => onMode(value)}
      className={cn(
        'rounded-full px-2.5 py-1 text-[11px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring',
        mode === value ? 'bg-[#005eb8] text-white' : 'text-muted-foreground hover:bg-foreground/5',
      )}
    >
      {label}
    </button>
  )
  return (
    <div role="radiogroup" aria-label="Escenario del campus" className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-border bg-white/92 p-0.5 shadow-sm backdrop-blur-md">
      {option('as-is', 'Campus actual (AS-IS)')}
      {option('to-be', 'Campus futuro (TO-BE)')}
    </div>
  )
}

/** Ficha arquitectónica y asistencial del nuevo edificio (solo datos publicados, con fuentes). */
export function FutureCampusCard() {
  const [open, setOpen] = useState(true)
  return (
    <section aria-label="Nuevo edificio de atención ambulatoria" className="pointer-events-auto w-[min(19rem,calc(100vw-1rem))] rounded-xl border border-amber-500/50 bg-white/94 p-2 text-xs text-foreground shadow-sm backdrop-blur-md">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-start justify-between gap-2 text-left">
        <span>
          <span className="mr-1 rounded-full bg-amber-500 px-1.5 text-[9px] font-semibold text-white">TO-BE</span>
          <span className="font-semibold">{TEIXONERA_INFO.name}</span>
        </span>
        {open ? <ChevronUp className="size-4 shrink-0" aria-hidden="true" /> : <ChevronDown className="size-4 shrink-0" aria-hidden="true" />}
      </button>
      {open && (
        <div className="mt-1.5 space-y-1.5">
          <p className="text-muted-foreground">{TEIXONERA_INFO.location}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
            <dt className="text-muted-foreground">Superficie</dt>
            <dd>{nf.format(TEIXONERA_INFO.areaM2)} m² sobre rasante</dd>
            <dt className="text-muted-foreground">Plantas</dt>
            <dd>{TEIXONERA_INFO.floors}</dd>
            <dt className="text-muted-foreground">Arquitectos</dt>
            <dd>{TEIXONERA_INFO.architects}</dd>
          </dl>
          <ul className="list-disc space-y-0.5 pl-4">
            {TEIXONERA_INFO.programme.map((p) => <li key={p}>{p}</li>)}
          </ul>
          <ul className="space-y-0.5 text-muted-foreground">
            {TEIXONERA_INFO.notes.map((n) => <li key={n}>{n}</li>)}
            <li>{TEIXONERA_INFO.schedule}</li>
          </ul>
          <p className="rounded-md bg-amber-50 px-1.5 py-1 text-[10px] leading-snug text-amber-900">
            Volumetría conceptual (≈ {nf.format(teixoneraConceptualArea())} m², 10 plantas) a partir del render oficial; posición y huella aproximadas: ninguna
            fuente pública accesible da la parcela (hueco libre junto al Mercat, al otro lado de la Ronda). No es el modelo BIM del proyecto. Sin accesos ni recorridos asistenciales hacia el edificio: los recorridos
            de pacientes son históricos y no cambian. Usa la vista «Teixonera» para centrar la cámara.
          </p>
          <ul className="space-y-0.5 text-[10px]">
            {TEIXONERA_INFO.sources.map((s) => (
              <li key={s.url}>
                <a className="underline" href={s.url} target="_blank" rel="noreferrer">{s.label}</a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
