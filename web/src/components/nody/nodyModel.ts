/**
 * Modelo de Nody (mascota de Crowdflow): lógica PURA, sin React ni DOM, para poder probarla con `node --test`.
 * El motor (`nodyEngine.ts`) lee esto cada fotograma y escribe atributos SVG; React no se vuelve a renderizar por fotograma.
 */

export const NODY_STATES = ['idle', 'attention', 'listening', 'thinking', 'responding', 'joy', 'error'] as const
export type NodyState = (typeof NODY_STATES)[number]

export const NODY_STATE_LABELS: Record<NodyState, string> = {
  idle: 'Reposo',
  attention: 'Atención',
  listening: 'Escucha',
  thinking: 'Pensamiento',
  responding: 'Respuesta',
  joy: 'Alegría',
  error: 'Error',
}

/**
 * Pose de la cara y el cuerpo: todos los valores son números que el motor amortigua hacia el objetivo. Unidades del viewBox
 * (200 × 200). Los ojos son una forma cerrada con cuatro puntos: ancho medio `ew`, cima `et` (negativa = arriba) y base `eb`
 * (negativa = por encima del centro). Con `et < 0` y `eb < 0` el ojo es un arco feliz «^»; con `et > 0` y `eb > 0`, un arco «u».
 */
export type NodyPose = {
  ew: number
  et: number
  eb: number
  eyeGap: number
  mouthOpacity: number
  mouthCurve: number // -1 = triste, 1 = sonrisa amplia
  mouthOpen: number // 0 = línea, 1 = boca abierta
  tilt: number // grados
  bob: number // amplitud de la flotación
  glow: number // 0..1
  hands: number // 0..1: elevación de las manitas
  accent: number // 0..1: tinte de error en el borde y las burbujas
  waves: number // 0..1: ondas de escucha
  orbit: number // 0..1: partículas de pensamiento
  spark: number // 0..1: destellos de alegría
  bang: number // 0..1: signo de atención del error
  lookGain: number // cuánto sigue la mirada al cursor
  blinkable: number // 0..1: el parpadeo solo se ve con ojos abiertos
}

export const POSES: Record<NodyState, NodyPose> = {
  idle: { ew: 6.4, et: -9, eb: 1.6, eyeGap: 21, mouthOpacity: 0.85, mouthCurve: 0.55, mouthOpen: 0, tilt: 0, bob: 1.5, glow: 0.5, hands: 0, accent: 0, waves: 0, orbit: 0, spark: 0, bang: 0, lookGain: 1, blinkable: 1 },
  attention: { ew: 7, et: -10.5, eb: 8, eyeGap: 22.5, mouthOpacity: 0.7, mouthCurve: 0.2, mouthOpen: 0, tilt: 0, bob: 1.6, glow: 0.68, hands: 0.35, accent: 0, waves: 0, orbit: 0, spark: 0, bang: 0, lookGain: 1.35, blinkable: 1 },
  listening: { ew: 3.6, et: -11.5, eb: 11.5, eyeGap: 22, mouthOpacity: 0, mouthCurve: 0, mouthOpen: 0, tilt: 0, bob: 1.2, glow: 0.95, hands: 0.2, accent: 0, waves: 1, orbit: 0, spark: 0, bang: 0, lookGain: 0.15, blinkable: 0 },
  thinking: { ew: 6.4, et: 1.5, eb: 7, eyeGap: 21, mouthOpacity: 0.55, mouthCurve: 0, mouthOpen: 0, tilt: -4, bob: 1.8, glow: 0.62, hands: 0.15, accent: 0, waves: 0, orbit: 1, spark: 0, bang: 0, lookGain: 0.3, blinkable: 0 },
  responding: { ew: 6.8, et: -7.5, eb: -3, eyeGap: 21, mouthOpacity: 1, mouthCurve: 0.85, mouthOpen: 0.4, tilt: 0, bob: 2.6, glow: 0.82, hands: 0.55, accent: 0, waves: 0, orbit: 0, spark: 0, bang: 0, lookGain: 0.6, blinkable: 0 },
  joy: { ew: 7.6, et: -8.5, eb: -3.6, eyeGap: 22, mouthOpacity: 1, mouthCurve: 1, mouthOpen: 0.75, tilt: 3, bob: 4, glow: 1, hands: 1, accent: 0, waves: 0, orbit: 0, spark: 1, bang: 0, lookGain: 0.5, blinkable: 0 },
  error: { ew: 5.6, et: -8.5, eb: 8.5, eyeGap: 22, mouthOpacity: 0.85, mouthCurve: -0.65, mouthOpen: 0, tilt: 3, bob: 0.9, glow: 0.7, hands: 0.1, accent: 1, waves: 0, orbit: 0, spark: 0, bang: 1, lookGain: 0.7, blinkable: 1 },
}

export const POSE_KEYS = Object.keys(POSES.idle) as (keyof NodyPose)[]

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Amortiguación crítica (estilo `SmoothDamp`): estable con cualquier `dt`, sin rebote y con la velocidad conservada al cambiar de objetivo. */
export function smoothDamp(current: number, target: number, velocity: number, smoothTime: number, dt: number): [number, number] {
  const omega = 2 / Math.max(0.0001, smoothTime)
  const x = omega * dt
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
  const change = current - target
  const temp = (velocity + omega * change) * dt
  const nextVelocity = (velocity - omega * temp) * exp
  return [target + (change + temp) * exp, nextVelocity]
}

/** Muelle subamortiguado para el «rebote» de alegría y de aparición. Subpasos: estable aunque un fotograma tarde. */
export function springStep(x: number, v: number, target: number, stiffness: number, damping: number, dt: number): [number, number] {
  let px = x
  let pv = v
  const steps = Math.max(1, Math.ceil(dt / (1 / 120)))
  const h = dt / steps
  for (let i = 0; i < steps; i++) {
    pv += (-stiffness * (px - target) - damping * pv) * h
    px += pv * h
  }
  return [px, pv]
}

/** Parpadeo natural: intervalos irregulares de 2,4 a 6,2 s y, a veces, uno doble. Devuelve cuánto está cerrado (0..1). */
export type BlinkClock = { next: number; start: number | null; double: boolean }
const BLINK_CLOSE_S = 0.07
const BLINK_OPEN_S = 0.13

export function newBlinkClock(now: number, random: () => number = Math.random): BlinkClock {
  return { next: now + 1.2 + random() * 2, start: null, double: false }
}

export function blinkAmount(clock: BlinkClock, now: number, random: () => number = Math.random): number {
  if (clock.start === null) {
    if (now < clock.next) return 0
    clock.start = now
    clock.double = random() < 0.18
  }
  const t = now - clock.start
  const total = BLINK_CLOSE_S + BLINK_OPEN_S
  if (t >= total) {
    if (clock.double) {
      clock.double = false
      clock.start = now
      return 0
    }
    clock.start = null
    clock.next = now + 2.4 + random() * 3.8
    return 0
  }
  return t < BLINK_CLOSE_S ? t / BLINK_CLOSE_S : 1 - (t - BLINK_CLOSE_S) / BLINK_OPEN_S
}

const K = 0.5523

/** Ojo como curva cerrada de cuatro puntos (ver `NodyPose`). `blink` 0..1 aplana la forma hacia una línea. */
export function eyePath(cx: number, cy: number, ew: number, et: number, eb: number, blink = 0): string {
  const flat = 1 - clamp(blink, 0, 1)
  const t = et * flat
  const b = eb * flat
  const w = Math.max(0.6, ew)
  const f = (n: number) => (Math.round(n * 100) / 100).toString()
  return (
    `M${f(cx - w)} ${f(cy)}` +
    `C${f(cx - w)} ${f(cy + t * K)} ${f(cx - w * K)} ${f(cy + t)} ${f(cx)} ${f(cy + t)}` +
    `C${f(cx + w * K)} ${f(cy + t)} ${f(cx + w)} ${f(cy + t * K)} ${f(cx + w)} ${f(cy)}` +
    `C${f(cx + w)} ${f(cy + b * K)} ${f(cx + w * K)} ${f(cy + b)} ${f(cx)} ${f(cy + b)}` +
    `C${f(cx - w * K)} ${f(cy + b)} ${f(cx - w)} ${f(cy + b * K)} ${f(cx - w)} ${f(cy)}Z`
  )
}

/** Boca: arco con curvatura (sonrisa/tristeza) y, si `open > 0`, un labio inferior que la abre. */
export function mouthPath(cx: number, cy: number, curve: number, open: number): string {
  const w = 9 + Math.max(0, curve) * 2.5
  const sag = curve * 6.5
  const drop = open * 9
  const f = (n: number) => (Math.round(n * 100) / 100).toString()
  if (open < 0.04) return `M${f(cx - w)} ${f(cy)}Q${f(cx)} ${f(cy + sag * 1.9)} ${f(cx + w)} ${f(cy)}`
  return (
    `M${f(cx - w)} ${f(cy)}Q${f(cx)} ${f(cy + sag * 1.4)} ${f(cx + w)} ${f(cy)}` +
    `Q${f(cx)} ${f(cy + sag * 1.4 + drop * 1.9)} ${f(cx - w)} ${f(cy)}Z`
  )
}

/** Cursor → dirección de la mirada, normalizada a -1..1 respecto al centro de Nody (con zona muerta pequeña y saturación suave). */
export function lookFromPointer(px: number, py: number, rect: { left: number; top: number; width: number; height: number }): { x: number; y: number } {
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  const reach = Math.max(220, rect.width * 3)
  const sat = (d: number) => Math.tanh(d / reach)
  return { x: sat(px - cx), y: sat(py - cy) }
}

/** Transición de estado: se conserva todo lo demás (la mirada, el parpadeo y las velocidades) para no dar saltos. */
export function targetPose(state: NodyState, reduced: boolean): NodyPose {
  const pose = POSES[state]
  return reduced ? { ...pose, bob: 0 } : pose
}
