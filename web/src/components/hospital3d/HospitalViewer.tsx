import { memo, useState } from 'react'
import type { JourneyController } from '@/lib/campus/journeyController'
import { createPersistence } from '../worldbuilder/core/persistence'
import { vallHebron, VALL_HEBRON_PRESET_ID, VALL_HEBRON_SLOT } from '../worldbuilder/core/presets/vallHebron'
import { createWorldBuilderRegistry } from '../worldbuilder/kits/registry'
import type { ViewerStats } from '../worldbuilder/render/viewerContract'
import VallHebronViewer from './VallHebronViewer'

const registry = createWorldBuilderRegistry()

/** Solo en desarrollo: estadísticas reales del renderizador (llamadas, triángulos, fps) para medir sin inventar cifras. */
const reportStats = import.meta.env.DEV
  ? (stats: ViewerStats) => {
    (window as unknown as Record<string, unknown>).__vhStats = stats
  }
  : undefined

const noop = () => {}

/** Memorizado: solo recibe el controlador (estable); la reproducción no vuelve a renderizar el campus. */
export default memo(function HospitalViewer({ journey, future = false }: { journey?: JourneyController; future?: boolean }) {
  const [scene] = useState(() => {
    const saved = createPersistence(registry).load(VALL_HEBRON_SLOT)
    return saved.ok && saved.value.environment.theme === VALL_HEBRON_PRESET_ID ? saved.value : vallHebron
  })
  return (
    <VallHebronViewer scene={scene} registry={registry} quality="medium" mode="view"
      selectedId={null} hotspotsVisible={false} onSelect={noop} onStats={reportStats} journey={journey} future={future} />
  )
})
