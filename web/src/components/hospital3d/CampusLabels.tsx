import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { Vector3 } from 'three'
import type { Landmark } from './model'

export type LabelNodes = Map<string, HTMLElement>

/** Distancia (m) a partir de la cual los rótulos se desvanecen. */
const FADE_START = 900
const FADE_END = 1300

/**
 * Proyecta los rótulos sobre la pantalla en cada fotograma (dentro del Canvas). Escribe transform y opacidad
 * directamente en los nodos DOM: sin renders de React por fotograma.
 */
export function CampusLabelProjector({ landmarks, offset, nodes }: {
  landmarks: readonly Landmark[]
  /** Desplazamiento del marco del modelo al del visor. */
  offset: readonly [number, number, number]
  nodes: RefObject<LabelNodes>
}) {
  useFrame(({ camera, size }) => {
    const v = projected
    const candidates: Candidate[] = []
    for (const landmark of landmarks) {
      const node = nodes.current?.get(landmark.name)
      if (!node) continue
      v.set(landmark.x + offset[0], landmark.top + offset[1] + 3, landmark.z + offset[2])
      const distance = v.distanceTo(camera.position)
      v.project(camera)
      const visible = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05
      const fade = visible ? Math.min(1, Math.max(0, (FADE_END - distance) / (FADE_END - FADE_START))) : 0
      candidates.push({ node, distance, fade, x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height })
    }
    // Sin solapes: los rótulos más cercanos a la cámara tienen prioridad y ocultan los que pisarían.
    candidates.sort((a, b) => a.distance - b.distance)
    const placed: [number, number, number, number][] = []
    for (const c of candidates) {
      let show = c.fade > 0.02
      if (show) {
        const [w, h] = measure(c.node)
        const box: [number, number, number, number] = [c.x - w / 2 - 2, c.y - h - 2, c.x + w / 2 + 2, c.y + 2]
        show = !placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1])
        if (show) placed.push(box)
      }
      c.node.style.visibility = show ? 'visible' : 'hidden'
      if (!show) continue
      c.node.style.opacity = c.fade.toFixed(2)
      c.node.style.transform = `translate(-50%, -100%) translate(${c.x}px, ${c.y}px)`
    }
  })
  return null
}

type Candidate = { node: HTMLElement; distance: number; fade: number; x: number; y: number }
const projected = new Vector3()
const sizes = new WeakMap<HTMLElement, [number, number]>()

/** Tamaño del rótulo medido una sola vez (leer el layout en cada fotograma forzaría reflujo). */
function measure(node: HTMLElement): [number, number] {
  let size = sizes.get(node)
  if (!size || size[0] === 0) {
    size = [node.offsetWidth, node.offsetHeight]
    sizes.set(node, size)
  }
  return size
}

/** Capa DOM de rótulos sobre el visor; no recibe eventos para no interferir con la cámara ni la selección. */
export function CampusLabelOverlay({ landmarks, nodes }: { landmarks: readonly Landmark[]; nodes: RefObject<LabelNodes> }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" aria-hidden="true">
      {landmarks.map((landmark) => (
        <div
          key={landmark.name}
          ref={(node) => {
            if (node) nodes.current?.set(landmark.name, node)
            else nodes.current?.delete(landmark.name)
          }}
          className="absolute top-0 left-0 flex max-w-[11rem] items-center gap-1 rounded-full border bg-card/85 py-0.5 pr-2 pl-0.5 text-[10px] leading-tight font-medium text-foreground shadow-sm backdrop-blur-sm"
          style={{ visibility: 'hidden', willChange: 'transform' }}
          title={landmark.name}
        >
          {landmark.number && (
            <span className="grid size-4 shrink-0 place-items-center rounded-full bg-primary text-[9px] font-semibold text-primary-foreground">{landmark.number}</span>
          )}
          <span className="truncate">{landmark.label}</span>
        </div>
      ))}
    </div>
  )
}
