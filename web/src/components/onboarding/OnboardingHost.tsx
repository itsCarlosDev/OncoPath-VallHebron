import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { bootGate } from '@/lib/bootGate'
import { Button } from '@/components/ui/button'
import NodyHeroCanvas from '@/components/nody/NodyHeroCanvas'
import type { HeroIntroPhase } from '@/components/nody/nodyHero'
import type { NodyState } from '@/components/nody/nodyModel'
import { LAST_STEP, TOUR_STEPS, WELCOME, isLastStep, shouldAutoStart } from './onboardingPolicy'
import { closeOnboarding, getOnboarding, goBack, goNext, openOnboarding, readOnboardingRecord, setOnboardingPending } from './onboardingStore'
import { useOnboarding } from './useOnboarding'

/** Tras el fin del arranque, un respiro antes de la bienvenida: no aparece de golpe con el fundido del boot. */
const WELCOME_DELAY_MS = 450
const STEP_NODY: NodyState[] = ['idle', 'attention', 'responding']

let autoStarted = false

/**
 * El Nodi grande de la bienvenida: reproduce la secuencia de entrada del storyboard (partículas → se forma → saluda → se integra) DENTRO del
 * diálogo, sin bloquearlo: los botones están activos desde el primer momento. Con movimiento reducido o si faltan recursos salta al final
 * (póster estático). `onPhase` permite que el texto aparezca al integrarse y que «¡Hola!» salga mientras saluda.
 */
function WelcomeHero({ size, intro, onPhase }: { size: number; intro: boolean; onPhase: (phase: HeroIntroPhase) => void }) {
  return <NodyHeroCanvas size={size} look="cursor" intro={intro} onIntroPhase={onPhase} />
}

function Dots({ step }: { step: number }) {
  return (
    <div className="flex items-center justify-center gap-1.5" aria-hidden="true">
      {TOUR_STEPS.map((s, i) => (
        <span key={s.id} className={`h-1.5 rounded-full transition-all motion-reduce:transition-none ${i + 1 === step ? 'w-5 bg-primary' : 'w-1.5 bg-foreground/25'}`} />
      ))}
    </div>
  )
}

function OnboardingDialog({ mode, step }: { mode: 'first' | 'manual'; step: number }) {
  const titleId = useId()
  const bodyId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const opener = useRef<Element | null>(typeof document === 'undefined' ? null : document.activeElement)
  const welcome = step === 0
  // Fase del storyboard de la bienvenida (0 = aún no empieza, 4 = integrado). Si la persona avanza antes de que termine, no se repite al volver.
  const [phase, setPhase] = useState<0 | HeroIntroPhase>(0)
  // Si la persona avanza antes de que termine la secuencia, se da por vista (no se repite al volver al primer paso).
  if (step > 0 && phase < 4) setPhase(4)
  // Tope de seguridad: si la secuencia no llega (recursos lentos, pestaña oculta), el texto aparece igualmente.
  useEffect(() => {
    const timer = window.setTimeout(() => setPhase(4), 4500)
    return () => window.clearTimeout(timer)
  }, [])
  const textIn = !welcome || phase >= 4
  const last = isLastStep(step)
  const current = welcome ? null : TOUR_STEPS[step - 1]

  // El foco entra en la acción principal y se queda en ella al cambiar de paso (el contenido nuevo se anuncia con `aria-live`).
  useEffect(() => {
    primaryRef.current?.focus()
  }, [step])
  // Al cerrar, el foco vuelve a quien lo abrió (si sigue en la página).
  useEffect(() => {
    const target = opener.current
    return () => {
      if (target instanceof HTMLElement && target.isConnected) target.focus()
    }
  }, [])
  // Escape cierra (en la primera visita cuenta como «omitido»). En fase de captura para que no cierre además el AI Dock ni otros.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      closeOnboarding('dismissed')
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // Un clic en el fondo deja el foco en <body> (el resto de la app no es `inert`): si el foco sale del diálogo, vuelve a su acción principal.
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      if (dialogRef.current && event.target instanceof Node && !dialogRef.current.contains(event.target)) primaryRef.current?.focus()
    }
    const onPointerDown = (event: PointerEvent) => {
      if (dialogRef.current && event.target instanceof Node && !dialogRef.current.contains(event.target)) {
        event.preventDefault() // no cambia el foco; el diálogo no se cierra por un clic fuera (es una decisión del usuario)
        primaryRef.current?.focus()
      }
    }
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [])

  // Trampa de foco: Tab y Mayús+Tab no salen del diálogo.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return
    const items = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])') ?? [])]
    if (items.length === 0) return
    const first = items[0]
    const lastItem = items[items.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      lastItem.focus()
    } else if (!event.shiftKey && document.activeElement === lastItem) {
      event.preventDefault()
      first.focus()
    }
  }

  const heroSize = typeof window !== 'undefined' && window.innerWidth < 480 ? 136 : 176
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-900/40 p-4 pr-[max(1rem,var(--safe-right))] pl-[max(1rem,var(--safe-left))] backdrop-blur-sm" data-onboarding="">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onKeyDown={onKeyDown}
        className="ai-surface relative my-auto w-full max-w-md rounded-2xl p-5 text-foreground sm:p-6"
      >
        <button
          type="button"
          onClick={() => closeOnboarding('dismissed')}
          aria-label="Cerrar tutorial"
          className="absolute top-3 right-3 inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X aria-hidden="true" className="size-4" />
        </button>

        <div className="flex flex-col items-center gap-3 text-center" aria-live="polite">
          {welcome ? (
            <div className="relative">
              <WelcomeHero size={heroSize} intro={phase < 4} onPhase={setPhase} />
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute top-2 -right-3 rounded-full border border-primary/40 bg-primary/15 px-2.5 py-0.5 text-xs font-semibold text-primary-strong transition-all duration-300 motion-reduce:hidden ${phase === 3 ? 'translate-y-0 scale-100 opacity-100 delay-150' : 'translate-y-1 scale-90 opacity-0'}`}
              >
                ¡Hola!
              </span>
            </div>
          ) : (
            <NodyHeroCanvas size={56} state={STEP_NODY[step - 1]} look="cursor" />
          )}
          {!welcome && <p className="text-xs font-medium tracking-wide text-primary uppercase">Paso {step} de {LAST_STEP}</p>}
          <h2 id={titleId} className={`text-xl font-semibold transition-opacity duration-[600ms] motion-reduce:transition-none sm:text-2xl ${textIn ? 'opacity-100' : 'opacity-0'}`}>
            {welcome ? WELCOME.title : current?.title}
          </h2>
          <div id={bodyId} className={`space-y-2 text-sm leading-relaxed text-muted-foreground transition-opacity duration-[600ms] motion-reduce:transition-none ${textIn ? 'opacity-100' : 'opacity-0'}`}>
            {welcome ? (
              <>
                <p>{WELCOME.subtitle}</p>
                <p className="text-muted-foreground">{WELCOME.intro}</p>
              </>
            ) : (
              <p>{current?.body}</p>
            )}
          </div>
          {!welcome && <Dots step={step} />}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" size="lg" onClick={() => closeOnboarding('skipped')} className="text-muted-foreground">
            {mode === 'first' ? 'Omitir tutorial' : 'Cerrar'}
          </Button>
          <div className="flex items-center gap-2">
            {!welcome && (
              <Button variant="outline" size="lg" onClick={goBack}>
                Atrás
              </Button>
            )}
            <Button ref={primaryRef} size="lg" onClick={last ? () => closeOnboarding('completed') : goNext}>
              {welcome ? 'Comenzar' : last ? 'Terminar' : 'Siguiente'}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/**
 * Bienvenida y tutorial de primera visita (T-036). Vive en el shell, por encima de las páginas. No depende de la API ni de las fases
 * internas del arranque: espera solo a que el arranque técnico termine (`bootGate`, con su tope de seguridad) y a un respiro. La primera
 * visita se ofrece sola; después solo se abre a mano (`openOnboarding('manual')`, p. ej. el botón de ayuda de la cabecera).
 */
export function OnboardingHost() {
  const state = useOnboarding()

  useEffect(() => {
    if (autoStarted || !shouldAutoStart(readOnboardingRecord())) return
    setOnboardingPending(true) // los consejos automáticos esperan: ninguno se cuela entre el boot y la bienvenida
    let timer = 0
    const stop = bootGate.whenDone(() => {
      timer = window.setTimeout(() => {
        if (getOnboarding().open) return // ya lo abrió el usuario a mano durante el arranque: no se reinicia ni cambia de modo
        autoStarted = true
        openOnboarding('first')
      }, WELCOME_DELAY_MS)
    })
    return () => {
      stop()
      window.clearTimeout(timer)
      if (!getOnboarding().open) setOnboardingPending(false) // también en StrictMode: el siguiente montaje lo vuelve a decidir
    }
  }, [])

  return state.open ? <OnboardingDialog mode={state.mode} step={state.step} /> : null
}
