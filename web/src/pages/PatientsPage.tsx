import { useCallback, useMemo } from 'react'
import { navigate } from '@/app/router'
import { PatientExplorer } from '@/components/patients/PatientExplorer'
import { PatientPathway } from '@/components/patients/PatientPathway'
import { useLocationSearch } from '@/components/patients/usePatientsData'
import { explorerSearch, parseExplorerState } from '@/lib/patientJourney'
import type { ExplorerState } from '@/lib/patientJourney'

const PATH = '/pacientes'

/**
 * Vista administrador del reto 1: explorador de pacientes y, con `?nhc=`, el recorrido clínico de uno. Una sola ruta: el router
 * es plano y así el recorrido no ocupa otra entrada del menú. Todo el estado está en la URL: «Volver» y el botón atrás del
 * navegador restauran búsqueda, filtros, orden y página.
 */
export default function PatientsPage() {
  const search = useLocationSearch()
  const state = useMemo(() => parseExplorerState(search), [search])

  // Cambios de filtros/página sustituyen la entrada del historial; abrir un paciente (enlace) añade una.
  const update = useCallback(
    (patch: Partial<ExplorerState>) => navigate(PATH + explorerSearch({ ...parseExplorerState(window.location.search), ...patch, nhc: null }), { replace: true }),
    [],
  )

  if (state.nhc) return <PatientPathway key={state.nhc} nhc={state.nhc} backHref={PATH + explorerSearch({ ...state, nhc: null })} />
  return <PatientExplorer state={state} update={update} />
}
