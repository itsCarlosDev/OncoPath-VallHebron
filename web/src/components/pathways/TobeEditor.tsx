import { useId, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { dropToOperation, intervalText, makeId, parseIntervalValue, stepToOperation, toLayoutGraph } from '@/lib/pathwayModel'
import { ACTIVITY_KINDS, KIND_LABEL, UNITS, UNIT_LABEL, describeError } from '@/lib/pathwaysApi'
import type { Activity, ActivityKind, DraftView, Operation, Transition, Unit } from '@/lib/pathwaysApi'
import { cn } from '@/lib/utils'
import { PathwayGraph } from './PathwayGraph'

const selectClass = 'h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground'

function Field({ label, children, className }: { label: string; children: (id: string) => React.ReactNode; className?: string }) {
  const id = useId()
  return (
    <div className={cn('grid gap-1 text-xs text-muted-foreground', className)}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  )
}

function EdgeRow({ edge, labelOf, run, disabled }: { edge: Transition; labelOf: (id: string) => string; run: (op: Operation) => void; disabled: boolean }) {
  const [condition, setCondition] = useState(edge.condition ?? '')
  const [value, setValue] = useState(edge.planned_interval ? String(edge.planned_interval.value) : '')
  const [unit, setUnit] = useState<Unit>(edge.planned_interval?.unit ?? 'days')
  const [invalid, setInvalid] = useState(false)
  const commitInterval = (nextValue: string, nextUnit: Unit) => {
    const parsed = parseIntervalValue(nextValue)
    setInvalid(parsed === undefined)
    if (parsed === undefined) return
    const next = parsed === null ? null : { value: parsed, unit: nextUnit }
    if (JSON.stringify(next) !== JSON.stringify(edge.planned_interval)) run({ op: 'set_transition', source: edge.source, target: edge.target, changes: { planned_interval: next } })
  }
  return (
    <li className="space-y-2 rounded-lg border p-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span>
          → <strong>{labelOf(edge.target)}</strong>
        </span>
        <Button size="xs" variant="ghost" disabled={disabled} onClick={() => run({ op: 'remove_transition', source: edge.source, target: edge.target })}>
          Quitar conexión
        </Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_6rem_8rem]">
        <Field label="Condición (opcional)">
          {(id) => (
            <Input id={id} value={condition} maxLength={200} disabled={disabled} onChange={(e) => setCondition(e.target.value)} onBlur={() => condition !== (edge.condition ?? '') && run({ op: 'set_transition', source: edge.source, target: edge.target, changes: { condition: condition.trim() === '' ? null : condition } })} />
          )}
        </Field>
        <Field label="Intervalo planificado">
          {(id) => (
            <Input id={id} inputMode="decimal" value={value} aria-invalid={invalid} disabled={disabled} onChange={(e) => setValue(e.target.value)} onBlur={() => commitInterval(value, unit)} placeholder="—" />
          )}
        </Field>
        <Field label="Unidad">
          {(id) => (
            <select id={id} className={selectClass} value={unit} disabled={disabled} onChange={(e) => { const u = e.target.value as Unit; setUnit(u); if (value.trim() !== '') commitInterval(value, u) }}>
              {UNITS.map((u) => (
                <option key={u} value={u}>{UNIT_LABEL[u]}</option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">{invalid ? 'Número no válido: no se ha enviado.' : `${intervalText(edge.planned_interval)} (objetivo planificado, no observado)`}</p>
    </li>
  )
}

function Properties({ view, activity, run, disabled }: { view: DraftView; activity: Activity; run: (op: Operation) => void; disabled: boolean }) {
  const [label, setLabel] = useState(activity.label)
  const [note, setNote] = useState(activity.note ?? '')
  const labelOf = (id: string) => view.working.activities.find((a) => a.id === id)?.label ?? id
  const out = view.working.transitions.filter((t) => t.source === activity.id)
  const others = view.working.activities.filter((a) => a.id !== activity.id && !out.some((t) => t.target === a.id))
  const [target, setTarget] = useState('')
  const isStart = view.working.starts.includes(activity.id)
  const isEnd = view.working.ends.includes(activity.id)
  const toggle = (key: 'starts' | 'ends', on: boolean) => {
    const current = view.working[key]
    run({ op: key === 'starts' ? 'set_starts' : 'set_ends', ids: on ? [...current, activity.id] : current.filter((i) => i !== activity.id) })
  }
  return (
    <div className="space-y-3 rounded-xl border p-3" aria-label={`Propiedades de ${activity.label}`}>
      <h3 className="text-sm font-semibold">Propiedades</h3>
      <div className="grid gap-2 sm:grid-cols-[1fr_9rem]">
        <Field label="Nombre">
          {(id) => <Input id={id} value={label} maxLength={80} disabled={disabled} onChange={(e) => setLabel(e.target.value)} onBlur={() => label !== activity.label && run({ op: 'update_activity', id: activity.id, changes: { label } })} />}
        </Field>
        <Field label="Tipo de nodo">
          {(id) => (
            <select id={id} className={selectClass} value={activity.kind} disabled={disabled} onChange={(e) => run({ op: 'update_activity', id: activity.id, changes: { kind: e.target.value as ActivityKind } })}>
              {ACTIVITY_KINDS.map((k) => (
                <option key={k} value={k}>{KIND_LABEL[k]}</option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <Field label="Nota (opcional)">
        {(id) => <Input id={id} value={note} maxLength={500} disabled={disabled} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== (activity.note ?? '') && run({ op: 'update_activity', id: activity.id, changes: { note: note.trim() === '' ? null : note } })} />}
      </Field>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={isStart} disabled={disabled} onChange={(e) => toggle('starts', e.target.checked)} /> Es un inicio</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={isEnd} disabled={disabled} onChange={(e) => toggle('ends', e.target.checked)} /> Es un final</label>
      </div>
      <h3 className="text-sm font-semibold">Conexiones salientes</h3>
      {out.length === 0 ? <p className="text-xs text-muted-foreground">Sin conexiones salientes.</p> : <ul className="space-y-2" aria-label="Conexiones salientes">{out.map((t) => <EdgeRow key={`${t.target}-${JSON.stringify(t.planned_interval)}-${t.condition}`} edge={t} labelOf={labelOf} run={run} disabled={disabled} />)}</ul>}
      {others.length > 0 && (
        <div className="flex items-end gap-2">
          <Field label="Conectar con" className="flex-1">
            {(id) => (
              <select id={id} className={selectClass} value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Elige una prestación…</option>
                {others.map((a) => (
                  <option key={a.id} value={a.id}>{a.label}</option>
                ))}
              </select>
            )}
          </Field>
          <Button size="sm" variant="outline" disabled={disabled || !target} onClick={() => { run({ op: 'add_transition', source: activity.id, target }); setTarget('') }}>
            Conectar
          </Button>
        </div>
      )}
    </div>
  )
}

export function TobeEditor({ view, busy, run, onRemoveFeedback }: { view: DraftView; busy: boolean; run: (op: Operation) => void; onRemoveFeedback?: () => void }) {
  const [selected, setSelected] = useState<string | null>(null)
  const pointerDrag = useRef<{ pointer: number; id: string } | null>(null)
  const [dragOver, setDragOver] = useState<string | null>(null)
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [newLabel, setNewLabel] = useState('')
  const [anchor, setAnchor] = useState('')
  const [position, setPosition] = useState<'after' | 'before'>('after')
  const [newKind, setNewKind] = useState<ActivityKind>('activity')
  const byId = useMemo(() => new Map(view.working.activities.map((a) => [a.id, a])), [view.working])
  const current = selected ? byId.get(selected) ?? null : null
  const graph = useMemo(() => toLayoutGraph(view.working), [view.working])
  const taken = useMemo(() => new Set(byId.keys()), [byId])
  const listRef = useRef<HTMLOListElement>(null)
  // La lista tiene altura acotada: arrastrar hacia un borde la desplaza para alcanzar posiciones no visibles.
  const autoScroll = (y: number) => {
    const list = listRef.current
    if (!list) return
    const box = list.getBoundingClientRect()
    if (y < box.top + 32) list.scrollBy({ top: -16 })
    else if (y > box.bottom - 32) list.scrollBy({ top: 16 })
  }
  const dropTarget = (x: number, y: number) =>
    document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-pathway-step]')?.dataset.pathwayStep
  const clearDrag = () => { pointerDrag.current = null; setDragFrom(null); setDragOver(null) }
  const insert = () => {
    const label = newLabel.trim()
    if (!label) return
    const activity = { id: makeId(label, taken), label, kind: newKind }
    run(anchor ? ({ op: 'insert_activity', activity, [position]: anchor } as Operation) : { op: 'insert_activity', activity })
    setNewLabel('')
  }
  return (
    <div className="space-y-4">
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="min-w-0 space-y-3">
          <p className="text-xs text-muted-foreground">Arrastra desde el asa de una prestación para reordenarla (o usa «Subir»/«Bajar»). Reordenar cambia las conexiones del recorrido; las bifurcaciones y uniones no se reconectan solas.</p>
          <ol ref={listRef} aria-label="Prestaciones de la propuesta TO-BE" className="max-h-[28rem] space-y-1.5 overflow-auto pr-1">
            {view.order.map((id, index) => {
              const a = byId.get(id)
              if (!a) return null
              return (
                <li
                  key={id}
                  data-pathway-step={id}
                  className={cn('flex items-center gap-2 rounded-lg border bg-card px-2 py-1.5', selected === id && 'border-primary ring-1 ring-primary', dragFrom === index && 'opacity-50', dragOver === id && dragFrom !== index && 'border-primary bg-primary/10')}
                >
                  <span aria-hidden="true" className={cn('touch-none select-none rounded p-1', !busy && 'cursor-grab active:cursor-grabbing')} title="Arrastrar"
                    onPointerDown={(event) => {
                      if (busy || event.button !== 0 || pointerDrag.current) return
                      event.preventDefault()
                      pointerDrag.current = { pointer: event.pointerId, id }
                      event.currentTarget.setPointerCapture(event.pointerId)
                      setDragFrom(index)
                    }}
                    onPointerMove={(event) => {
                      if (pointerDrag.current?.pointer !== event.pointerId) return
                      autoScroll(event.clientY)
                      setDragOver(dropTarget(event.clientX, event.clientY) ?? null)
                    }}
                    onPointerUp={(event) => {
                      const active = pointerDrag.current
                      if (active?.pointer !== event.pointerId) return
                      const target = dropTarget(event.clientX, event.clientY)
                      clearDrag()
                      if (busy || !target) return
                      const op = dropToOperation(view.order, view.order.indexOf(active.id), view.order.indexOf(target))
                      if (op) run(op)
                    }}
                    onPointerCancel={clearDrag}
                    onLostPointerCapture={clearDrag}
                  ><GripVertical className="size-4 text-muted-foreground" /></span>
                  <button type="button" className="min-w-0 flex-1 truncate text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-pressed={selected === id} onClick={() => { setSelected(id); onRemoveFeedback?.() }}>
                    <span className="text-xs text-muted-foreground tabular-nums">{index + 1}. </span>
                    {a.label}
                    {view.working.starts.includes(id) && <span className="ml-1 rounded border px-1 text-[10px] uppercase">inicio</span>}
                    {view.working.ends.includes(id) && <span className="ml-1 rounded border px-1 text-[10px] uppercase">final</span>}
                    {a.kind === 'decision' && <span className="ml-1 rounded border border-dashed px-1 text-[10px] uppercase">decisión</span>}
                  </button>
                  <Button size="icon-xs" variant="ghost" aria-label={`Subir ${a.label}`} disabled={busy || index === 0} onClick={() => { const op = stepToOperation(view.order, index, -1); if (op) run(op) }}>
                    <ArrowUp />
                  </Button>
                  <Button size="icon-xs" variant="ghost" aria-label={`Bajar ${a.label}`} disabled={busy || index === view.order.length - 1} onClick={() => { const op = stepToOperation(view.order, index, 1); if (op) run(op) }}>
                    <ArrowDown />
                  </Button>
                  <Button size="icon-xs" variant="ghost" aria-label={`Eliminar ${a.label}`} disabled={busy} onClick={() => { run({ op: 'remove_activity', id }); if (selected === id) setSelected(null) }}>
                    <Trash2 />
                  </Button>
                </li>
              )
            })}
          </ol>
          <details className="rounded-xl border">
            <summary className="cursor-pointer p-3 text-sm font-semibold">Insertar prestación</summary>
            <div className="border-t p-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Nombre">{(id) => <Input id={id} value={newLabel} maxLength={80} onChange={(e) => setNewLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && insert()} />}</Field>
              <Field label="Tipo de nodo">
                {(id) => (
                  <select id={id} className={selectClass} value={newKind} onChange={(e) => setNewKind(e.target.value as ActivityKind)}>
                    {ACTIVITY_KINDS.map((k) => (
                      <option key={k} value={k}>{KIND_LABEL[k]}</option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Posición">
                {(id) => (
                  <select id={id} className={selectClass} value={position} onChange={(e) => setPosition(e.target.value as 'after' | 'before')}>
                    <option value="after">Después de…</option>
                    <option value="before">Antes de…</option>
                  </select>
                )}
              </Field>
              <Field label="Prestación de referencia">
                {(id) => (
                  <select id={id} className={selectClass} value={anchor} onChange={(e) => setAnchor(e.target.value)}>
                    <option value="">Sin conectar (suelta)</option>
                    {view.working.activities.map((a) => (
                      <option key={a.id} value={a.id}>{a.label}</option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <Button className="mt-2" size="sm" disabled={busy || !newLabel.trim()} onClick={insert}>
              <Plus /> Insertar
            </Button>
            </div>
          </details>
        </div>
        <div className="min-w-0 space-y-3">
          <PathwayGraph graph={graph} selectedId={selected} label="Grafo de la propuesta TO-BE" caption={(id) => { const t = view.working.transitions.find((x) => x.source === id && x.planned_interval); return t ? `→ ${intervalText(t.planned_interval)}` : null }} />
          {current ? <Properties key={`${current.id}-${view.draft.revision}`} view={view} activity={current} run={run} disabled={busy} /> : <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">Selecciona una prestación para editar su nombre, sus conexiones, condiciones e intervalos planificados.</p>}
        </div>
      </div>
    </div>
  )
}

export { describeError }
