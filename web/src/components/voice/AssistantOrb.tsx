import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import NodyHeroCanvas from '../nody/NodyHeroCanvas'
import { cn } from '@/lib/utils'
import { nodyStateFor } from './assistantNody'
import type { AssistantPhase } from './speechPrefs'

/**
 * Núcleo visual del asistente en el dock (T-036): el MISMO Nody que la bienvenida (NodyHero, arte de la variante A en Canvas 2D) con
 * las texturas reducidas de 256 px (`hero-s`, 36 KB), en el hueco de 44 px que ocupaba el orbe de Liquid Intelligence. Un SVG redibujado
 * (NodyMini) se descartó: parecía otro personaje, y medido en reposo el Hero reducido no cuesta más (ver la tarjeta T-036). Conserva el contrato de antes: la envoltura con `data-orb-slot`, `data-speaking` y `data-phase`, el aro de estado, y las mismas props. Es decorativo
 * (`aria-hidden`): el estado del asistente sigue anunciándose con el texto del dock, no con la mascota.
 *
 * Qué significan las props (ver `assistantNody.ts`): `active` = el usuario está capturando voz; `speaking` = se detecta voz del usuario
 * (no la de la IA); `phase` = fase de la IA; `error` = error real del micrófono. El estado de Nody sale de ellas, con prioridad
 * escucha > error > procesando > respuesta > atención > reposo. La escucha usa el nivel REAL del micrófono (`levelRef`); la respuesta
 * hablada es un estado, nunca una amplitud inventada (Web Speech no expone audio medible).
 */

/** Topes de fotogramas del dock (los mismos que tenía el orbe): 30 en reposo y 60 durante la transición. */
export const ORB_IDLE_FPS = 30
export const ORB_MORPH_FPS = 60
/**
 * Encaje de Nodi en el hueco de 44 px: el lienzo es algo mayor que el hueco (se centra y desborda sin tocar el layout) y el personaje se
 * escala dentro de él con su silueta centrada. Así el cuerpo mide ~45 px; el mismo tamaño en el botón flotante y en el panel: sin salto al cambiar entre ambos, los lóbulos no rozan el aro y, al escuchar, las ondas laterales
 * caben dentro del círculo (con el arte a tamaño completo quedaban recortadas en el borde del lienzo y a medio píxel de grosor).
 */
export const ORB_ART_SIZE = 56
export const ORB_ART_FIT = 1

export function AssistantOrb({
  active,
  speaking = false,
  phase = null,
  error = false,
  levelRef,
  className,
  fps = ORB_IDLE_FPS,
  floating = false,
}: {
  active: boolean
  speaking?: boolean
  /** Fase de la IA (no del usuario). El micrófono manda: con `active` se ignora. */
  phase?: AssistantPhase
  /** Error real del micrófono. */
  error?: boolean
  levelRef: RefObject<number>
  /**
   * Amplitud REAL de la voz del asistente (solo con la voz neuronal local; Web Speech no la expone). Se acepta para mantener el contrato del dock, pero
   * Nodi NO la usa: en `responding` es una animación de estado (sin lip-sync). La luz del borde (`VoiceEdgeVisualizer`) sí sigue esta amplitud.
   */
  outputLevelRef?: RefObject<number>
  className?: string
  /** Tope de fotogramas: 30 en reposo y 60 mientras dura la transición del dock (el mismo contrato que tenía el orbe). */
  fps?: number
  /** Launcher B+ (dock minimizado): Nodi flotante, sin aros de estado, sombras ni fondo. El estado se lee en su expresión, no en un marco. */
  floating?: boolean
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [attention, setAttention] = useState(false)
  // Atención: el puntero o el foco están en el botón que contiene a Nody (en el panel abierto no hay botón: sigue en reposo).
  useEffect(() => {
    const host = ref.current?.closest('button')
    if (!host) return
    const on = () => setAttention(true)
    const off = () => setAttention(false)
    // El foco solo cuenta si es de teclado: al cerrar el panel el foco vuelve al botón sin que nadie lo pida y Nody no debe quedarse atento.
    const onFocus = () => setAttention(host.matches(':focus-visible'))
    host.addEventListener('pointerenter', on)
    host.addEventListener('pointerleave', off)
    host.addEventListener('focusin', onFocus)
    host.addEventListener('focusout', off)
    return () => {
      host.removeEventListener('pointerenter', on)
      host.removeEventListener('pointerleave', off)
      host.removeEventListener('focusin', onFocus)
      host.removeEventListener('focusout', off)
    }
  }, [])

  const state = useMemo(() => nodyStateFor({ micOn: active, phase, error, attention }), [active, phase, error, attention])
  const talking = !active && (phase === 'speaking' || phase === 'paused')
  const processing = !active && phase === 'processing'
  return (
    <span
      ref={ref}
      aria-hidden="true"
      data-orb-slot
      data-nody-state={state}
      data-speaking={speaking ? 'true' : 'false'}
      data-phase={active ? 'listening' : (phase ?? 'idle')}
      className={cn(
        'pointer-events-none relative grid size-11 shrink-0 place-items-center rounded-full',
        !floating && 'ring-1 transition-[box-shadow,--tw-ring-color] duration-500',
        floating
          ? ''
          : active
          ? 'ring-ring/70 shadow-[0_0_22px_rgba(8,145,178,0.3)]'
          : error
            ? 'ring-rose-500/60 shadow-[0_0_16px_rgba(225,29,72,0.25)]'
            : talking
              ? 'ring-teal-600/70 shadow-[0_0_20px_rgba(13,148,136,0.3)]'
              : processing
                ? 'animate-pulse ring-sky-500/60 shadow-[0_0_16px_rgba(14,165,233,0.3)] motion-reduce:animate-none'
                : 'ring-transparent shadow-[0_0_0_rgba(8,145,178,0)]', // en reposo sin aro propio: el círculo ya lo pone el botón o el panel
        // Fondo de asiento (solo en el panel): un resplandor suave detrás de Nodi para que no flote sobre la superficie.
        !floating && 'bg-[radial-gradient(circle_at_50%_52%,rgba(14,116,144,0.14),transparent_72%)]',
        className,
      )}
    >
      {/* `pointer-events-none` en la envoltura y en el SVG: Nody nunca captura clics destinados al botón que lo contiene. */}
      <NodyHeroCanvas
        size={ORB_ART_SIZE}
        fit={ORB_ART_FIT}
        center
        state={state}
        levelRef={levelRef}
        maxFps={fps}
        className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
      />
    </span>
  )
}
