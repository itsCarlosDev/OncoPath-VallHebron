import { useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Color, Fog, Object3D, Vector3 } from 'three'
import type { WorldSceneProps } from './WorldTypes.ts'
import { describeEnvironment } from './environment.ts'
import { profileFor } from './qualityProfile.ts'
import { createNpcSimulation, stepNpcSimulation } from './npcSim.ts'
import { buildRenderBatches, createBatchCache } from './batching.ts'
import { Ground } from './Ground.tsx'
import { ContactShadows } from './ContactShadows.tsx'
import { SelectionRing } from './SelectionRing.tsx'
import { EntityBatches } from './EntityBatches.tsx'
import { retainBatchResources } from './batchResources.ts'
import { HotspotProjector } from './HotspotOverlay.tsx'
import { StatsReporter } from './StatsReporter.tsx'

export function WorldScene({ props, backdrop, hotspotNodes }: WorldSceneProps) {
  const { scene, registry, quality } = props
  const environment = useMemo(
    () => describeEnvironment(scene.environment),
    [scene.environment],
  )
  const profile = profileFor(quality, { isMobile: isMobileDevice() })
  const simulation = useMemo(() => createNpcSimulation(scene), [scene])
  const batchCache = useMemo(() => createBatchCache(), [])
  const batches = useMemo(
    () => buildRenderBatches(scene, registry, profile.planQuality, batchCache),
    [batchCache, profile.planQuality, registry, scene],
  )
  const { scene: threeScene } = useThree()
  useEffect(() => retainBatchResources(), [])
  useEffect(() => {
    // R3F exposes the Three scene for scene-level color and fog settings.
    // oxlint-disable-next-line react/immutability
    threeScene.background = new Color(environment.background)
    const fog = backdrop?.fog ?? environment.fog
    threeScene.fog = new Fog(fog.color, fog.near, fog.far)
  }, [backdrop?.fog, environment, threeScene])

  useFrame((_, delta) => {
    if (!props.paused) stepNpcSimulation(simulation, scene, registry, Math.min(delta, 0.1))
  })

  const sun = backdrop?.sun
  // El objetivo de la luz se añade a la escena para que su matriz se actualice cada fotograma.
  const sunTarget = useMemo(() => new Object3D(), [])
  const sunPosition = sun
    ? new Vector3(...sun.direction).normalize().multiplyScalar(sun.extent * 1.6).add(new Vector3(...sun.target))
    : new Vector3(...environment.sun.direction).multiplyScalar(-20)
  const shadowExtent = sun?.extent ?? 50
  const hemisphere = backdrop?.hemisphere
  const groundHeight = backdrop?.groundHeight
  const hotspots = props.hotspotsVisible === false ? [] : scene.hotspots
  return (
    <>
      <hemisphereLight args={hemisphere ? [hemisphere.sky, hemisphere.ground, hemisphere.intensity] : ['#fff1d9', '#718054', 0.8]} />
      <primitive object={sunTarget} position={sun?.target ?? [0, 0, 0]} />
      <ambientLight color={environment.ambient.color} intensity={backdrop?.ambient ?? environment.ambient.intensity * 0.3} />
      <directionalLight
        position={sunPosition}
        target={sunTarget}
        color={sun?.color ?? environment.sun.color}
        intensity={sun?.intensity ?? environment.sun.intensity * 0.85}
        castShadow={profile.shadows}
        shadow-mapSize={sun?.mapSize ? [sun.mapSize, sun.mapSize] : [profile.shadowMapSize, profile.shadowMapSize]}
        shadow-bias={sun?.bias ?? 0}
        shadow-normalBias={sun?.normalBias ?? 0}
        shadow-camera-near={sun ? 1 : 0.5}
        shadow-camera-far={sun ? shadowExtent * 3.4 : 120}
        shadow-camera-left={-shadowExtent}
        shadow-camera-right={shadowExtent}
        shadow-camera-top={shadowExtent}
        shadow-camera-bottom={-shadowExtent}
      />
      {backdrop ? backdrop.layer : (
        <>
          <Ground environment={scene.environment} />
          <ContactShadows scene={scene} registry={registry} />
        </>
      )}
      <EntityBatches
        batches={batches.batches}
        mode={props.mode}
        onSelect={props.onSelect}
        onMoveEntity={props.onMoveEntity}
        npcStates={simulation.states}
        groundHeight={groundHeight}
      />
      <SelectionRing scene={scene} registry={registry} selectedId={props.selectedId} groundHeight={groundHeight} />
      <HotspotProjector scene={scene} hotspots={hotspots} nodes={hotspotNodes} groundHeight={groundHeight} />
      <StatsReporter
        scene={scene}
        quality={quality}
        instances={batches.instances}
        onStats={props.onStats}
      />
    </>
  )
}

function isMobileDevice(): boolean {
  return typeof navigator !== 'undefined'
    && /Android|iPhone|iPad/i.test(navigator.userAgent)
}
