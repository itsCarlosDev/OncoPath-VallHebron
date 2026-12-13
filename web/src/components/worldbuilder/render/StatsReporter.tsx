import { useFrame, useThree } from '@react-three/fiber'
import { useRef } from 'react'
import type { WorldViewerProps, ViewerStats } from './viewerContract.ts'

export function StatsReporter({
  scene,
  quality,
  instances,
  onStats,
}: {
  scene: WorldViewerProps['scene']
  quality: WorldViewerProps['quality']
  instances: number
  onStats?: WorldViewerProps['onStats']
}) {
  const { gl } = useThree()
  const elapsed = useRef(0)
  const frames = useRef(0)
  useFrame((_, delta) => {
    elapsed.current += delta
    frames.current++
    if (elapsed.current < 0.5) return
    const stats: ViewerStats = {
      drawCalls: gl.info.render.calls,
      triangles: gl.info.render.triangles,
      entities: scene.entities.length,
      instances,
      fps: frames.current / elapsed.current,
      quality,
      dpr: gl.getPixelRatio(),
    }
    onStats?.(stats)
    elapsed.current = 0
    frames.current = 0
  })
  return null
}
