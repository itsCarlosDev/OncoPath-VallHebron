// Matemática de la transición del AI Dock (panel ⇄ orbe en la esquina). Lógica pura, sin DOM: se prueba con `node --test`.
//
// Técnica FLIP con Web Animations: el panel se escala/traslada (solo `transform`) hacia el botón del orbe, de modo que el
// hueco del orbe dentro del panel viaja en línea recta hasta el centro del botón; el propio orbe lleva la escala INVERSA
// (recíproca en cada fotograma) para conservar su tamaño. Los fundidos (`opacity`) van escalonados. Nada anima layout.

export type Rect = { left: number; top: number; width: number; height: number }

export const COLLAPSE_MS = 320
export const EXPAND_MS = 300
const STEPS = 16

export type Morph = { tx: number; ty: number; sx: number; sy: number }

/**
 * Transformación final del panel (origen: esquina superior izquierda) para que el centro del hueco del orbe caiga en el centro
 * del botón y el panel quede del tamaño del botón. Las tres medidas son rectángulos del viewport sin transformar.
 */
export function computeMorph(panel: Rect, slot: Rect, target: Rect): Morph {
  const sx = target.width / panel.width
  const sy = target.height / panel.height
  const slotCx = slot.left + slot.width / 2 - panel.left
  const slotCy = slot.top + slot.height / 2 - panel.top
  return {
    sx,
    sy,
    tx: target.left + target.width / 2 - panel.left - sx * slotCx,
    ty: target.top + target.height / 2 - panel.top - sy * slotCy,
  }
}

export const easeInOutCubic = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2)
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const smooth = (v: number) => {
  const t = clamp01(v)
  return t * t * (3 - 2 * t)
}

export type MorphFrame = {
  offset: number
  /** `translate(...) scale(...)` del panel. */
  panel: string
  /** Escala inversa del orbe: `sx * counterX = 1` y `sy * counterY = 1` en cada fotograma. */
  orb: string
  counterX: number
  counterY: number
  bg: number
  content: number
  button: number
}

/**
 * Fotogramas clave de la CONTRACCIÓN (panel → orbe). La expansión usa los mismos fotogramas en orden inverso (`expand = true`):
 * así ambos sentidos tienen exactamente la misma geometría. Reparto: el contenido se desvanece al principio, el fondo del panel
 * después y el botón del orbe aparece al final (sin dos orbes: el orbe es siempre el mismo).
 */
export function morphFrames(m: Morph, expand = false): MorphFrame[] {
  const frames: MorphFrame[] = []
  for (let i = 0; i <= STEPS; i++) {
    const offset = i / STEPS
    const u = expand ? 1 - offset : offset // progreso «de contracción» en este fotograma
    const p = easeInOutCubic(u)
    const sx = Math.round((1 + (m.sx - 1) * p) * 1e5) / 1e5 // redondeado: la inversa se calcula sobre el valor realmente aplicado
    const sy = Math.round((1 + (m.sy - 1) * p) * 1e5) / 1e5
    const counterX = Math.round((1 / sx) * 1e5) / 1e5
    const counterY = Math.round((1 / sy) * 1e5) / 1e5
    frames.push({
      offset,
      panel: `translate(${(m.tx * p).toFixed(2)}px, ${(m.ty * p).toFixed(2)}px) scale(${sx.toFixed(5)}, ${sy.toFixed(5)})`,
      orb: `scale(${counterX.toFixed(5)}, ${counterY.toFixed(5)})`,
      counterX,
      counterY,
      bg: 1 - smooth(u / 0.88),
      content: 1 - smooth(u / 0.4),
      button: smooth((u - 0.58) / 0.4),
    })
  }
  return frames
}
