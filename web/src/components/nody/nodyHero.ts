import { clamp, eyePath, lerp, mouthPath } from './nodyModel.ts'
import { createNodyLoop } from './nodyLoop.ts'
import type { NodyFrame, NodyLook } from './nodyLoop.ts'
import type { NodyPose, NodyState } from './nodyModel.ts'

/**
 * Escritor Canvas 2D de NodyHero (T-036): compone las capas del arte aprobado (variante A, `assets/nody/a-clean-water`) y dibuja
 * encima, en vectorial, los ojos y la boca, que reaccionan a los estados. Usa el mismo bucle de movimiento que el resto de Nody
 * (`nodyLoop.ts`), así que comparte poses, muelles, parpadeo y mirada. Coordenadas de diseño: 200 × 200 (igual que el SVG).
 *
 * El cuerpo se inclina y se comprime; la cara NO se deforma como el cuerpo (los ojos solo se desplazan al mirar); los lóbulos tienen
 * movimiento secundario; los reflejos se mueven menos y a contrapelo del cuerpo (profundidad acuosa).
 */

export type HeroPack = Record<'body' | 'specular' | 'front-glass' | 'lobe-left' | 'lobe-right', CanvasImageSource>

export type HeroEngineOptions = {
  canvas: HTMLCanvasElement
  pack: HeroPack
  state: NodyState
  reduced: boolean
  look: NodyLook
  levelRef?: { current: number }
  /** Apertura inicial de los ojos (0 = cerrados): el saludo de entrada los abre. */
  eyeOpen?: number
  /** Escala del personaje dentro del lienzo (1 = como el arte; menos deja margen para ondas y lóbulos en un contenedor circular pequeño). */
  fit?: number
  /** Centra la silueta del personaje (su caja está algo por debajo del centro del lienzo) en lugar de respetar la posición del arte. */
  center?: boolean
  maxFps?: number
  onFirstFrame?: () => void
}

/** Ojos del arte: arco feliz «∩» (en el modelo, el reposo es una media luna con parpadeo; aquí es el arco del diseño aprobado). */
/**
 * Geometría ajustada A LA MEDIA LUNA DEL ARTE (la del póster): se rasterizó la media luna exacta del generador (elipse menos elipse
 * desplazada) y se buscó la forma vectorial + trazo redondeado que más se le parece. Con el modelo anterior (sin trazo, puntas
 * afiladas, más fina) el solape era del 74,7 %; con estos valores, del 90,1 %. De ahí que antes los ojos del Hero «vivo» parecieran
 * otros más finos y serios que los del póster. Los ojos de alegría y respuesta son la misma forma, algo más grande, y las bocas más cerradas.
 */
export const HERO_POSE_OVERRIDES: Partial<Record<NodyState, Partial<NodyPose>>> = {
  // Reposo y respuesta: ojos felices «∩» y sonrisa pequeña (la ilustración original los dibuja igual).
  idle: { ew: 5.83, et: -6.39, eb: -3.89, eyeGap: 20, blinkable: 0.45, mouthCurve: 0.55, bob: 1.2 },
  responding: { ew: 5.9, et: -6.4, eb: -3.9, eyeGap: 20, mouthOpen: 0, mouthCurve: 0.7 },
  // Alegría: los mismos ojos «∩», algo más grandes, y una sonrisa abierta en «D»; destellos más discretos que en el modelo base.
  joy: { ew: 6.1, et: -6.7, eb: -4, eyeGap: 20.4, mouthOpen: 0.5, mouthCurve: 0.9, spark: 0.7, hands: 0.8, bob: 3, tilt: 1.5 },
  // Atención («Curioso»): aros luminosos redondos y pequeños (no óvalos altos, que inquietan), sonrisa suave y la cabeza algo ladeada.
  attention: { ew: 3.4, et: -5.4, eb: 5.4, eyeGap: 20.5, mouthOpacity: 0.85, mouthCurve: 0.55, hands: 0.25, tilt: 2.2 },
  // Escucha: dos barras verticales redondeadas (las de la ilustración), sonrisa pequeña y ondas a los lados que siguen el nivel real.
  listening: { ew: 1.4, et: -6.6, eb: 6.6, eyeGap: 20, mouthOpacity: 0.7, mouthCurve: 0.45, lookGain: 0.2 },
  // Pensamiento: los ojos felices al revés, «∪» finos (la ilustración: «u u»), con una sonrisita; concentrado, no triste ni dormido.
  thinking: { ew: 4.9, et: 4.9, eb: 6.5, eyeGap: 20, mouthOpacity: 0.75, mouthCurve: 0.3, tilt: -3 },
  // Error: desconcierto amistoso, como «Sorprendido» de la ilustración: aros redondos y boca pequeña en «o»; sin ceño ni boca triste.
  error: { ew: 3.7, et: -5.7, eb: 5.7, eyeGap: 20.5, mouthOpacity: 0.85, mouthCurve: 0, mouthOpen: 0.45, tilt: 2 },
}
/** Grosor del trazo redondeado de los ojos y de la sonrisa, en unidades de diseño (de 200): los de la sonrisa igualan al póster. */
const EYE_STROKE = 3.6
const RING_STROKE = 3
const MOUTH_STROKE = 2.4
const FACE_SCALE = 1.8
const GAP_SCALE = 1.24
const EYE_COLOR = [230, 251, 255] as const
const EYE_ERROR = [255, 212, 222] as const

const rgbCss = (a: readonly number[], b: readonly number[], t: number) => `rgb(${a.map((v, i) => Math.round(lerp(v, b[i], t))).join(',')})`

/**
 * Boca del Hero: la sonrisa de línea (reposo, escucha, respuesta…) y, cuando se abre, una forma cerrada que va de la «D» de la alegría
 * a la «o» del desconcierto según la curvatura. Las dos formas usan los mismos cuatro puntos que los ojos, así que entre «línea → D → o»
 * todo se interpola sin saltos de topología: `bowlMix` mezcla (por opacidad) la línea con la forma abierta en lugar de cambiar de golpe.
 */
export function heroMouthShape(curve: number, open: number): { arc: string; bowl: string; bowlMix: number } {
  const o = clamp(open, 0, 1)
  const round = 1 - sat(curve / 0.5) // 1 = «o», 0 = «D»
  const hh = 3.2 + o * 3.2 // «o»: semialtura
  const w = lerp(7 + o * 3, 4.2 + o * 1.6, round)
  const top = lerp(1.4, -hh, round)
  const bottom = lerp(3.8 + o * 7, hh, round)
  const cy = lerp(146.5, 149, round)
  return { arc: mouthPath(100, 148.4, curve, 0), bowl: eyePath(100, cy, w, top, bottom), bowlMix: sat(o / 0.25) }
}

/** Secuencia de entrada (storyboard de la ilustración): partículas → se forma Nodi → saluda → se integra. Tiempos en segundos. */
export const HERO_INTRO = { form: 0.55, eyes: 0.95, greet: 1.15, settle: 2.2, end: 2.8 } as const
/** Duración del saludo con la manita (segundos): anticipación, brazo arriba, vaivén y vuelta suave. */
const WAVE_DUR = 1.3
export type HeroIntroPhase = 1 | 2 | 3 | 4
export type HeroIntroHooks = {
  /** Fase 1 (partículas), 2 (se forma), 3 (saluda) y 4 (se integra); `eyes` se avisa al abrir los ojos dentro de la fase 2. */
  cue: (phase: HeroIntroPhase | 'eyes') => void
  done: () => void
}

const sat = (v: number) => clamp(v, 0, 1)
const smooth = (v: number) => {
  const t = sat(v)
  return t * t * (3 - 2 * t)
}
const easeOutBack = (v: number) => {
  const t = sat(v) - 1
  return 1 + t * t * (2.2 * t + 1.2)
}
const bump = (t: number, a: number, b: number) => Math.sin(Math.PI * sat((t - a) / (b - a)))

/** Partículas: nacen repartidas alrededor del anillo de luz y entran en espiral hacia el núcleo (sin líneas rectas), con llegadas escalonadas. */
const PARTICLES = Array.from({ length: 18 }, (_, i) => {
  const ang = i * 2.399963 + 0.4
  const r = 62 + (i % 5) * 9
  return { ang, r, delay: (i % 6) * 0.045 + (i % 3) * 0.02, size: 1.5 + (i % 3) * 0.7, swirl: 1.1 + (i % 4) * 0.18 }
})
const CORE = { x: 100, y: 140 }

function strokeEllipse(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number) {
  ctx.beginPath()
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
  ctx.stroke()
}

export function createHeroEngine(options: HeroEngineOptions) {
  const { canvas, pack } = options
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D no disponible')

  const fit = options.fit ?? 1
  /** Colocación del personaje (escala y centrado) para todo lo que lo acompaña: cuerpo, órbita y destellos. Con fit = 1 y sin centrar es la identidad. */
  const placeChar = (waves: number) => {
    const s = fit * (1 - 0.28 * clamp(waves, 0, 1) * (options.fit !== undefined ? 1 : 0)) // al escuchar, un 28 % menor: las ondas necesitan sitio dentro del círculo, sin tocar el aro
    ctx.translate(100, options.center ? 100 : 110)
    ctx.scale(s, s)
    ctx.translate(-100, -110)
    return s
  }

  let intro: { t0: number | null; hooks: HeroIntroHooks; cued: number } | null = null
  let wave: { t0: number | null } | null = null

  function draw(f: NodyFrame) {
    if (!ctx) return
    const { pose, lx, ly, lvl, bobY, sx, sy } = f
    const k = canvas.width / 200
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.setTransform(k, 0, 0, k, 0, 0)

    // Secuencia de entrada: el reloj del bucle reparte las fases. Con movimiento reducido salta directa al final.
    let t = -1
    if (intro) {
      if (f.reduced) {
        const h = intro.hooks
        intro = null
        h.cue(4)
        h.done()
      } else {
        intro.t0 ??= f.clock
        t = f.clock - intro.t0
        const marks: [number, HeroIntroPhase | 'eyes'][] = [[0, 1], [HERO_INTRO.form, 2], [HERO_INTRO.eyes, 'eyes'], [HERO_INTRO.greet, 3], [HERO_INTRO.settle, 4]]
        while (intro.cued < marks.length && t >= marks[intro.cued][0]) {
          const cue = marks[intro.cued++][1]
          if (cue === 3) wave = { t0: null } // el saludo arranca con la fase 3
          intro.hooks.cue(cue)
        }
        if (t >= HERO_INTRO.end) {
          const h = intro.hooks
          intro = null
          t = -1
          h.done()
        }
      }
    }
    const introOn = t >= 0
    const formT = introOn ? t - HERO_INTRO.form : 1
    const formA = introOn ? smooth(formT / 0.55) : 1
    const faceA = introOn ? smooth((formT - 0.25) / 0.4) : 1 // la cara aparece cuando el cuerpo ya está casi formado (no flota antes)
    const glassA = introOn ? smooth((formT - 0.25) / 0.5) : 1 // reflejos: se asientan después del cuerpo, como la luz sobre el agua
    const lobeP = introOn ? easeOutBack((formT - 0.1) / 0.6) : 1 // las manitas salen del cuerpo con un pequeño rebote
    const fx = introOn ? 1 - smooth((t - HERO_INTRO.settle) / 0.6) : 0 // efectos de escena: se desvanecen al integrarse
    let waveT = -1
    if (wave) {
      wave.t0 ??= f.clock
      waveT = f.clock - wave.t0
      if (waveT > WAVE_DUR || f.reduced) {
        wave = null
        waveT = -1
      }
    }
    const waving = waveT >= 0
    // Anticipación breve (se echa un poco atrás), luego se inclina hacia la manita que saluda y vuelve; la cabeza no vibra.
    const lean = waving ? -1.6 * bump(waveT, 0, 0.2) + 2.4 * smooth((waveT - 0.15) / 0.3) * (1 - smooth((waveT - 0.95) / 0.35)) : 0
    const arm = waving ? smooth((waveT - 0.08) / 0.26) * (1 - smooth((waveT - 0.98) / 0.3)) : 0
    const osc = waving ? Math.sin((waveT - 0.2) * 13) * 11 * smooth((waveT - 0.2) / 0.18) * (1 - smooth((waveT - 0.88) / 0.3)) : 0
    const tilt = f.tilt + lean

    if (introOn && fx > 0.01) {
      // Escena: anillos de luz en la base y partículas que convergen y se absorben al formarse el cuerpo.
      ctx.save()
      ctx.lineWidth = 1.2
      const appear = smooth(t / 0.5) * fx
      ctx.strokeStyle = `rgba(110, 200, 255, ${0.55 * appear})`
      ctx.shadowColor = 'rgba(80, 170, 255, 0.9)'
      ctx.shadowBlur = 6 * k
      strokeEllipse(ctx, 100, 178, 72, 11)
      strokeEllipse(ctx, 100, 178, 52, 7.5)
      ctx.restore()
      // Núcleo de luz: crece mientras llegan las partículas y cede su sitio al cuerpo cuando este se forma.
      const flash = (bump(t, 0.25, 1.35) * 0.4 + bump(t, HERO_INTRO.form, HERO_INTRO.form + 0.5) * 0.15) * fx
      if (flash > 0.01) {
        const g = ctx.createRadialGradient(CORE.x, CORE.y, 3, CORE.x, CORE.y, 30 + smooth(t / 1) * 50)
        g.addColorStop(0, `rgba(190, 235, 255, ${flash})`)
        g.addColorStop(1, 'rgba(150, 215, 255, 0)')
        ctx.fillStyle = g
        ctx.fillRect(0, 0, 200, 200)
      }
      ctx.save()
      ctx.shadowColor = 'rgba(110, 200, 255, 0.95)'
      ctx.shadowBlur = 5 * k
      for (const p of PARTICLES) {
        const m = sat((t - p.delay) / 0.62)
        const e = m * m * (3 - 2 * m) // llegada suave: acelera y frena al entrar en el núcleo
        const alpha = smooth((t - p.delay) / 0.18) * (1 - smooth((m - 0.82) / 0.18)) * fx
        if (alpha < 0.02) continue
        // Espiral: el radio se acorta y el ángulo gira; flotan un poco hacia arriba al principio (como burbujas que suben).
        const ang = p.ang + e * p.swirl
        const rad = p.r * (1 - e)
        const px = CORE.x + Math.cos(ang) * rad
        const py = CORE.y + Math.sin(ang) * rad * 0.78 - Math.sin(Math.PI * m) * 5
        ctx.globalAlpha = alpha
        ctx.fillStyle = '#bfe9ff'
        ctx.beginPath()
        ctx.arc(px, py, p.size * (1 - e * 0.45), 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }

    ctx.save()
    const fitNow = placeChar(pose.waves)

    // Pensamiento: órbita con perlas alrededor del cuerpo. La mitad trasera queda detrás (se dibuja antes del cuerpo).
    const orbit = pose.orbit
    if (orbit > 0.02) {
      ctx.save()
      ctx.strokeStyle = `rgba(120, 205, 255, ${0.4 * orbit})`
      ctx.lineWidth = 1
      strokeEllipse(ctx, 100, 168, 90, 17)
      ctx.restore()
    }

    // Cuerpo: balanceo, respiración y rebote (mismo montaje que el SVG: gira sobre el centro, se comprime sobre la base).
    ctx.save()
    ctx.translate(0, bobY)
    ctx.translate(100, 150)
    ctx.rotate((tilt * Math.PI) / 180)
    ctx.translate(-100, -150)
    ctx.translate(100, 184)
    // Al formarse: nace pequeña y algo estirada hacia arriba (gota que se condensa) y se asienta con un rebote corto.
    const born = introOn ? easeOutBack(formT / 0.75) : 1
    const pop = introOn ? 0.7 + 0.3 * born : 1
    const stretch = introOn ? 1 + 0.08 * Math.sin(Math.PI * sat(formT / 0.6)) : 1
    ctx.scale(sx * pop / Math.sqrt(stretch), sy * pop * stretch)
    ctx.translate(-100, -184)
    ctx.globalAlpha = formA
    ctx.drawImage(pack.body, 0, 0, 200, 200)

    // Cara (vectorial): los ojos se desplazan al mirar, pero no se deforman con el cuerpo.
    const bars = 1 + lvl * 0.45
    const blink = Math.max(f.blink, 1 - f.eyeOpen)
    const ew = pose.ew * FACE_SCALE * (1 + lvl * 0.12)
    const gap = pose.eyeGap * GAP_SCALE
    // Los ojos «∪» (pensamiento) cuelgan por debajo de su línea base: se suben para quedar a la altura de los demás.
    const eyeY = 128 - Math.max(0, (pose.et + pose.eb) / 2) * FACE_SCALE * 0.9
    // «Aro»: los ojos abiertos y redondos (atención, error) son un contorno luminoso hueco, como en la ilustración; las barras de escucha son estrechas y van macizas.
    const ring = sat((-pose.et - 3.5) / 2.5) * sat((pose.eb - 3) / 2) * sat((pose.ew - 2.8) / 0.6)
    ctx.save()
    ctx.translate(lx * 5.5, ly * 3.6)
    ctx.fillStyle = rgbCss(EYE_COLOR, EYE_ERROR, pose.accent)
    ctx.strokeStyle = ctx.fillStyle
    ctx.lineJoin = 'round'
    for (const cx of [100 - gap, 100 + gap]) {
      const eye = new Path2D(eyePath(cx, eyeY, ew, pose.et * FACE_SCALE * bars, pose.eb * FACE_SCALE * bars, blink))
      if (ring < 0.99) {
        // Ojo macizo: el resplandor solo en el relleno (si el trazo también lo proyectara, se pintaría encima y lo teñiría de cian) y el trazo redondeado sin sombra.
        ctx.save()
        ctx.globalAlpha = faceA * (1 - ring)
        ctx.shadowColor = 'rgba(115, 230, 255, 0.8)'
        ctx.shadowBlur = 5 * k
        ctx.fill(eye)
        ctx.shadowColor = 'transparent'
        ctx.lineWidth = EYE_STROKE
        ctx.stroke(eye)
        ctx.restore()
      }
      if (ring > 0.01) {
        ctx.save()
        ctx.globalAlpha = faceA * ring
        ctx.lineWidth = RING_STROKE
        ctx.shadowColor = 'rgba(115, 230, 255, 0.9)'
        ctx.shadowBlur = 6 * k
        ctx.stroke(eye)
        ctx.restore()
      }
    }
    ctx.restore()

    const mouthAlpha = clamp(pose.mouthOpacity, 0, 1) * clamp(f.eyeOpen, 0, 1)
    if (mouthAlpha > 0.01) {
      ctx.save()
      ctx.translate(lx * 4, ly * 2.5)
      const m = heroMouthShape(pose.mouthCurve, pose.mouthOpen)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      if (m.bowlMix < 0.99) {
        ctx.globalAlpha = faceA * mouthAlpha * (1 - m.bowlMix)
        ctx.strokeStyle = '#a9ecff'
        ctx.lineWidth = MOUTH_STROKE
        ctx.stroke(new Path2D(m.arc))
      }
      if (m.bowlMix > 0.01) {
        // Boca abierta: relleno suave con un trazo redondeado del mismo color (sin puntas afiladas).
        ctx.globalAlpha = faceA * mouthAlpha * m.bowlMix
        ctx.fillStyle = 'rgba(147, 222, 255, 0.92)'
        ctx.strokeStyle = 'rgba(147, 222, 255, 0.92)'
        ctx.lineWidth = 1.6
        const bowl = new Path2D(m.bowl)
        ctx.fill(bowl)
        ctx.stroke(bowl)
      }
      ctx.restore()
    }

    // Reflejos: se mueven menos y algo a contrapelo del cuerpo (paralaje).
    ctx.save()
    ctx.globalAlpha = glassA
    ctx.translate(-lx * 2.4 - tilt * 0.35, -ly * 1.8)
    ctx.drawImage(pack.specular, 0, 0, 200, 200)
    ctx.restore()
    ctx.save()
    ctx.globalAlpha = glassA
    ctx.translate(-lx * 1.2, -ly * 0.9)
    ctx.drawImage(pack['front-glass'], 0, 0, 200, 200)
    ctx.restore()

    // Lóbulos: movimiento secundario (retraso respecto al cuerpo y pequeño saludo con `hands`; en la entrada, la manita derecha saluda).
    const lobes: [CanvasImageSource, number, number, number][] = [
      [pack['lobe-left'], 36, 144, -1],
      [pack['lobe-right'], 164, 141, 1],
    ]
    lobes.forEach(([img, ax, ay, side], i) => {
      const place = (alpha: number, raise: number, swing: number) => {
        ctx.save()
        ctx.globalAlpha = alpha
        // Salida de la entrada: nacen junto al cuerpo (con él: la sombra de contacto va en la capa del cuerpo) y rebotan hasta su sitio.
        if (introOn && lobeP < 1) {
          const g = 0.6 + 0.4 * lobeP
          ctx.translate(ax, ay)
          ctx.scale(g, g)
          ctx.translate(-ax + (100 - ax) * (1 - lobeP) * 0.35, -ay + (146 - ay) * (1 - lobeP) * 0.35)
        }
        // Saludo (como el storyboard: la manita se alza un poco y se agita sobre su sitio, con arcos de saludo al lado). Sube poco a propósito:
        // la capa del cuerpo lleva un hueco bajo la manita y cuanto más se aleja, más se vería.
        if (raise !== 0 || swing !== 0) {
          ctx.translate(166 + raise * 3.5, 144 - raise * 7)
          ctx.rotate(((-raise * 14 + swing) * Math.PI) / 180)
          ctx.scale(1 + raise * 0.05, 1 + raise * 0.05)
          ctx.translate(-166, -144)
          // Sombra de oclusión de la mano sobre el cuerpo: la separa de la silueta y hace legible que está delante.
          ctx.shadowColor = `rgba(4, 16, 70, ${0.45 * raise})`
          ctx.shadowBlur = 4 * k
          ctx.shadowOffsetY = 1.5 * k
        }
        ctx.translate(ax, ay)
        ctx.rotate(((side * pose.hands * 14 - tilt * 0.5 + Math.sin(f.phaseDrift * 1.3 + i * 1.9) * 1.6 * (f.reduced ? 0 : 1)) * Math.PI) / 180)
        ctx.translate(-ax, -ay - pose.hands * 4)
        ctx.drawImage(img, 0, 0, 200, 200)
        ctx.restore()
      }
      const alpha = introOn ? formA : 1
      if (side === 1 && waving && arm > 0.02) {
        // Bajo la mano queda, en su sitio, la misma burbuja (tapa el hueco del cuerpo); la que saluda se agita justo encima, casi superpuesta.
        place(alpha * arm, 0, 0)
        place(alpha, arm, osc * 0.55)
      } else place(alpha, 0, 0)
    })
    ctx.restore()

    // Perlas de la órbita de pensamiento: solo las de delante del cuerpo (la franja inferior); las de detrás quedarían tapadas.
    if (orbit > 0.02) {
      ctx.save()
      ctx.shadowColor = 'rgba(110, 200, 255, 0.95)'
      ctx.shadowBlur = 4 * k
      ctx.fillStyle = '#bfe9ff'
      for (let i = 0; i < 3; i++) {
        const a = f.phaseOrbit + i * 2.0944
        const front = Math.sin(a)
        const alpha = sat(front * 2 + 0.2) * orbit
        if (alpha < 0.02) continue
        ctx.globalAlpha = alpha
        ctx.beginPath()
        ctx.arc(100 + Math.cos(a) * 90, 168 + front * 17, 2.6 + front * 1.2, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }

    // Escucha: ondas verticales redondeadas a los lados (las de la ilustración). Su altura sigue el nivel REAL del micrófono; sin nivel quedan en reposo.
    if (pose.waves > 0.02) {
      ctx.save()
      ctx.lineCap = 'round'
      ctx.lineWidth = Math.max(2.4, 1.7 / (k * fitNow)) // en el dock (44 px) el trazo del arte sería de medio píxel: se garantiza que se vea
      ctx.shadowColor = 'rgba(115, 230, 255, 0.9)'
      ctx.shadowBlur = 4 * k
      ctx.strokeStyle = '#8fe4ff'
      const bases = [20, 32, 17]
      for (const side of [-1, 1]) {
        bases.forEach((h, i) => {
          const live = 0.7 + lvl * 0.9 + (f.reduced ? 0 : Math.sin(f.phaseDrift * 7 + i * 1.7 + side) * 0.12)
          const x = 100 + side * (91 + i * 3.5)
          ctx.globalAlpha = clamp(pose.waves, 0, 1) * (1 - i * 0.22)
          ctx.beginPath()
          ctx.moveTo(x, 118 - (h * live) / 2)
          ctx.lineTo(x, 118 + (h * live) / 2)
          ctx.stroke()
        })
      }
      ctx.restore()
    }

    // Arcos de saludo junto a la manita (storyboard, fase 3): pulsan con el vaivén y no dependen del cuerpo.
    if (waving && arm > 0.05) {
      ctx.save()
      ctx.lineCap = 'round'
      ctx.lineWidth = 2.8
      ctx.strokeStyle = '#bff0ff'
      ctx.shadowColor = 'rgba(115, 230, 255, 0.8)'
      ctx.shadowBlur = 4 * k
      for (let n = 0; n < 2; n++) {
        const pulse = 0.7 + 0.3 * Math.sin((waveT - 0.2) * 13 - n * 1.3)
        ctx.globalAlpha = arm * pulse * (1 - n * 0.3)
        ctx.beginPath()
        ctx.arc(173 + n * 7, 130, 9 + n * 7, -1.0, 0.4)
        ctx.stroke()
      }
      ctx.restore()
    }

    // Destellos de alegría y signo de error: marcas pequeñas, solo cuando el estado las pide.
    if (pose.spark > 0.02) {
      ctx.save()
      ctx.globalAlpha = clamp(pose.spark, 0, 1) * faceA
      ctx.fillStyle = '#e6fbff'
      for (const [x, y, r] of [[156, 38, 7], [44, 52, 5], [166, 78, 4]] as const) {
        const s = r * (0.85 + Math.sin(f.phaseSpark + x) * 0.15)
        ctx.beginPath()
        ctx.moveTo(x, y - s)
        ctx.quadraticCurveTo(x + s * 0.18, y - s * 0.18, x + s, y)
        ctx.quadraticCurveTo(x + s * 0.18, y + s * 0.18, x, y + s)
        ctx.quadraticCurveTo(x - s * 0.18, y + s * 0.18, x - s, y)
        ctx.quadraticCurveTo(x - s * 0.18, y - s * 0.18, x, y - s)
        ctx.fill()
      }
      ctx.restore()
    }
    if (pose.bang > 0.02) {
      ctx.save()
      ctx.globalAlpha = clamp(pose.bang, 0, 1)
      ctx.fillStyle = '#fb7185'
      ctx.beginPath()
      ctx.roundRect(150, 22, 8, 24, 4)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(154, 56, 4.6, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
    ctx.restore() // colocación del personaje (fit/center)
  }

  const loop = createNodyLoop(
    { element: canvas, state: options.state, reduced: options.reduced, look: options.look, levelRef: options.levelRef, eyeOpen: options.eyeOpen, maxFps: options.maxFps, onFirstFrame: options.onFirstFrame, poseOverrides: HERO_POSE_OVERRIDES },
    draw,
  )
  return Object.assign(loop, {
    /** Reproduce la secuencia de entrada una vez; con movimiento reducido salta directa al final. */
    /** Saluda con la manita (anticipación, brazo arriba, vaivén y vuelta); con movimiento reducido no hace nada. */
    wave() {
      wave = { t0: null }
      loop.kick(0)
    },
    playIntro(hooks: HeroIntroHooks) {
      intro = { t0: null, hooks, cued: 0 }
      loop.kick(0)
    },
  })
}

export type HeroEngine = ReturnType<typeof createHeroEngine>
