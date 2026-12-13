import { useEffect, useState, useSyncExternalStore } from 'react'
import { fetchPatientJourney } from '@/lib/patientsApi'
import { JourneyController } from '@/lib/campus/journeyController'
import { loadCampusGraph } from '@/lib/campus/loadCampusGraph'

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Controlador del buscador NHC y de «Play» ligado al ciclo de vida de la vista: al desmontar cancela petición y animación. */
export function useCampusJourney() {
  const [controller] = useState(
    () =>
      new JourneyController({
        fetchJourney: fetchPatientJourney,
        graph: loadCampusGraph,
        clock: { now: () => performance.now(), request: (cb) => requestAnimationFrame(cb), cancel: (id) => cancelAnimationFrame(id) },
        reducedMotion,
      }),
  )
  useEffect(() => {
    controller.attach()
    return () => controller.detach()
  }, [controller])
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState)
  return { controller, state }
}
