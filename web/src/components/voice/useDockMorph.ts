import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { COLLAPSE_MS, EXPAND_MS, computeMorph, morphFrames } from './dockMorph'
import type { MorphFrame } from './dockMorph'

/** open = panel completo · closing/opening = en transición · closed = solo el botón del orbe. */
export type DockView = 'open' | 'closing' | 'closed' | 'opening'

type Refs = {
  panelRef: RefObject<HTMLElement | null>
  slotRef: RefObject<HTMLElement | null>
  buttonRef: RefObject<HTMLElement | null>
  /** Elemento cuyo rectángulo es el DESTINO del panel al minimizar (por defecto, el botón). En la barra móvil es el hueco del orbe. */
  targetRef?: RefObject<HTMLElement | null>
}

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Transición continua panel ⇄ orbe (FLIP con Web Animations: solo `transform` y `opacity`, sin layout por fotograma, sin
 * bucles permanentes). Mide una vez al cambiar `minimized`, lanza las animaciones y las retira al terminar. Con
 * `prefers-reduced-motion` cambia al instante. Una interrupción termina la animación en curso antes de empezar la siguiente.
 */
export function useDockMorph(minimized: boolean, { panelRef, slotRef, buttonRef, targetRef }: Refs): DockView {
  const [view, setView] = useState<DockView>(minimized ? 'closed' : 'open')
  const previous = useRef(minimized)
  const pending = useRef<{ frames: MorphFrame[]; ms: number; expand: boolean } | null>(null)
  const running = useRef<Animation[]>([])

  const finishRunning = () => {
    for (const a of running.current) {
      try {
        a.finish()
      } catch {
        /* ya terminada */
      }
      a.cancel()
    }
    running.current = []
  }

  // 1) Cambio lógico: medir en el estado ANTERIOR (sin transformar) y decidir la fase visual.
  useLayoutEffect(() => {
    if (previous.current === minimized) return
    previous.current = minimized
    finishRunning()
    const panel = panelRef.current
    const slot = slotRef.current
    const button = buttonRef.current
    if (reduced() || !panel || !slot || !button) {
      pending.current = null
      setView(minimized ? 'closed' : 'open')
      return
    }
    const r = (el: Element) => {
      const b = el.getBoundingClientRect()
      return { left: b.left, top: b.top, width: b.width, height: b.height }
    }
    const morph = computeMorph(r(panel), r(slot), r(targetRef?.current ?? button))
    pending.current = { frames: morphFrames(morph, !minimized), ms: minimized ? COLLAPSE_MS : EXPAND_MS, expand: !minimized }
    setView(minimized ? 'closing' : 'opening')
  }, [minimized, panelRef, slotRef, buttonRef, targetRef])

  // 2) Ya montado el orbe en su sitio (antes de pintar): animar.
  useLayoutEffect(() => {
    const job = pending.current
    const panel = panelRef.current
    const button = buttonRef.current
    if (!job || (view !== 'closing' && view !== 'opening') || !panel || !button) return
    pending.current = null
    const opts: KeyframeAnimationOptions = { duration: job.ms, easing: 'linear', fill: 'both' }
    const orb = panel.querySelector<HTMLElement>('[data-dock-orb-wrap]')
    const bg = panel.querySelector<HTMLElement>('[data-dock-bg]')
    const fades = [...panel.querySelectorAll<HTMLElement>('[data-dock-fade]')]
    const anims: Animation[] = [
      panel.animate(job.frames.map((f) => ({ offset: f.offset, transform: f.panel })), opts),
      button.animate(job.frames.map((f) => ({ offset: f.offset, opacity: f.button })), opts),
    ]
    if (orb) anims.push(orb.animate(job.frames.map((f) => ({ offset: f.offset, transform: f.orb })), opts))
    if (bg) anims.push(bg.animate(job.frames.map((f) => ({ offset: f.offset, opacity: f.bg })), opts))
    for (const el of fades) anims.push(el.animate(job.frames.map((f) => ({ offset: f.offset, opacity: f.content })), opts))
    running.current = anims
    const final: DockView = view === 'closing' ? 'closed' : 'open'
    Promise.all(anims.map((a) => a.finished))
      .then(() => {
        if (running.current !== anims) return // reemplazada por otra transición
        for (const a of anims) a.cancel() // los estilos base ya son los del estado final
        running.current = []
        setView(final)
      })
      .catch(() => {
        // Cancelada desde fuera sin que otra transición la sustituya: se cierra en el estado final para no dejar la fase (y los 60 fps del orbe) colgada.
        if (running.current === anims) {
          running.current = []
          setView(final)
        }
      })
  }, [view, panelRef, buttonRef])

  useEffect(() => () => finishRunning(), [])
  return view
}
