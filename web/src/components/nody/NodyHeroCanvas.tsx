import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Ref } from 'react'
import { HERO_BASE, HERO_LAYERS, heroPoster, packFor } from './heroAssets'
import type { HeroPackName } from './heroAssets'
import { createHeroEngine } from './nodyHero'
import type { HeroEngine, HeroIntroPhase, HeroPack } from './nodyHero'
import type { NodyLook } from './nodyLoop'
import type { NodyState } from './nodyModel'
import { cn } from '@/lib/utils'
import { HAS_NODY } from '@/lib/localAssets'

/**
 * NodyHero (T-036): el arte aprobado (variante A) animado en Canvas 2D. Se carga a demanda: este módulo y las ~230 KB de capas WebP
 * solo se descargan donde se muestra el Hero (arranque, bienvenida); el NodyMini del dock no los usa. Mientras las capas cargan —o si
 * fallan, o si no hay Canvas— se ve el póster estático local de la misma ilustración: nunca un hueco, y `onFirstFrame` se avisa
 * igualmente para que el arranque no espere a un recurso que no va a llegar.
 */

export type NodyHeroHandle = {
  /** Saludo: abre los ojos, rebota y vuelve al estado de reposo. */
  greet: () => void
  /** Abre (1) o cierra (0) los ojos. */
  setEyeOpen: (value: number) => void
}

type Props = {
  state?: NodyState
  /** Lado en px CSS. */
  size: number
  look?: NodyLook
  levelRef?: { current: number }
  /** `true` fuerza movimiento reducido (por defecto se respeta `prefers-reduced-motion`). */
  reducedMotion?: boolean
  /** Empieza con los ojos cerrados (el saludo de entrada los abre). */
  eyesClosed?: boolean
  label?: string
  className?: string
  /** Tras el primer fotograma real, o al caer en el póster estático por un fallo. */
  onFirstFrame?: () => void
  handleRef?: Ref<NodyHeroHandle>
  /** Paquete de texturas: por defecto `small` (256 px) hasta 96 px de lado y `full` (1024 px) por encima. */
  pack?: HeroPackName
  /** Escala del personaje dentro del lienzo y centrado de su silueta (contenedores circulares pequeños, como el orbe del dock). El póster usa la misma colocación. */
  fit?: number
  center?: boolean
  /** Tope de fotogramas por segundo (0 o ausente = sin tope). */
  maxFps?: number
  /** Reproduce la secuencia de entrada (partículas → se forma → saluda → se integra) en lugar de mostrar el póster. Con movimiento reducido o si falla, salta al final. */
  intro?: boolean
  /** Fase de la secuencia de entrada (1–4). Se avisa 4 también cuando no se reproduce (reducido, fallo de recursos) para que el contenido no espere. */
  onIntroPhase?: (phase: HeroIntroPhase) => void
}


function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`No se pudo cargar ${src}`))
    img.src = src
  })
}

const packPromises: Partial<Record<HeroPackName, Promise<HeroPack>>> = {}
/** Carga las capas de un paquete una sola vez (se comparte entre todos los Nody). Un fallo no se cachea: se puede reintentar. */
export function loadHeroPack(name: HeroPackName = 'full'): Promise<HeroPack> {
  const p = (packPromises[name] ??= Promise.all(HERO_LAYERS.map((n) => loadImage(`${HERO_BASE[name]}${n}.webp`))).then((imgs) => Object.fromEntries(HERO_LAYERS.map((n, i) => [n, imgs[i]])) as HeroPack))
  p.catch(() => {
    if (packPromises[name] === p) delete packPromises[name]
  })
  return p
}

export default function NodyHeroCanvas({ state = 'idle', size, look = 'cursor', levelRef, reducedMotion, eyesClosed = false, label, className, onFirstFrame, handleRef, pack, maxFps, fit, center, intro: introProp = false, onIntroPhase }: Props) {
  // La entrada se decide al montar: si el padre baja la bandera cuando termina, el lienzo no debe volver a su estado inicial.
  const [intro] = useState(introProp)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const posterRef = useRef<HTMLImageElement>(null)
  // La ilustración de Nodi no se distribuye (docs/ASSETS.md): sin ella se rotula el botón en vez de dejar una imagen rota.
  const [missing, setMissing] = useState(!HAS_NODY)
  const engine = useRef<HeroEngine | null>(null)
  const stateRef = useRef(state)
  stateRef.current = state
  // Valores más recientes de lo que solo se lee al crear el motor (las capas pueden tardar en llegar).
  const lookRef = useRef(look)
  lookRef.current = look
  const reducedRef = useRef(reducedMotion)
  reducedRef.current = reducedMotion
  const first = useRef(onFirstFrame)
  first.current = onFirstFrame
  const introPhase = useRef(onIntroPhase)
  introPhase.current = onIntroPhase
  const timers = useRef<number[]>([])
  const dpr = typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1)
  const packName = pack ?? packFor(size)
  const maxFpsRef = useRef(maxFps)
  const fitRef = useRef(fit)
  fitRef.current = fit
  const centerRef = useRef(center)
  centerRef.current = center
  maxFpsRef.current = maxFps

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let cancelled = false
    let fired = false
    const fire = () => {
      if (fired || cancelled) return
      fired = true
      first.current?.()
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const skipIntro = intro && (reducedRef.current ?? mq.matches)
    if (skipIntro) introPhase.current?.(4)
    if (!HAS_NODY) {
      introPhase.current?.(4)
      fire()
      return
    }
    if (intro && !skipIntro && posterRef.current) posterRef.current.style.visibility = 'hidden' // la entrada empieza vacía: el póster sería un salto
    loadHeroPack(packName)
      .then((layers) => {
        if (cancelled) return
        engine.current = createHeroEngine({
          canvas,
          pack: layers,
          maxFps: maxFpsRef.current,
          state: stateRef.current,
          reduced: reducedRef.current ?? mq.matches,
          look: lookRef.current,
          levelRef,
          fit: fitRef.current,
          center: centerRef.current,
          eyeOpen: eyesClosed || (intro && !skipIntro) ? 0 : 1,
          onFirstFrame: () => {
            // El lienzo ya tiene su primer fotograma: se retira el póster en el mismo momento (sin hueco ni doble personaje).
            canvas.style.opacity = '1'
            if (posterRef.current) posterRef.current.style.visibility = 'hidden'
            fire()
          },
        })
        if (intro && !skipIntro) {
          engine.current.playIntro({
            cue: (phase) => {
              const e = engine.current
              if (!e) return
              if (phase === 'eyes') e.setEyeOpen(1)
              else {
                if (phase === 3) {
                  e.setState('joy') // el impulso (con su anticipación) ya va en el cambio de estado; el saludo con la manita lo lanza el propio motor
                } else if (phase === 4) {
                  e.setEyeOpen(1) // por si el movimiento reducido salta la entrada antes de abrir los ojos
                  e.setState(stateRef.current)
                }
                introPhase.current?.(phase)
              }
            },
            done: () => introPhase.current?.(4),
          })
        }
      })
      .catch(() => {
        if (cancelled) return
        // Sin capas: se queda el póster, el arranque no espera y el contenido de la bienvenida no espera a una animación que no va a llegar.
        if (posterRef.current) posterRef.current.style.visibility = 'visible'
        introPhase.current?.(4)
        fire()
      })
    const onChange = () => engine.current?.setReduced(reducedMotion ?? mq.matches)
    mq.addEventListener('change', onChange)
    return () => {
      cancelled = true
      mq.removeEventListener('change', onChange)
      timers.current.forEach((t) => window.clearTimeout(t))
      timers.current = []
      engine.current?.destroy()
      engine.current = null
    }
    // El motor se crea una vez por montaje; estado, mirada y movimiento reducido se le comunican por separado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => engine.current?.setState(state), [state])
  useEffect(() => engine.current?.setLook(look), [look])
  useEffect(() => engine.current?.setMaxFps(maxFps ?? 0), [maxFps])
  useEffect(() => engine.current?.setReduced(reducedMotion ?? window.matchMedia('(prefers-reduced-motion: reduce)').matches), [reducedMotion])
  // Cambiar el tamaño borra el lienzo: se vuelve a pintar (con movimiento reducido el bucle estaría parado y Nody desaparecería).
  useEffect(() => engine.current?.redraw(), [size, dpr])

  useImperativeHandle(
    handleRef,
    () => ({
      setEyeOpen: (v) => engine.current?.setEyeOpen(v),
      greet: () => {
        const e = engine.current
        if (!e) return
        if (reducedRef.current ?? window.matchMedia('(prefers-reduced-motion: reduce)').matches) return // movimiento reducido: sin rebote ni destellos
        timers.current.forEach((t) => window.clearTimeout(t))
        // Saludo: alegría breve y manita (los ojos NO se cierran del todo: el arco feliz ya es la cara amable del diseño).
        e.setEyeOpen(1)
        timers.current = [
          window.setTimeout(() => {
            e.setState('joy')
            e.wave()
          }, 420),
          window.setTimeout(() => e.setState(stateRef.current), 1800),
        ]
      },
    }),
    [],
  )

  return (
    <div
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-nody-hero=""
      style={{ width: size, height: size }}
      className={cn('relative shrink-0', className)}
    >
      {missing ? (
        <span className="absolute inset-0 grid place-items-center rounded-full border bg-card text-sm font-semibold text-primary shadow-sm">IA</span>
      ) : (
        <img ref={posterRef} src={heroPoster(packName)} alt="" decoding="async" draggable={false} onError={() => { setMissing(true); first.current?.() }} className="absolute inset-0 size-full select-none" style={fit || center ? { transformOrigin: '50% 55%', transform: `translateY(${center ? -5 : 0}%) scale(${fit ?? 1})` } : undefined} />
      )}
      <canvas ref={canvasRef} width={Math.round(size * dpr)} height={Math.round(size * dpr)} style={{ opacity: intro ? 1 : 0 }} className="pointer-events-none absolute inset-0 size-full" />
    </div>
  )
}
