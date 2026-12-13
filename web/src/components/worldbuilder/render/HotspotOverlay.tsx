import { useFrame, useThree } from '@react-three/fiber'
import { useRef } from 'react'
import type { CSSProperties } from 'react'
import { Vector3 } from 'three'
import type { GroundHeight, HotspotOverlayProps } from './WorldTypes.ts'
import type { WorldViewerProps } from './viewerContract.ts'

export function HotspotOverlay({ hotspots, onHotspot, nodes }: HotspotOverlayProps) {
  return (
    <div
      aria-label="Puntos de interés del mundo"
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 2 }}
    >
      {hotspots.map((hotspot) => (
        <button
          key={hotspot.id}
          ref={(node) => {
            if (node) nodes.current.set(hotspot.id, node)
            else nodes.current.delete(hotspot.id)
          }}
          type="button"
          aria-label={`Abrir ${hotspot.label}`}
          title={hotspot.text}
          onClick={() => onHotspot?.(hotspot.id)}
          style={buttonStyle}
        >
          {hotspot.label}
        </button>
      ))}
    </div>
  )
}

const buttonStyle: CSSProperties = {
  position: 'absolute',
  left: 0,
  top: 0,
  pointerEvents: 'auto',
  border: '1px solid rgba(255,244,224,.7)',
  borderRadius: 999,
  padding: '5px 10px',
  color: '#493629',
  background: 'rgba(255,247,230,.94)',
  boxShadow: '0 4px 14px rgba(54,40,23,.22)',
  font: '600 12px system-ui',
  whiteSpace: 'nowrap',
  cursor: 'pointer',
}

export function HotspotProjector({
  scene,
  hotspots,
  nodes,
  groundHeight,
}: {
  scene: WorldViewerProps['scene']
  hotspots: WorldViewerProps['scene']['hotspots']
  nodes: HotspotOverlayProps['nodes']
  groundHeight?: GroundHeight
}) {
  const { camera, size } = useThree()
  const point = useRef(new Vector3())
  useFrame(() => {
    for (const hotspot of hotspots) {
      const entity = hotspot.entityId
        ? scene.entities.find((candidate) => candidate.id === hotspot.entityId)
        : undefined
      const position = hotspot.position ?? entity?.position
      const button = nodes.current.get(hotspot.id)
      if (!button || !position) continue
      const [xWorld, yWorld, zWorld] = position
      point.current.set(xWorld, yWorld + (groundHeight?.(xWorld, zWorld) ?? 0) + 1.7, zWorld).project(camera)
      const x = (point.current.x * 0.5 + 0.5) * size.width
      const y = (-point.current.y * 0.5 + 0.5) * size.height
      button.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-100%)`
      button.style.display = point.current.z < 1 ? '' : 'none'
    }
  })
  return null
}
