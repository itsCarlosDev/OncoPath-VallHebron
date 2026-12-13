import { useCallback, useEffect, useRef, useState } from 'react'
import type { AnimationEvent, ReactElement } from 'react'
import { AppShell } from '@/app/AppShell'
import { Router } from '@/app/router'
import { SummaryProvider } from '@/app/summary'
import { bootGate } from '@/lib/bootGate'

const INTRO_STORAGE_KEY = 'vh-brand-intro-done'
/** Los trazados del logotipo son un recurso institucional que no se distribuye: ver docs/ASSETS.md. */
const brandModules = import.meta.glob<{ default: () => ReactElement }>('./brand/*.local.tsx', { eager: true })
const BrandMarks = Object.values(brandModules)[0]?.default as (() => ReactElement) | undefined
/** Tope por si `animationend` no llega (pestaña en segundo plano, estilos no aplicados). La animación dura 1,3 s (index.css). */
const INTRO_FALLBACK_MS = 2500

function readIntroDone(): boolean {
  try {
    return window.sessionStorage.getItem(INTRO_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function writeIntroDone() {
  try {
    window.sessionStorage.setItem(INTRO_STORAGE_KEY, '1')
  } catch {
    /* almacenamiento opcional en modo privado */
  }
}

/**
 * Transición de arranque: logotipo completo, se va el texto, el símbolo viaja al centro y crece, y símbolo y fondo se
 * desvanecen sobre la app real, ya montada debajo. Solo CSS (`.brand-intro*` en index.css).
 * Los trazados (`brand/*.local.tsx`, sin versionar) son los del logotipo original y van en dos `<svg>` superpuestos con el
 * mismo `viewBox`: texto y símbolo se animan por separado, sin desalinearse y sin esperar a la red.
 */
function BrandIntro({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const hardStop = window.setTimeout(onDone, INTRO_FALLBACK_MS)
    return () => window.clearTimeout(hardStop)
  }, [onDone])

  // Los `animationend` de los hijos burbujean: solo cuenta el reloj de la propia capa.
  const handleEnd = (event: AnimationEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) onDone()
  }

  return (
    <div aria-hidden="true" data-brand-intro className="brand-intro" onAnimationEnd={handleEnd}>
      <div className="brand-intro__backdrop" />
      <div className="brand-intro__mark">
        {BrandMarks && <BrandMarks />}
      </div>
    </div>
  )
}

export default function App() {
  return <MainApp />
}

/**
 * Relevo del arranque: React monta el shell directamente; en el primer fotograma pintado se retira `#boot-fallback`
 * para que la transición de entrada revele la interfaz real y, al concluir la intro una sola vez por sesión, se emite
 * `app:boot-done` vía `bootGate.markDone()` (sin repetirse en navegación interna).
 */
function useShellReady() {
  // Sin recursos de marca no hay intro que mostrar: el arranque se da por terminado.
  const [introDone, setIntroDone] = useState(() => !BrandMarks || readIntroDone())
  const bootMarkedRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    const frame = window.requestAnimationFrame(() => {
      if (cancelled) return
      document.documentElement.classList.remove('booting')
      document.getElementById('boot-fallback')?.remove()
    })
    return () => {
      cancelled = true
      window.cancelAnimationFrame(frame)
    }
  }, [])

  useEffect(() => {
    if (!introDone || bootMarkedRef.current) return
    let cancelled = false
    let innerFrame = 0
    const outerFrame = window.requestAnimationFrame(() => {
      innerFrame = window.requestAnimationFrame(() => {
        if (cancelled || bootMarkedRef.current) return
        bootMarkedRef.current = true
        bootGate.markDone()
      })
    })
    return () => {
      cancelled = true
      window.cancelAnimationFrame(outerFrame)
      window.cancelAnimationFrame(innerFrame)
    }
  }, [introDone])

  const finishIntro = useCallback(() => {
    writeIntroDone()
    setIntroDone(true)
  }, [])

  return { introDone, finishIntro }
}

function MainApp() {
  const { introDone, finishIntro } = useShellReady()
  return (
    <Router>
      <SummaryProvider>
        <AppShell />
        {!introDone && BrandMarks && <BrandIntro onDone={finishIntro} />}
      </SummaryProvider>
    </Router>
  )
}
