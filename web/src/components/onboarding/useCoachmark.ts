import { useCallback, useEffect, useRef, useState } from 'react'
import { bootGate } from '@/lib/bootGate'
import { useOnboardingActive } from './useOnboarding'
import { loadRecord, recordDismissed, recordShown, recordUsed, saveRecord, shouldShow } from './coachmarkPolicy'

/** Espera tras el fin del arranque y tras cumplirse las condiciones: que no aparezca de golpe con el fundido del boot. */
const SETTLE_MS = 700
/** El bocadillo se retira solo si nadie interactúa (cuenta como mostrado, no como descartado). */
const AUTO_HIDE_MS = 20000

/** Consejos ya resueltos EN ESTA SESIÓN de la página (mostrados, retirados o usados): no se repiten al navegar ni al alternar el sidebar. */
const settledThisSession = new Set<string>()

const safeStorage = () => {
  try {
    return window.localStorage
  } catch {
    return null // acceso bloqueado
  }
}

/**
 * Solo desarrollo: vista previa del consejo. Es un modo INDEPENDIENTE: fuerza la presentación y nunca lee ni escribe el
 * registro real (descartado/usado/veces mostrado), ni la memoria de sesión, ni ninguna preferencia. Al cerrarlo (X, Escape,
 * acción, retirada automática o cambio de condiciones) todo vuelve al estado real del usuario. Disparadores: el botón de
 * `/showcase` o `?coachmark` en la URL.
 */
export const COACHMARK_PREVIEW_EVENT = 'coachmark:preview'

export function previewCoachmark(id: string) {
  if (!import.meta.env.DEV) return
  window.dispatchEvent(new CustomEvent(COACHMARK_PREVIEW_EVENT, { detail: id }))
}

const urlWantsPreview = (id: string) => {
  if (!import.meta.env.DEV || typeof window === 'undefined') return false
  const wanted = new URLSearchParams(window.location.search).get('coachmark')
  return wanted !== null && (wanted === '' || wanted === id)
}

type Options = {
  id: string
  /** Condiciones de la interfaz que permiten mostrarlo AHORA. Si dejan de cumplirse, se retira y no vuelve en esta sesión. */
  eligible: boolean
  /** Condiciones mínimas para la VISTA PREVIA (más laxas: ignora, p. ej., que ya exista un borrador). Por defecto, `eligible`. */
  previewEligible?: boolean
  reminderAfterMs?: number
}

/**
 * Estado de un coachmark: aparece (una vez por sesión) cuando `eligible`, tras el fin del arranque y un breve asentamiento,
 * según la política de `coachmarkPolicy`. `dismiss()` = el usuario lo cerró (no se insiste); `markUsed()` = ya usó la función.
 * En vista previa (solo desarrollo) `visible` se fuerza sin tocar el historial: ver `COACHMARK_PREVIEW_EVENT`.
 */
export function useCoachmark({ id, eligible, previewEligible = eligible, reminderAfterMs }: Options) {
  const [visible, setVisible] = useState(false)
  const [previewing, setPreviewing] = useState(() => urlWantsPreview(id))
  const [previewTick, setPreviewTick] = useState(0)
  // Mientras la bienvenida o el tutorial están abiertos (o a punto de abrirse), los consejos automáticos se SUSPENDEN: ni se muestran,
  // ni se marcan como descartados o usados. Al terminar, si aún no se habían resuelto, siguen su curso normal.
  const onboardingActive = useOnboardingActive()
  const visibleRef = useRef(false)
  visibleRef.current = visible
  const previewingRef = useRef(false)
  previewingRef.current = previewing

  /** Termina la vista previa SIN persistir nada. */
  const endPreview = useCallback(() => {
    setVisible(false)
    setPreviewing(false)
  }, [])

  const settle = useCallback(
    (kind: 'dismissed' | 'used' | 'closed') => {
      settledThisSession.add(id)
      if (kind !== 'closed') {
        const storage = safeStorage()
        const record = loadRecord(id, storage)
        saveRecord(id, kind === 'dismissed' ? recordDismissed(record) : recordUsed(record), storage)
      }
      setVisible(false)
    },
    [id],
  )

  useEffect(() => {
    if (!import.meta.env.DEV) return
    const onPreview = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== id) return
      setVisible(false)
      setPreviewing(true)
      setPreviewTick((n) => n + 1) // reinicia también si ya había una vista previa en curso
    }
    window.addEventListener(COACHMARK_PREVIEW_EVENT, onPreview)
    return () => window.removeEventListener(COACHMARK_PREVIEW_EVENT, onPreview)
  }, [id])

  // Aparición: condiciones + fin del arranque + asentamiento. Cualquier cambio de condiciones cancela lo pendiente.
  useEffect(() => {
    if (onboardingActive) {
      if (visibleRef.current) setVisible(false) // se oculta sin tocar el registro ni la memoria de la sesión
      return
    }
    if (previewing) {
      // Vista previa: ignora el historial y la sesión; nada se guarda. Si dejan de cumplirse las condiciones mínimas, termina.
      if (!previewEligible) {
        if (visibleRef.current) endPreview()
        return
      }
      if (visibleRef.current) return
      let timer = 0
      const stop = bootGate.whenDone(() => {
        timer = window.setTimeout(() => setVisible(true), SETTLE_MS)
      })
      return () => {
        stop()
        window.clearTimeout(timer)
      }
    }
    if (!eligible) {
      // Estaba visible y deja de poder estarlo (sidebar, grabación, drawer…): se retira y no insiste en esta sesión.
      if (visibleRef.current) settle('closed')
      return
    }
    if (visibleRef.current) return
    const storage = safeStorage()
    if (!shouldShow({ record: loadRecord(id, storage), eligible, shownThisSession: settledThisSession.has(id), now: Date.now(), reminderAfterMs })) return
    let timer = 0
    const stop = bootGate.whenDone(() => {
      timer = window.setTimeout(() => {
        const s = safeStorage()
        saveRecord(id, recordShown(loadRecord(id, s), Date.now()), s)
        settledThisSession.add(id) // una vez por sesión, aunque luego se retire por las condiciones
        setVisible(true)
      }, SETTLE_MS)
    })
    return () => {
      stop()
      window.clearTimeout(timer)
    }
  }, [eligible, previewEligible, previewing, previewTick, id, reminderAfterMs, settle, endPreview, onboardingActive])

  // Retirada automática y Escape (solo mientras está visible).
  useEffect(() => {
    if (!visible) return
    const close = () => (previewingRef.current ? endPreview() : settle('closed'))
    const auto = window.setTimeout(close, AUTO_HIDE_MS)
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (previewingRef.current) endPreview()
      else settle('dismissed')
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(auto)
      window.removeEventListener('keydown', onKey)
    }
  }, [visible, settle, endPreview])

  return {
    visible,
    previewing,
    dismiss: useCallback(() => (previewingRef.current ? endPreview() : settle('dismissed')), [settle, endPreview]),
    markUsed: useCallback(() => {
      // En vista previa no se marca nada como «usado» (el historial real no se toca); solo se cierra el bocadillo.
      if (previewingRef.current) {
        if (visibleRef.current) endPreview()
        return
      }
      // Ya usó la función: se guarda aunque el consejo no esté visible (no volverá a salir).
      if (!settledThisSession.has(id) || visibleRef.current) settle('used')
      else {
        const s = safeStorage()
        saveRecord(id, recordUsed(loadRecord(id, s)), s)
      }
    }, [id, settle, endPreview]),
  }
}

/** Solo para pruebas: reinicia la memoria de sesión. */
export const resetCoachmarkSession = () => settledThisSession.clear()
