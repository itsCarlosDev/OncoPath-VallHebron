import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { CurvePath, LineCurve3, MeshStandardMaterial, TubeGeometry, Vector3 } from 'three'
import type { Group, Mesh } from 'three'
import type { JourneyController } from '@/lib/campus/journeyController'
import { loadCampusGraph } from '@/lib/campus/loadCampusGraph'
import { BUILDING_BY_NUMBER } from '@/lib/campusBuildings'
import { human } from '../worldbuilder/kits/human'
import { geometryFor } from '../worldbuilder/render/batchResources'
import { createSkeletonBuffer, computeSkeletonMatrices } from '../worldbuilder/render/skeleton'
import { avatarAt, buildTrack } from './journey3d'
import type { StageTrack, XZ } from './journey3d'

/** Azul corporativo para destacar al paciente seleccionado frente a los visitantes ambientales. */
export const PATIENT_BLUE = '#005eb8'
/** Escala del personaje: exagerada (≈ 4,5 m) para que se vea desde la vista general del campus. */
const AVATAR_SCALE = 3.4
const ROUTE_LIFT = 0.35
const PARAMS = { outfit: PATIENT_BLUE, skin: '#d29a76', hair: 'short', hairColor: '#3b2b24', accessory: 'none', clothes: 'shirt' }
const PLAN = human.build(PARAMS, { seed: 11, quality: 'high' })

/** Materiales propios por color (los de `batchResources` son compartidos con los visitantes y no se tiñen). */
const materials = new Map<string, MeshStandardMaterial>()
function avatarMaterial(color: string, kind = 'matte'): MeshStandardMaterial {
  const key = `${color}/${kind}`
  let m = materials.get(key)
  if (!m) {
    m = new MeshStandardMaterial({ color, roughness: kind === 'glossy' ? 0.42 : 0.85, transparent: kind === 'glass', opacity: kind === 'glass' ? 0.64 : 1 })
    materials.set(key, m)
  }
  return m
}

type Height = (x: number, z: number) => number

function tube(path: readonly XZ[], height: Height): TubeGeometry {
  const curve = new CurvePath<Vector3>()
  const v = path.map((p) => new Vector3(p.x, height(p.x, p.z) + ROUTE_LIFT, p.z))
  for (let i = 1; i < v.length; i++) curve.add(new LineCurve3(v[i - 1], v[i]))
  return new TubeGeometry(curve, Math.max(2, v.length - 1), 0.9, 6, false)
}

function useTracks(controller: JourneyController): StageTrack[] {
  const search = useSyncExternalStore(controller.subscribe, () => controller.getState().search)
  const [built, setBuilt] = useState<{ search: unknown; tracks: StageTrack[] }>({ search: null, tracks: [] })
  useEffect(() => {
    if (search.status !== 'ready') return
    let live = true
    // La red ya está en caché: el controlador la cargó para calcular los tramos (mismos tramos que el 2D).
    loadCampusGraph().then((graph) => {
      if (live) setBuilt({ search, tracks: buildTrack(search.info.stages, search.legs, graph) })
    }).catch(() => {
      if (live) setBuilt({ search, tracks: [] })
    })
    return () => {
      live = false
    }
  }, [search])
  return built.search === search ? built.tracks : []
}

/**
 * Capa del recorrido en el marco del modelo (dentro del grupo desplazado por MODEL_OFFSET, como la vegetación):
 * línea por los caminos peatonales, marcadores de etapa y personaje `human` del World Builder. El estado de reproducción
 * se lee del controlador en cada fotograma: el visor no se vuelve a renderizar por la animación.
 */
export function PatientJourneyLayer({ controller, height, offset, label }: {
  controller: JourneyController
  height: Height
  offset: readonly [number, number, number]
  label: RefObject<HTMLDivElement | null>
}) {
  const tracks = useTracks(controller)
  const active = useSyncExternalStore(controller.subscribe, () => controller.getState().frame?.active ?? -1)
  const tubes = useMemo(() => tracks.map((t) => (t.path ? tube(t.path, height) : null)), [tracks, height])
  useEffect(() => () => tubes.forEach((g) => g?.dispose()), [tubes])
  const routeDone = useMemo(() => avatarMaterial(PATIENT_BLUE), [])
  const routeAhead = useMemo(() => new MeshStandardMaterial({ color: '#7f9bb8', transparent: true, opacity: 0.45, roughness: 0.9 }), [])
  useEffect(() => () => routeAhead.dispose(), [routeAhead])

  if (tracks.length === 0) return null
  return (
    <group>
      {tubes.map((g, i) => g && (
        <mesh key={i} geometry={g} material={active < 0 || i <= active ? routeDone : routeAhead} renderOrder={2} />
      ))}
      {tracks.map((t, i) => t.stop && (
        <StageMarker key={i} at={t.stop} y={height(t.stop.x, t.stop.z)} state={i === active ? 'active' : active >= 0 && i < active ? 'done' : 'todo'} />
      ))}
      <PatientAvatar controller={controller} tracks={tracks} height={height} offset={offset} label={label} />
    </group>
  )
}

function StageMarker({ at, y, state }: { at: XZ; y: number; state: 'active' | 'done' | 'todo' }) {
  const color = state === 'active' ? '#f59e0b' : state === 'done' ? PATIENT_BLUE : '#94a3b8'
  return (
    <group position={[at.x, y, at.z]}>
      <mesh position={[0, 4, 0]} geometry={geometryFor('cylinder')} scale={[0.5, 8, 0.5]} material={avatarMaterial('#475569')} />
      <mesh position={[0, 8.6, 0]} geometry={geometryFor('sphere')} scale={[2.6, 2.6, 2.6]} material={avatarMaterial(color)} />
      <mesh position={[0, 0.12, 0]} geometry={geometryFor('cylinder')} scale={[5, 0.2, 5]} material={avatarMaterial(color)} />
    </group>
  )
}

const projected = new Vector3()

function PatientAvatar({ controller, tracks, height, offset, label }: {
  controller: JourneyController
  tracks: readonly StageTrack[]
  height: Height
  offset: readonly [number, number, number]
  label: RefObject<HTMLDivElement | null>
}) {
  const root = useRef<Group>(null)
  const beacon = useRef<Group>(null)
  const parts = useRef<(Mesh | null)[]>([])
  const buffer = useMemo(() => createSkeletonBuffer(PLAN), [])
  const phase = useRef(0)
  const shownStage = useRef<string>('')

  useEffect(() => {
    const node = label.current
    return () => {
      if (node) node.style.visibility = 'hidden'
    }
  }, [label])

  useFrame(({ camera, size }, delta) => {
    const state = controller.getState()
    const pose = avatarAt(tracks, state.frame, state.play)
    const group = root.current
    if (!group) return
    group.visible = pose !== null
    const node = label.current
    if (!pose) {
      if (node) node.style.visibility = 'hidden'
      return
    }
    // La pausa congela también el ciclo de paso; fuera de reproducción el personaje respira (idle).
    if (state.play !== 'paused') phase.current += Math.min(delta, 0.1)
    const y = height(pose.x, pose.z)
    const anim = human.pose?.(PARAMS, pose.walking ? 'walk' : 'idle', phase.current * (pose.walking ? 1.6 : 1), 11) ?? {}
    const matrices = computeSkeletonMatrices(PLAN, anim, { position: [pose.x, y, pose.z], rotationY: pose.rotationY, scale: AVATAR_SCALE }, buffer)
    parts.current.forEach((mesh, i) => {
      if (!mesh) return
      mesh.matrix.fromArray(matrices, i * 16)
      mesh.matrixWorldNeedsUpdate = true
    })
    if (beacon.current) {
      beacon.current.position.set(pose.x, y + AVATAR_SCALE * 1.75 + Math.sin(phase.current * 3) * 0.4, pose.z)
      beacon.current.rotation.y = phase.current * 1.5
    }

    // Rótulo de la prestación al llegar a cada etapa (nodo DOM fuera del Canvas, sin renders de React).
    if (!node) return
    const stage = pose.stage !== null && state.search.status === 'ready' ? state.search.info.stages[pose.stage] : null
    const show = Boolean(stage && (pose.arrived || pose.limitation))
    node.style.visibility = show ? 'visible' : 'hidden'
    if (!show || !stage) return
    const key = `${pose.stage}/${pose.arrived}/${pose.limitation ?? ''}`
    if (shownStage.current !== key) {
      shownStage.current = key
      const building = stage.building ? BUILDING_BY_NUMBER.get(stage.building)?.label ?? stage.building : 'Ubicación no determinada'
      node.textContent = pose.arrived ? `${stage.order}. ${stage.label} · ${building}` : `${stage.order}. ${pose.limitation ?? ''}`
      node.dataset.kind = pose.arrived ? 'arrived' : 'limit'
    }
    projected.set(pose.x + offset[0], y + offset[1] + AVATAR_SCALE * 2.4, pose.z + offset[2]).project(camera)
    const x = ((projected.x + 1) / 2) * size.width
    const yy = ((1 - projected.y) / 2) * size.height
    node.style.transform = `translate(-50%, -100%) translate(${x}px, ${yy}px)`
  })

  return (
    <>
      <group ref={root}>
        {PLAN.parts.map((part, i) => (
          <mesh
            key={part.id}
            ref={(m) => {
              parts.current[i] = m
            }}
            geometry={geometryFor(part.shape)}
            material={avatarMaterial(part.color, part.material)}
            matrixAutoUpdate={false}
            castShadow
            dispose={null}
          />
        ))}
      </group>
      <group ref={beacon}>
        <mesh rotation={[Math.PI, 0, 0]} geometry={geometryFor('cone')} scale={[1.4, 1.8, 1.4]} material={avatarMaterial('#f59e0b')} dispose={null} />
      </group>
    </>
  )
}

/** Rótulo DOM de la etapa (lo posiciona PatientAvatar en cada fotograma). */
export function PatientJourneyLabel({ node }: { node: RefObject<HTMLDivElement | null> }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-[6] overflow-hidden" aria-hidden="true">
      <div
        ref={node}
        className="absolute top-0 left-0 max-w-[16rem] rounded-lg border border-[#005eb8]/40 bg-white/95 px-2 py-1 text-[11px] leading-tight font-semibold text-[#003b73] shadow-md data-[kind=limit]:border-amber-500 data-[kind=limit]:text-amber-800"
        style={{ visibility: 'hidden', willChange: 'transform' }}
      />
    </div>
  )
}
