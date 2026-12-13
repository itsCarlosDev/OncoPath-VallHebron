import { useEffect, useMemo, useRef, useState } from 'react'
import { ErrorState } from '@/components/ui/state-panel'
import type { WorldViewerProps } from '../worldbuilder/render/viewerContract'
import type { WorldBackdrop } from '../worldbuilder/render/WorldTypes'
import { Ground } from '../worldbuilder/render/Ground'
import WorldViewer from '../worldbuilder/render/WorldViewer'
import { CampusAtmosphere, CampusLens } from './CampusAtmosphere'
import { CAD_CAMPUS_ATTRIBUTION, CAD_CAMPUS_URL, loadCadCampus } from './cadCampus'
import { buildGroundGrid, placeTrees } from './campusGround'
import { CampusLabelOverlay, CampusLabelProjector, type LabelNodes } from './CampusLabels'
import { CAMPUS_ZONE_ORIGIN, CAMPUS_ZONE_SIZE, campusGroundHeight } from './campusCoordinates'
import { CAMPUS_BOUNDS, CAMPUS_HOME, CAMPUS_SUN, campusViews, modelToViewer, SKY } from './campusScene'
import { CampusTerrain } from './CampusTerrain'
import { CampusTrees } from './CampusTrees'
import { loadModel, type LoadedModel } from './model'
import { createTerrainSampler } from './terrain'
import { HG_CAD_ATTRIBUTION, HG_CAD_URL, hgSourceFromUrl, isHospitalGeneral, loadHgCad } from './hgCad'
import type { HgCadSource, LoadedHgCad } from './hgCad'
import type { JourneyController } from '@/lib/campus/journeyController'
import { PatientJourneyLabel, PatientJourneyLayer } from './PatientJourneyLayer'
import { FutureCampusLabel, FutureCampusLayer } from './FutureCampusLayer'
import { insideTeixonera, TEIXONERA_INFO, TEIXONERA_SITE, teixoneraHeight, teixoneraViewAzimuth } from './futureCampus'
import type { CameraView } from '../worldbuilder/render/WorldTypes'
import { HAS_VH2 } from '@/lib/localAssets'

export const CAMPUS_RADIUS = 700
const MODEL_URL = '/models/vall-hebron/vh2.glb'
/** `vh2.glb` no se distribuye: sin él (o con `?campus=cad`) se usa el campus generado desde el CAD municipal. */
const useCadCampus = () =>
  !HAS_VH2 || new URLSearchParams(window.location.search).get('campus') === 'cad'
/** Semilado del terreno y de la rejilla de huellas (m): algo más que el radio de edificios conservados. */
const GROUND_EXTENT = 760
const GROUND_CELL = 2
const mb = (bytes: number) => (bytes / (1024 * 1024)).toLocaleString('es-ES', { maximumFractionDigits: 1 })
const groundTilt = Math.atan(-campusGroundHeight(0, 1))
const MODEL_OFFSET = modelToViewer([0, 0, 0])

/** Niebla e iluminación del campus: constantes para que el visor no recree la niebla en cada render. */
const CAMPUS_FOG = { color: SKY.horizon, near: 650, far: 2100 }
const CAMPUS_HEMISPHERE = { sky: '#dce8f2', ground: '#b9ad90', intensity: 0.55 }

/** Escena derivada del modelo: terreno, suelo y vegetación (cálculo único tras la carga). */
function buildCampusGround(model: LoadedModel) {
  const started = performance.now()
  const [ox, oy, oz] = CAMPUS_ZONE_ORIGIN
  const zone = { center: [ox, oz] as const, half: CAMPUS_ZONE_SIZE / 2 }
  const sample = createTerrainSampler(model.bases, { ...zone, height: (x, z) => oy + campusGroundHeight(x - ox, z - oz) })
  const grid = buildGroundGrid(model.footprints, GROUND_EXTENT, GROUND_CELL)
  const trees = placeTrees(grid, {
    spacing: 7.5,
    radius: 620,
    clearance: 5,
    keepOut: [{ center: zone.center, half: zone.half + 6 }],
    maxTrees: 4200,
  })
  return { sample, grid, trees, buildMs: Math.round(performance.now() - started) }
}

/** Vista de cámara del edificio TO-BE: mirando su fachada desde el lado del Hospital General (marco del visor). */
function teixoneraView(sample: (x: number, z: number) => number): CameraView {
  const { center } = TEIXONERA_SITE
  const target = modelToViewer([center.x, sample(center.x, center.z) + teixoneraHeight() * 0.4, center.z])
  return { id: 'teixonera', label: 'Teixonera', camera: { target, distance: 240, polar: 1.12, azimuth: teixoneraViewAzimuth() } }
}

/**
 * Props del visor del campus: las del World Builder más, opcionalmente, el recorrido del paciente (controlador del mapa 2D)
 * y el modo de campus futuro (TO-BE). Sin `future`, el visor es exactamente el AS-IS (World Builder incluido).
 */
export type VallHebronViewerProps = WorldViewerProps & { journey?: JourneyController; future?: boolean; hgSource?: HgCadSource }

const defaultHgSource = (): HgCadSource => (typeof window === 'undefined' ? 'cad' : hgSourceFromUrl(window.location.search))

export default function VallHebronViewer({ journey, future = false, hgSource = defaultHgSource(), ...props }: VallHebronViewerProps) {
  const [attempt, setAttempt] = useState(0)
  const [model, setModel] = useState<LoadedModel>()
  const [hgCad, setHgCad] = useState<LoadedHgCad | null>(null)
  const [progress, setProgress] = useState({ loaded: 0, total: 0 })
  const [error, setError] = useState<string>()
  const labelNodes = useRef<LabelNodes>(new Map())
  const journeyLabel = useRef<HTMLDivElement>(null)
  const futureLabel = useRef<HTMLDivElement>(null)
  const ground = useMemo(() => (model ? buildCampusGround(model) : null), [model])
  const view = props.mode === 'view'
  const [cadCampus] = useState(useCadCampus)

  useEffect(() => {
    const controller = new AbortController()
    const started = performance.now()
    let loaded: LoadedModel | undefined
    let cad: LoadedHgCad | null = null
    // Hospital General del CAD 3D municipal; si no se puede cargar, se conserva el de vh2.glb (sin ocultar nada).
    const cadPromise = hgSource === 'cad' && !cadCampus ? loadHgCad(HG_CAD_URL, controller.signal).catch(() => null) : Promise.resolve(null)
    cadPromise.then((result) => {
      cad = result
      if (controller.signal.aborted) throw new Error('cancelado')
      const onProgress = (bytes: number, total: number) => {
        if (!controller.signal.aborted) setProgress({ loaded: bytes, total })
      }
      if (cadCampus) return loadCadCampus(CAD_CAMPUS_URL, { signal: controller.signal, onProgress })
      return loadModel(MODEL_URL, {
        radius: CAMPUS_RADIUS,
        signal: controller.signal,
        hide: result ? isHospitalGeneral : undefined,
        onProgress,
      })
    }).then((result) => {
      if (controller.signal.aborted) {
        result.dispose()
        return
      }
      loaded = result
      if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__vhLoadMs = Math.round(performance.now() - started)
      setHgCad(cad)
      setModel(result)
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Error al cargar el modelo')
    })
    return () => {
      controller.abort()
      loaded?.dispose()
      cad?.dispose()
    }
  }, [attempt, cadCampus, hgSource])

  // Solo en desarrollo: diagnóstico de la escena para las capturas y mediciones reproducibles.
  useEffect(() => {
    if (!import.meta.env.DEV || !model || !ground) return
    const target = window as unknown as Record<string, unknown>
    target.__vhScene = {
      buildings: model.buildings,
      triangles: model.triangles + (hgCad?.triangles ?? 0),
      hospitalGeneral: hgCad ? { source: 'cad', triangles: hgCad.triangles, height: Math.round(hgCad.height * 10) / 10 } : { source: 'osm' },
      styles: model.styles,
      landmarks: model.landmarks.map((l) => ({ name: l.name, x: Math.round(l.x), z: Math.round(l.z) })),
      trees: ground.trees.length,
      groundBuildMs: ground.buildMs,
    }
    return () => {
      delete target.__vhScene
    }
  }, [ground, hgCad, model])

  const backdrop = useMemo<WorldBackdrop | null>(() => {
    if (!model || !ground) return null
    return {
      far: 2400,
      near: 1,
      maxDistance: view ? 1100 : 160,
      groundHeight: campusGroundHeight,
      fog: CAMPUS_FOG,
      sun: CAMPUS_SUN,
      hemisphere: CAMPUS_HEMISPHERE,
      ambient: 0.12,
      camera: view
        ? { home: CAMPUS_HOME, bounds: CAMPUS_BOUNDS, views: future ? [...campusViews(model.landmarks), teixoneraView(ground.sample)] : campusViews(model.landmarks) }
        : undefined,
      layer: (
        <>
          <CampusAtmosphere radius={1800} environmentIntensity={0.3} />
          {view && <CampusLens />}
          <group
            position={MODEL_OFFSET}
            onPointerDown={(event) => {
              event.stopPropagation()
              props.onSelect(null)
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <primitive object={model.group} dispose={null} />
            {hgCad && <primitive object={hgCad.group} dispose={null} />}
            <CampusTerrain sample={ground.sample} grid={ground.grid} extent={GROUND_EXTENT} />
            <CampusTrees trees={future ? ground.trees.filter((t) => !insideTeixonera(t.x, t.z, 14)) : ground.trees} height={ground.sample} />
            {view && future && <FutureCampusLayer height={ground.sample} offset={MODEL_OFFSET} label={futureLabel} />}
            {view && journey && <PatientJourneyLayer controller={journey} height={ground.sample} offset={MODEL_OFFSET} label={journeyLabel} />}
          </group>
          <group rotation-x={groundTilt} scale-z={1 / Math.cos(groundTilt)}>
            {/* En la vista final el terreno continuo hace de suelo; al editar se conserva el plano de la zona como guía. */}
            <Ground environment={props.scene.environment} size={CAMPUS_ZONE_SIZE} base={!view} />
          </group>
          {view && <CampusLabelProjector landmarks={model.landmarks} offset={MODEL_OFFSET} nodes={labelNodes} />}
        </>
      ),
    }
  }, [future, ground, hgCad, journey, model, props, view])

  if (error) {
    return (
      <div className="grid h-full place-items-center">
        <ErrorState message={error} onRetry={() => {
          setError(undefined)
          setProgress({ loaded: 0, total: 0 })
          setAttempt((value) => value + 1)
        }} />
      </div>
    )
  }
  if (!model || !backdrop) {
    const { loaded, total } = progress
    return (
      <div className="grid h-full place-items-center text-sm text-muted-foreground" role="status">
        {loaded === 0 ? 'Preparando el campus…'
          : total && loaded >= total ? 'Construyendo la escena…'
            : `Descargando campus · ${mb(loaded)}${total ? ` de ${mb(total)}` : ''} MB`}
      </div>
    )
  }

  return (
    <>
      <WorldViewer {...props} backdrop={backdrop} onMoveEntity={undefined} />
      {view && <CampusLabelOverlay landmarks={model.landmarks} nodes={labelNodes} />}
      {view && journey && <PatientJourneyLabel node={journeyLabel} />}
      {view && future && <FutureCampusLabel node={futureLabel} />}
      <p className="pointer-events-none absolute top-2 left-2 z-10 max-w-[calc(100%-4rem)] rounded-md bg-card/90 px-2 py-1 text-[10px] leading-snug text-muted-foreground sm:text-[11px]">
        © <a className="pointer-events-auto underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors (ODbL){!cadCampus && ' · Cesium ion'}
        <span className="block">Recreación conceptual aproximada · no es un plano asistencial</span>
        {hgCad && <span className="block">{HG_CAD_ATTRIBUTION}</span>}
        {cadCampus && <span className="block">{CAD_CAMPUS_ATTRIBUTION}</span>}
        {view && future && <span className="block">TO-BE: {TEIXONERA_INFO.name}, volumetría conceptual en posición aproximada</span>}
      </p>
    </>
  )
}
