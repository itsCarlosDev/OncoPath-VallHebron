import { useEffect, useRef, type RefObject } from 'react'

type Props = {
  /** Intensidad normalizada 0..1. Se lee en cada fotograma: puede venir del micrófono o de un audio de salida. */
  levelRef: RefObject<number>
  /** Enciende/apaga el efecto. Al apagarse se desvanece y el bucle de dibujo se detiene. */
  active: boolean
  /** Activación pendiente (p. ej. esperando el permiso del micrófono): luz tenue, sin aparentar que ya escucha. */
  arming?: boolean
}

type RGB = [number, number, number]

// Paleta fría sobre el fondo azul oscuro de Liquid Intelligence: azul profundo de base, cian y turquesa como
// acentos reactivos. Sin tonos cálidos.
const BLUE: RGB = [60, 112, 255]
const CYAN: RGB = [56, 214, 246]
const TURQUOISE: RGB = [64, 224, 200]

const FPS = 30
const REDUCED_FPS = 15
/** El efecto es difuso por naturaleza: se calcula a baja resolución y el navegador lo amplía suavemente. */
const BUFFER_SCALE = 0.3
const ARMING_FADE = 0.4
const FADE_IN = 0.12 // aparece en ~0,5 s: respuesta casi inmediata al pulsar
const FADE_OUT = 0.05 // se apaga en ~1,5 s

/**
 * Energía que recorre el marco. Cada onda da un número ENTERO de ciclos alrededor del perímetro (por eso es continua
 * en las esquinas) y viaja a su propia velocidad: la suma forma lóbulos anchos que fluyen, no focos independientes.
 */
const WAVES = [
  { cycles: 2, speed: 0.05, phase: 0.4 }, // intensidad: lóbulos muy anchos
  { cycles: 3, speed: -0.07, phase: 2.3 }, // color cian y profundidad
  { cycles: 5, speed: 0.1, phase: 4.1 }, // acento turquesa
]

// Reposo: halo frío visible y discreto. La voz lo intensifica, lo hace más profundo, más ondulado y más rápido.
const REST_INTENSITY = 0.36
const VOICE_INTENSITY = 0.6
const REST_DEPTH = 0.1 // fracción del lado menor
const VOICE_DEPTH = 0.1
const FALLOFF = 3.4 // más alto = luz más pegada al borde
const SOFT_CLIP = 0.55 // I / (I + k): satura con suavidad en vez de recortar
const MAX_ALPHA = 0.88
const TAU = Math.PI * 2

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * Luz ambiental difusa alrededor del viewport. Canvas 2D de baja resolución en una capa fija `pointer-events:none`.
 * Se calcula un campo continuo (no focos): por cada punto cercano a un borde se suma la contribución de ese borde,
 * con una caída suave hacia el interior que modulan ondas viajeras definidas sobre el perímetro completo.
 */
export function VoiceEdgeVisualizer({ levelRef, active, arming = false }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const activeRef = useRef(active)
  const armingRef = useRef(arming)
  const kickRef = useRef<() => void>(undefined)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let raf = 0
    let lastMs = 0
    let lastT = 0
    let fade = 0
    let level = 0
    let drift = 0 // fase acumulada de las ondas: la voz acelera su avance
    let image: ImageData | null = null
    // Perfiles a lo largo del perímetro (un valor por píxel del búfer): evitan recalcular ondas por píxel.
    let inten = new Float32Array(0)
    let depth = new Float32Array(0)
    let colR = new Float32Array(0)
    let colG = new Float32Array(0)
    let colB = new Float32Array(0)

    const resize = () => {
      const w = Math.max(1, Math.round(canvas.clientWidth * BUFFER_SCALE))
      const h = Math.max(1, Math.round(canvas.clientHeight * BUFFER_SCALE))
      canvas.width = w
      canvas.height = h
      image = ctx.createImageData(w, h)
      const perimeter = 2 * (w + h)
      inten = new Float32Array(perimeter)
      depth = new Float32Array(perimeter)
      colR = new Float32Array(perimeter)
      colG = new Float32Array(perimeter)
      colB = new Float32Array(perimeter)
    }

    const render = (t: number) => {
      const reduced = motion.matches
      const dt = Math.min(0.1, Math.max(0, t - lastT))
      lastT = t
      const target = activeRef.current ? 1 : armingRef.current ? ARMING_FADE : 0
      fade = reduced ? target : fade + (target - fade) * (target > fade ? FADE_IN : FADE_OUT)
      const input = Math.min(1, Math.max(0, levelRef.current ?? 0))
      level += (input - level) * 0.18
      if (fade < 0.004 || !image) {
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        return
      }
      if (!reduced) drift += dt * (1 + 7 * level) // lento en reposo, más enérgico al hablar

      const W = canvas.width
      const H = canvas.height
      const P = 2 * (W + H)
      const minSide = Math.min(W, H)
      const breath = reduced ? 1 : 1 + (0.05 + 0.08 * level) * Math.sin(t * 0.97)
      const baseDepth = minSide * (REST_DEPTH + VOICE_DEPTH * level) * breath
      const maxDepth = Math.ceil(baseDepth * 1.3)
      const base = fade * (REST_INTENSITY + VOICE_INTENSITY * Math.pow(level, 0.85))
      const amp = 0.3 + 0.55 * level // profundidad de la ondulación: suave en reposo, marcada al hablar

      for (let s = 0; s < P; s++) {
        const u = s / P
        const w0 = 0.5 + 0.5 * Math.sin(TAU * (WAVES[0].cycles * u - WAVES[0].speed * drift) + WAVES[0].phase)
        const w1 = 0.5 + 0.5 * Math.sin(TAU * (WAVES[1].cycles * u - WAVES[1].speed * drift) + WAVES[1].phase)
        const w2 = 0.5 + 0.5 * Math.sin(TAU * (WAVES[2].cycles * u - WAVES[2].speed * drift) + WAVES[2].phase)
        inten[s] = base * (1 - amp + 2 * amp * w0)
        depth[s] = baseDepth * (0.75 + 0.5 * w1)
        const cyan = smoothstep(0.3, 0.85, w1) * (0.4 + 0.6 * level)
        const turq = smoothstep(0.65, 1, w2) * (0.15 + 0.6 * level)
        colR[s] = BLUE[0] + (CYAN[0] - BLUE[0]) * cyan + (TURQUOISE[0] - CYAN[0]) * turq * cyan
        colG[s] = BLUE[1] + (CYAN[1] - BLUE[1]) * cyan + (TURQUOISE[1] - CYAN[1]) * turq * cyan
        colB[s] = BLUE[2] + (CYAN[2] - BLUE[2]) * cyan + (TURQUOISE[2] - CYAN[2]) * turq * cyan
      }

      const data = image.data
      data.fill(0)
      for (let y = 0; y < H; y++) {
        const dTop = y
        const dBottom = H - 1 - y
        const rowInBand = Math.min(dTop, dBottom) < maxDepth
        for (let x = 0; x < W; x++) {
          if (!rowInBand && x >= maxDepth && x < W - maxDepth) {
            x = W - maxDepth - 1 // salta el centro de la fila: no hay luz allí
            continue
          }
          const dLeft = x
          const dRight = W - 1 - x
          let sum = 0
          let r = 0
          let g = 0
          let b = 0
          // Cada borde aporta con su caída suave; las esquinas reciben dos aportes y se funden sin cortes.
          for (let e = 0; e < 4; e++) {
            const d = e === 0 ? dTop : e === 1 ? dRight : e === 2 ? dBottom : dLeft
            if (d >= maxDepth) continue
            const s = e === 0 ? x : e === 1 ? W + y : e === 2 ? W + H + (W - 1 - x) : 2 * W + H + (H - 1 - y)
            const k = d / depth[s]
            if (k >= 1) continue
            // Cola exponencial (luz que se difunde desde fuera del marco) que se apaga sin escalón: sin contorno visible.
            const f = Math.exp(-FALLOFF * k) * (1 - smoothstep(0.55, 1, k))
            const wgt = f * inten[s]
            sum += wgt
            r += wgt * colR[s]
            g += wgt * colG[s]
            b += wgt * colB[s]
          }
          if (sum <= 0.002) continue
          const i = (y * W + x) * 4
          data[i] = r / sum
          data[i + 1] = g / sum
          data[i + 2] = b / sum
          data[i + 3] = Math.min(MAX_ALPHA, sum / (sum + SOFT_CLIP)) * 255
        }
      }
      ctx.putImageData(image, 0, 0)
    }

    const loop = (ms: number) => {
      raf = 0
      if (document.hidden) return
      if (ms - lastMs >= 1000 / (motion.matches ? REDUCED_FPS : FPS) - 3) {
        lastMs = ms
        render(ms / 1000)
      }
      if (activeRef.current || armingRef.current || fade >= 0.004) raf = requestAnimationFrame(loop)
    }
    const kick = () => {
      if (!raf && !document.hidden) raf = requestAnimationFrame(loop)
    }
    kickRef.current = kick

    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    document.addEventListener('visibilitychange', kick)
    if (activeRef.current || armingRef.current) kick()

    return () => {
      cancelAnimationFrame(raf)
      kickRef.current = undefined
      ro.disconnect()
      document.removeEventListener('visibilitychange', kick)
      canvas.width = 0 // libera el buffer
      image = null
    }
  }, [levelRef])

  useEffect(() => {
    activeRef.current = active
    armingRef.current = arming
    if (active || arming) kickRef.current?.()
  }, [active, arming])

  return <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none fixed inset-0 z-20 h-full w-full mix-blend-screen" />
}
