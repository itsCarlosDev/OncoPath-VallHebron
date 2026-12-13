import { useEffect, useId, useState } from 'react'
import { Activity, UserRound } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { fetchAssignedPatient, fetchDoctorPatients, type AssignedJourney, type DoctorPatient } from '@/lib/doctorsApi'
import { PatientFicha } from './PatientFicha'

export function DoctorPatients() {
  const [items, setItems] = useState<DoctorPatient[] | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<DoctorPatient | null>(null)
  const [journey, setJourney] = useState<AssignedJourney>()
  const [detailError, setDetailError] = useState('')
  const searchId = useId()
  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    setJourney(undefined)
    setDetailError('')
    fetchAssignedPatient('demo-doctor-01', selected.nhc, controller.signal).then(setJourney).catch((e: unknown) => { if (!controller.signal.aborted) setDetailError(e instanceof Error ? e.message : 'Error') })
    return () => controller.abort()
  }, [selected])
  useEffect(() => {
    const controller = new AbortController()
    fetchDoctorPatients('demo-doctor-01', search, controller.signal).then((r) => { setItems(r.patients); setError('') }).catch((e: unknown) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Error') })
    return () => controller.abort()
  }, [search])
  if (error) return <section role="alert" className="rounded-xl border p-6">No se pudo cargar «Mis pacientes». {error}</section>
  if (items === null) return <section aria-busy="true" className="rounded-xl border p-6">Cargando pacientes…</section>
  return <div className="space-y-5">
    <header><h1 className="text-2xl font-semibold">Mis pacientes</h1><p className="text-sm text-muted-foreground">Demostración sintética. No representa autenticación ni asignaciones hospitalarias.</p></header>
    <label htmlFor={searchId} className="block max-w-xl text-sm">Buscar por código NHC<Input id={searchId} className="mt-1 font-mono" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Código NHC" /></label>
    {items.length === 0 ? <p role="status" className="rounded-xl border p-6">No hay pacientes asignados.</p> : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{items.map((p) => <button key={p.nhc} onClick={() => setSelected(p)} className="rounded-xl border bg-card p-4 text-left shadow-sm hover:border-primary"><span className="flex items-center gap-3"><span className="rounded-full bg-primary/10 p-3 text-primary"><UserRound aria-hidden="true" /></span><span className="font-mono text-sm">{p.nhc.slice(0, 12)}…</span></span><span className="mt-4 block text-sm">Diagnóstico: {p.main_diagnosis ?? 'No disponible'}</span><span className="mt-2 flex gap-4 text-xs text-muted-foreground"><span><Activity className="mr-1 inline size-4" />{p.n_activities} prestaciones</span><span>{p.n_episodes} episodios</span></span><span className="mt-2 block text-xs text-muted-foreground">Última prestación: {p.last_at ?? 'Sin fecha'}</span></button>)}</div>}
    {selected && <PatientFicha patient={selected} journey={journey} error={detailError} onClose={() => setSelected(null)} />}
  </div>
}
