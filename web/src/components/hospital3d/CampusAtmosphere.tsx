import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { BackSide, Color, PMREMGenerator, ShaderMaterial, SphereGeometry } from 'three'
import type { Mesh } from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { SKY } from './campusScene'
import { noRaycast } from './raycast'

/**
 * Cielo en degradado que acompaña a la cámara y entorno de reflexión discreto para el vidrio.
 * El entorno se aplica solo mientras el campus está montado y se libera al desmontarlo.
 */
export function CampusAtmosphere({ radius, environmentIntensity = 0.45 }: { radius: number; environmentIntensity?: number }) {
  const { gl, scene } = useThree()
  const sky = useRef<Mesh>(null)

  useEffect(() => {
    const pmrem = new PMREMGenerator(gl)
    const room = new RoomEnvironment()
    const target = pmrem.fromScene(room, 0.04)
    const previous = { environment: scene.environment, intensity: scene.environmentIntensity }
    // oxlint-disable-next-line react/immutability
    scene.environment = target.texture
    scene.environmentIntensity = environmentIntensity
    return () => {
      scene.environment = previous.environment
      scene.environmentIntensity = previous.intensity
      target.dispose()
      room.dispose()
      pmrem.dispose()
    }
  }, [environmentIntensity, gl, scene])

  const geometry = useMemo(() => new SphereGeometry(radius, 32, 16), [radius])
  const material = useMemo(() => new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { horizon: { value: new Color(SKY.horizon) }, zenith: { value: new Color(SKY.zenith) } },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 horizon;
      uniform vec3 zenith;
      varying vec3 vDir;
      void main() {
        float t = smoothstep(-0.02, 0.55, vDir.y);
        gl_FragColor = vec4(mix(horizon, zenith, t), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }), [])
  useEffect(() => () => {
    geometry.dispose()
    material.dispose()
  }, [geometry, material])

  // La cúpula sigue a la cámara: nunca queda fuera del plano lejano.
  useFrame(({ camera }) => {
    sky.current?.position.copy(camera.position)
  })

  return <mesh ref={sky} geometry={geometry} material={material} renderOrder={-1} frustumCulled={false} raycast={noRaycast} />
}

/** Campo de visión horizontal de referencia (pantalla 16:10 con 38° verticales). */
const REFERENCE_HFOV = 2 * Math.atan(Math.tan((38 / 2) * (Math.PI / 180)) * 1.6)

/**
 * En pantallas estrechas (móvil en vertical) se abre el campo de visión vertical para conservar el horizontal de
 * referencia: el campus entra entero en el encuadre inicial sin alejar la cámara. Máximo 66°.
 */
export function CampusLens() {
  const { camera, size } = useThree()
  useEffect(() => {
    if (!('fov' in camera)) return
    const aspect = size.width / Math.max(1, size.height)
    const fov = aspect >= 1.6 ? 38 : Math.min(66, (2 * Math.atan(Math.tan(REFERENCE_HFOV / 2) / aspect) * 180) / Math.PI)
    // oxlint-disable-next-line react/immutability
    camera.fov = fov
    camera.updateProjectionMatrix()
  }, [camera, size.height, size.width])
  return null
}
