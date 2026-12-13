/**
 * Estimador de intensidad de voz a partir de valores RMS (0..1, uno por fotograma de análisis a ~30 Hz).
 * Función pura, sin navegador: se puede probar con señales sintéticas.
 *
 * Separa tres responsabilidades que antes estaban mezcladas en un único suelo de ruido adaptativo:
 *  1. Ruido de fondo: solo se aprende cuando NO hay voz. Mientras hay actividad el suelo está congelado, así
 *     que el habla sostenida nunca se «absorbe» como ruido de fondo (era la causa de que las ondas se apagaran).
 *  2. Detección de actividad: umbral relativo al suelo con histéresis (entrar alto, salir bajo).
 *  3. Intensidad: decibelios por encima del suelo, mapeados a 0..1. Es relativa al micrófono (la ganancia se
 *     cancela en el cociente), no una medida absoluta en dB SPL. Sin referencia de «pico»: voz más fuerte
 *     siempre da más intensidad que voz normal.
 */

export type LevelEstimate = {
  rms: number
  /** Suelo de ruido estimado. */
  floor: number
  /** Hay voz (o un sonido claramente por encima del suelo). */
  active: boolean
  /** Intensidad instantánea 0..1 antes de suavizar. */
  target: number
  /** Intensidad suavizada 0..1: la que consume el visualizador. */
  level: number
}

const FPS = 30
const FLOOR_MIN = 0.002
/** Un suelo mayor que esto indicaría que se ha aprendido voz como ruido: se limita. */
const FLOOR_MAX = 0.03
const FLOOR_INIT = 0.01
/** Entrar en actividad: 2,2× el suelo (+ margen); salir: 1,6× (+ margen). */
const ENTER = { gain: 2.2, margin: 0.004 }
const EXIT = { gain: 1.6, margin: 0.003 }
/** Por debajo de esto (dB sobre el suelo) no hay intensidad; el rango útil son los siguientes DB_RANGE dB. */
const DB_START = 6
const DB_RANGE = 30
/** Retención de pico de ~⅓ s: puentea los huecos entre sílabas para que las ondas no «tiemblen». */
const HOLD_DECAY_PER_FRAME = 0.03
const ATTACK = 0.5
const RELEASE = 0.1
/**
 * Si algo (p. ej. un ventilador) mantiene la señal «activa» durante mucho tiempo sin una sola pausa, se deja
 * que el suelo suba muy despacio hacia ella para no quedar bloqueado para siempre.
 */
const STUCK_ACTIVE_FRAMES = 120 * FPS
const STUCK_FLOOR_RATE = 0.002
/**
 * El suelo solo puede SUBIR tras ~1,5 s seguidos sin actividad. Los valles entre sílabas duran menos de 0,5 s y
 * quedan por debajo del umbral de salida: sin esta espera el suelo los aprendía como ruido y subía ~2× en un
 * minuto de habla continua, apagando la reacción. Bajar el suelo (señal más silenciosa) sigue siendo inmediato.
 */
const FLOOR_RISE_HANGOVER_FRAMES = Math.round(1.5 * FPS)

export function createLevelEstimator() {
  let floor = FLOOR_INIT
  let active = false
  let activeFrames = 0
  let quietFrames = 0
  let hold = 0
  let level = 0
  const out: LevelEstimate = { rms: 0, floor, active, target: 0, level }

  return {
    update(rms: number): LevelEstimate {
      const enter = floor * ENTER.gain + ENTER.margin
      const exit = floor * EXIT.gain + EXIT.margin
      active = active ? rms > exit : rms > enter
      activeFrames = active ? activeFrames + 1 : 0
      quietFrames = active ? 0 : quietFrames + 1

      if (!active) {
        // Silencio: el suelo baja deprisa y sube con calma, y solo sube si el silencio ya dura (ver arriba).
        if (rms < floor) floor += (rms - floor) * 0.15
        else if (quietFrames > FLOOR_RISE_HANGOVER_FRAMES) floor += (rms - floor) * 0.02
      } else if (activeFrames > STUCK_ACTIVE_FRAMES) {
        floor += (rms - floor) * STUCK_FLOOR_RATE
      }
      floor = Math.min(FLOOR_MAX, Math.max(FLOOR_MIN, floor))

      const db = 20 * Math.log10(Math.max(rms, 1e-5) / floor)
      const target = active ? Math.min(1, Math.max(0, (db - DB_START) / DB_RANGE)) : 0
      hold = Math.max(target, hold - HOLD_DECAY_PER_FRAME)
      level += (hold - level) * (hold > level ? ATTACK : RELEASE)

      out.rms = rms
      out.floor = floor
      out.active = active
      out.target = target
      out.level = level
      return out
    },
  }
}
