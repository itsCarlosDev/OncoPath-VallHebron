import {
  blinkAmount,
  clamp,
  lookFromPointer,
  newBlinkClock,
  POSE_KEYS,
  smoothDamp,
  springStep,
  targetPose,
} from './nodyModel.ts'
import type { NodyPose, NodyState } from './nodyModel.ts'

/**
 * Bucle de movimiento de Nody, común a todos los renderizadores (SVG y Canvas): amortigua la pose hacia el estado, mueve la
 * mirada, parpadea y avanza las fases, TODO con tiempo real (`dt` acotado), y entrega a `draw` un fotograma con los números ya
 * resueltos. El bucle no sabe dibujar. Se detiene con la pestaña oculta, fuera de pantalla y, con `prefers-reduced-motion`, en
 * cuanto la pose se asienta. React no interviene por fotograma.
 */

export type NodyLook = 'cursor' | { x: number; y: number } | null

export type NodyFrame = {
  pose: NodyPose
  state: NodyState
  reduced: boolean
  /** Mirada ya ponderada por `pose.lookGain` (-1..1 aprox.). */
  lx: number
  ly: number
  /** Nivel REAL del micrófono suavizado (solo en escucha), 0..1. */
  lvl: number
  bobY: number
  breath: number
  sx: number
  sy: number
  tilt: number
  /** Cuánto está cerrado el ojo por el parpadeo (0..1), ya ponderado por `pose.blinkable`. */
  blink: number
  /** Apertura de los ojos (0 = cerrados, 1 = abiertos): para el saludo de entrada. */
  eyeOpen: number
  pop: number
  clock: number
  phaseOrbit: number
  phaseSpark: number
  phaseDrift: number
}

export type NodyLoopOptions = {
  /** Elemento observado (visibilidad en pantalla) y referencia para la mirada. */
  element: Element
  state: NodyState
  reduced: boolean
  /** Nivel REAL del micrófono (0..1), leído en cada fotograma. Sin él, la escucha no se anima con ningún nivel inventado. */
  levelRef?: { current: number }
  /** `cursor` sigue el puntero; `{x,y}` fija la mirada (-1..1); `null` = solo micro-movimientos propios. */
  look: NodyLook
  /** Tras el primer fotograma real (relevo póster → vivo). */
  onFirstFrame?: () => void
  /** Apertura inicial de los ojos (por defecto, abiertos). */
  eyeOpen?: number
  /** Ajustes de pose por estado propios de un renderizador (p. ej. el Hero pinta ojos en arco también en reposo). */
  poseOverrides?: Partial<Record<NodyState, Partial<NodyPose>>>
  /** Tope de fotogramas por segundo (p. ej. 30 en reposo en el dock). El movimiento sigue siendo por tiempo real: solo se dibuja menos. */
  maxFps?: number
}

const SMOOTH: Partial<Record<keyof NodyPose, number>> = { glow: 0.35, accent: 0.3, bob: 0.4, waves: 0.18, orbit: 0.25, spark: 0.2, bang: 0.12, tilt: 0.22 }
export const POP_KICK: Partial<Record<NodyState, number>> = { joy: 5.5, attention: 2.2, error: -2.6, responding: 1.2 }
/** Anticipación: antes del impulso, un breve encogimiento (negativo = agacharse) que dura `ANTICIPATION_S`; solo en los estados con impulso hacia arriba. */
export const ANTICIPATION: Partial<Record<NodyState, number>> = { joy: -2.4, attention: -0.9 }
const ANTICIPATION_S = 0.09

// El puntero es global: una sola escucha compartida por todas las instancias.
const pointer = { x: 0, y: 0, at: -Infinity, listeners: 0 }
const onPointer = (e: PointerEvent) => {
  pointer.x = e.clientX
  pointer.y = e.clientY
  pointer.at = performance.now()
}
function trackPointer(on: boolean) {
  if (typeof window === 'undefined') return
  if (on && pointer.listeners++ === 0) window.addEventListener('pointermove', onPointer, { passive: true })
  if (!on && --pointer.listeners === 0) window.removeEventListener('pointermove', onPointer)
}

export function createNodyLoop(options: NodyLoopOptions, draw: (frame: NodyFrame) => void) {
  const { element } = options
  let state = options.state
  let reduced = options.reduced
  let look = options.look
  const resolve = (s: NodyState, r: boolean): NodyPose => ({ ...targetPose(s, r), ...options.poseOverrides?.[s] })
  const pose: NodyPose = { ...resolve(state, reduced) }
  const vel: Record<string, number> = {}
  for (const k of POSE_KEYS) vel[k] = 0
  let target: NodyPose = resolve(state, reduced)
  const lookCur = { x: 0, y: 0, vx: 0, vy: 0 }
  const saccade = { x: 0, y: 0, nextAt: 0 }
  let level = 0
  let pop = 0
  let popV = 0
  // Impulso diferido (anticipación): se aplica por reloj del bucle, sin temporizadores que puedan quedar abandonados.
  let pendingKick: { at: number; amount: number } | null = null
  let eyeOpen = options.eyeOpen ?? 1
  let eyeOpenV = 0
  let eyeOpenTarget = options.eyeOpen ?? 1
  let phaseBob = Math.random() * 6.28
  let phaseBreath = Math.random() * 6.28
  let phaseDrift = Math.random() * 6.28
  let phaseOrbit = 0
  let phaseSpark = 0
  const blink = newBlinkClock(0)
  let clock = 0
  let last = 0
  let raf = 0
  let running = false
  let visible = true
  let inView = true
  let destroyed = false
  let settledFrames = 0
  let firstDone = false
  let maxFps = options.maxFps ?? 0
  let lastFrameAt = -Infinity

  function buildFrame(): NodyFrame {
    const lvl = state === 'listening' ? level : 0
    return {
      pose,
      state,
      reduced,
      lx: lookCur.x * pose.lookGain,
      ly: lookCur.y * pose.lookGain,
      lvl,
      bobY: reduced ? 0 : Math.sin(phaseBob) * pose.bob,
      breath: reduced ? 0 : Math.sin(phaseBreath) * 0.012,
      sx: 1 - (reduced ? 0 : Math.sin(phaseBreath) * 0.012) * 0.5 - pop * 0.05,
      sy: 1 + (reduced ? 0 : Math.sin(phaseBreath) * 0.012) + pop * 0.06,
      tilt: pose.tilt + lookCur.x * 4 * Math.min(1, pose.lookGain) + (reduced ? 0 : Math.sin(phaseDrift) * 0.8),
      blink: pose.blinkable > 0.01 && !reduced ? blinkAmount(blink, clock) * pose.blinkable : 0,
      eyeOpen,
      pop,
      clock,
      phaseOrbit,
      phaseSpark,
      phaseDrift,
    }
  }

  function frame(now: number) {
    raf = 0
    if (destroyed || !running) return
    // Tope de fotogramas: se salta el dibujo (no el tiempo: `last` solo avanza al dibujar, así `dt` sigue siendo el real).
    if (maxFps > 0 && now - lastFrameAt < 1000 / maxFps - 2) {
      schedule()
      return
    }
    lastFrameAt = now
    const t = now / 1000
    const dt = clamp(t - last, 0.001, 0.05) // acotado: una pestaña que vuelve no «salta»
    last = t
    clock += dt

    // Poses: cada número se amortigua hacia su objetivo (velocidad conservada al cambiar de estado a mitad de transición).
    let moving = 0
    for (const k of POSE_KEYS) {
      const [x, v] = smoothDamp(pose[k], target[k], vel[k], SMOOTH[k] ?? 0.15, dt)
      pose[k] = x
      vel[k] = v
      moving += Math.abs(x - target[k]) + Math.abs(v) * 0.05
    }
    if (pendingKick && clock >= pendingKick.at) {
      popV += pendingKick.amount
      pendingKick = null
    }
    ;[pop, popV] = springStep(pop, popV, 0, 170, 11, dt)
    ;[eyeOpen, eyeOpenV] = smoothDamp(eyeOpen, eyeOpenTarget, eyeOpenV, 0.16, dt)
    moving += Math.abs(eyeOpen - eyeOpenTarget) + Math.abs(eyeOpenV) * 0.05

    // Mirada
    let want = { x: 0, y: 0 }
    if (reduced) {
      // Movimiento reducido: la mirada no sigue el puntero ni se mueve sola; la pose se asienta y el bucle se detiene.
    } else if (look === 'cursor') {
      if (performance.now() - pointer.at < 5000) want = lookFromPointer(pointer.x, pointer.y, element.getBoundingClientRect())
      else want = idleSaccade(clock)
    } else if (look) want = look
    else want = idleSaccade(clock)
    ;[lookCur.x, lookCur.vx] = smoothDamp(lookCur.x, want.x, lookCur.vx, 0.16, dt)
    ;[lookCur.y, lookCur.vy] = smoothDamp(lookCur.y, want.y, lookCur.vy, 0.16, dt)
    moving += Math.abs(lookCur.x - want.x) + Math.abs(lookCur.y - want.y) + Math.abs(popV) * 0.02 + Math.abs(pop) + (pendingKick ? 1 : 0)

    // Nivel real del micrófono: ataque rápido, caída lenta.
    const raw = state === 'listening' ? clamp(options.levelRef?.current ?? 0, 0, 1) : 0
    level += (raw - level) * (1 - Math.exp(-dt / (raw > level ? 0.05 : 0.2)))
    moving += level

    if (!reduced) {
      phaseBob += dt * 2 * Math.PI * (0.32 + pose.bob * 0.035)
      phaseBreath += dt * 2 * Math.PI * 0.24
      phaseDrift += dt * 0.6
      phaseOrbit += dt * 2.2 * pose.orbit
      phaseSpark += dt * 5 * pose.spark
    }
    draw(buildFrame())
    if (!firstDone) {
      firstDone = true
      options.onFirstFrame?.()
    }

    // Con movimiento reducido, en cuanto todo está quieto se detiene el bucle (se reactiva al cambiar algo).
    if (reduced) {
      settledFrames = moving < 0.002 ? settledFrames + 1 : 0
      if (settledFrames > 3) {
        running = false
        return
      }
    }
    schedule()
  }

  function idleSaccade(now: number) {
    if (now > saccade.nextAt) {
      // Reposo tranquilo: la mirada se desplaza poco y se queda un buen rato en cada sitio.
      saccade.x = (Math.random() - 0.5) * 0.55
      saccade.y = (Math.random() - 0.5) * 0.3
      saccade.nextAt = now + 2.4 + Math.random() * 3.6
    }
    return saccade
  }

  function schedule() {
    if (!raf && running && !destroyed) raf = requestAnimationFrame(frame)
  }

  function wake() {
    if (destroyed || !visible || !inView) return
    settledFrames = 0
    if (!running) {
      running = true
      last = performance.now() / 1000
    }
    schedule()
  }

  function onVisibility() {
    visible = !document.hidden
    if (!visible) {
      running = false
      if (raf) cancelAnimationFrame(raf)
      raf = 0
    } else wake()
  }

  const observer =
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((entries) => {
          inView = entries.some((e) => e.isIntersecting)
          if (!inView) {
            running = false
            if (raf) cancelAnimationFrame(raf)
            raf = 0
          } else wake()
        })
      : null
  observer?.observe(element)
  document.addEventListener('visibilitychange', onVisibility)
  if (look === 'cursor') trackPointer(true)
  visible = !document.hidden
  draw(buildFrame())
  wake()

  return {
    setState(next: NodyState) {
      if (next === state) return
      state = next
      target = resolve(next, reduced)
      const kick = POP_KICK[next] ?? 0
      const dip = ANTICIPATION[next]
      if (dip && !reduced) {
        popV += dip // se agacha un instante…
        pendingKick = { at: clock + ANTICIPATION_S, amount: kick - dip * 0.4 } // …y salta (la mitad del encogimiento se devuelve)
      } else {
        pendingKick = null
        popV += kick
      }
      wake()
    },
    setReduced(value: boolean) {
      if (value === reduced) return
      reduced = value
      target = resolve(state, reduced)
      wake()
    },
    setLook(next: NodyLook) {
      if ((look === 'cursor') !== (next === 'cursor')) trackPointer(next === 'cursor')
      look = next
      wake()
    },
    /** Cambia el tope de fotogramas (0 = sin tope), p. ej. durante la transición del dock. */
    setMaxFps(value: number) {
      maxFps = Math.max(0, value)
    },
    /** Fuerza un redibujado aunque el bucle esté parado (p. ej. tras redimensionar el lienzo con movimiento reducido). */
    redraw() {
      wake()
    },
    /** Abre (1) o cierra (0) los ojos con suavidad. */
    setEyeOpen(value: number) {
      eyeOpenTarget = clamp(value, 0, 1)
      wake()
    },
    /** Rebote puntual (saludo). */
    kick(amount: number) {
      popV += amount
      wake()
    },
    /** Parpadea ya (el laboratorio lo usa para enseñarlo). */
    blinkNow() {
      blink.next = 0
      blink.start = null
      wake()
    },
    destroy() {
      destroyed = true
      running = false
      if (raf) cancelAnimationFrame(raf)
      observer?.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      if (look === 'cursor') trackPointer(false)
    },
  }
}

export type NodyLoop = ReturnType<typeof createNodyLoop>
