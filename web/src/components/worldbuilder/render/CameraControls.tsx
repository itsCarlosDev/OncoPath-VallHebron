import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Vector3 } from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { CameraState } from './WorldTypes.ts'
import type { WorldViewerProps } from './viewerContract.ts'
import { applyCameraAction, CAMERA_LIMITS, cameraKeyAction, clampCamera, type CameraBounds } from './cameraRig.ts'

/** Duración (s) de la transición animada entre vistas cuando `animate` está activo. */
const TRANSITION = 0.9

type Transition = { fromPos: Vector3; fromTarget: Vector3; toPos: Vector3; toTarget: Vector3; t: number }

export function CameraControls({
  cameraState,
  environment,
  setCamera,
  maxDistance = CAMERA_LIMITS.maxDistance,
  minDistance = CAMERA_LIMITS.minDistance,
  globalKeys = true,
  bounds,
  animate = false,
}: {
  cameraState: CameraState
  environment: WorldViewerProps['scene']['environment']
  maxDistance?: number
  minDistance?: number
  globalKeys?: boolean
  /** Límites del objetivo al orbitar o desplazar con el ratón (fondos grandes). */
  bounds?: CameraBounds
  /** Interpola la cámara al cambiar de vista en lugar de saltar. */
  animate?: boolean
  setCamera(value: CameraState): void
}) {
  const { camera, gl } = useThree()
  const controlsRef = useRef<OrbitControls | null>(null)
  const transition = useRef<Transition | null>(null)
  const groundPanning = !!bounds
  const maxPolar = bounds?.maxPolar ?? 1.35

  useEffect(() => {
    const controls = new OrbitControls(camera, gl.domElement)
    controlsRef.current = controls
    controls.enableDamping = true
    controls.minDistance = minDistance
    controls.maxDistance = maxDistance
    controls.minPolarAngle = 0.25
    controls.maxPolarAngle = maxPolar
    // En un fondo grande el desplazamiento sigue el plano del suelo, como en un visor de mapas.
    if (groundPanning) controls.screenSpacePanning = false

    const syncCamera = () => {
      const offset = camera.position.clone().sub(controls.target)
      const distance = Math.max(0.001, offset.length())
      setCamera({
        target: [controls.target.x, controls.target.y, controls.target.z],
        distance,
        polar: Math.acos(Math.min(1, Math.max(-1, offset.y / distance))),
        azimuth: Math.atan2(offset.x, offset.z),
      })
    }
    const cancelTransition = () => {
      transition.current = null
    }
    controls.addEventListener('start', cancelTransition)
    controls.addEventListener('end', syncCamera)
    return () => {
      controls.removeEventListener('start', cancelTransition)
      controls.removeEventListener('end', syncCamera)
      controls.dispose()
      controlsRef.current = null
    }
  }, [camera, gl, groundPanning, maxDistance, maxPolar, minDistance, setCamera])

  useEffect(() => {
    const controls = controlsRef.current
    if (!controls) return
    const radius = cameraState.distance
    const polar = cameraState.polar
    const azimuth = cameraState.azimuth
    const toTarget = new Vector3(...cameraState.target)
    const toPos = new Vector3(
      cameraState.target[0] + radius * Math.sin(polar) * Math.sin(azimuth),
      cameraState.target[1] + radius * Math.cos(polar),
      cameraState.target[2] + radius * Math.sin(polar) * Math.cos(azimuth),
    )
    const far = camera.position.distanceTo(toPos) > 0.5 || controls.target.distanceTo(toTarget) > 0.5
    if (animate && far) {
      transition.current = { fromPos: camera.position.clone(), fromTarget: controls.target.clone(), toPos, toTarget, t: 0 }
      return
    }
    transition.current = null
    controls.target.copy(toTarget)
    camera.position.copy(toPos)
    camera.lookAt(controls.target)
    camera.updateProjectionMatrix()
  }, [animate, camera, cameraState, maxDistance])

  useEffect(() => {
    if (!globalKeys) return
    const onKeyDown = (event: KeyboardEvent) => {
      const action = cameraKeyAction(event.key)
      const target = event.target
      if (!action || target instanceof HTMLElement && isTextInput(target)) return
      event.preventDefault()
      setCamera(applyCameraAction(cameraState, action, environment))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [cameraState, environment, globalKeys, setCamera])

  useFrame((_, delta) => {
    const controls = controlsRef.current
    if (!controls) return
    const move = transition.current
    if (move) {
      move.t = Math.min(1, move.t + delta / TRANSITION)
      const k = move.t * move.t * (3 - 2 * move.t)
      controls.target.lerpVectors(move.fromTarget, move.toTarget, k)
      camera.position.lerpVectors(move.fromPos, move.toPos, k)
      camera.lookAt(controls.target)
      if (move.t >= 1) transition.current = null
    } else if (bounds) {
      // Los límites del encuadre también rigen el arrastre con ratón o dedos.
      const t = controls.target
      const clamped = clampCamera({ target: [t.x, t.y, t.z], distance: 1, polar: 1, azimuth: 0 }, 96, 96, maxDistance, bounds).target
      if (clamped[0] !== t.x || clamped[1] !== t.y || clamped[2] !== t.z) {
        const shift = new Vector3(clamped[0] - t.x, clamped[1] - t.y, clamped[2] - t.z)
        t.add(shift)
        camera.position.add(shift)
      }
    }
    controls.update()
  })
  return null
}

function isTextInput(target: HTMLElement): boolean {
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}
