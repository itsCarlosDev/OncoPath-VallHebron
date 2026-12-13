import { HospitalMap3D } from '@/components/hospital3d/HospitalMap3D'

/** Mapa 3D del entorno del Hospital Vall d'Hebron a partir del GLB local de edificios OSM (`web/public/models/vall-hebron/vh2.glb`). */
export default function HospitalMap3DPage() {
  return (
    <section className="space-y-3">
      <h1 className="sr-only">Mapa 3D</h1>
      <HospitalMap3D />
    </section>
  )
}
