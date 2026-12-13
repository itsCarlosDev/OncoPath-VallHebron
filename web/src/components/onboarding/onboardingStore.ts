import { clampStep, loadOnboarding, nextStep, prevStep, saveOnboarding, statusToSave } from './onboardingPolicy.ts'
import type { CloseReason } from './onboardingPolicy.ts'

/**
 * Estado de la bienvenida y el tutorial (T-036): un almacén mínimo fuera de React para que lo compartan el diálogo, el botón de ayuda
 * de la cabecera y los coachmarks (que se suspenden mientras `active`). `pending` cubre el hueco entre decidir que toca la primera
 * visita y abrir el diálogo: así ningún consejo automático se cuela en medio.
 */
export type OnboardingState = {
  open: boolean
  /** `first` = bienvenida automática de la primera visita; `manual` = reabierto por el usuario (nunca toca el registro). */
  mode: 'first' | 'manual'
  /** 0 = bienvenida; 1..3 = pasos del tutorial. */
  step: number
  pending: boolean
}

const CLOSED: OnboardingState = { open: false, mode: 'first', step: 0, pending: false }
let state: OnboardingState = CLOSED
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const set = (next: OnboardingState) => {
  state = next
  emit()
}

const safeStorage = () => {
  try {
    return window.localStorage
  } catch {
    return null // acceso bloqueado
  }
}

export const getOnboarding = () => state
export const isOnboardingActive = (s: OnboardingState = state) => s.open || s.pending
export const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** La primera visita está decidida y el diálogo aún no se ha abierto (los consejos esperan). */
export const setOnboardingPending = (pending: boolean) => {
  if (state.pending !== pending) set({ ...state, pending })
}

export function openOnboarding(mode: 'first' | 'manual') {
  set({ open: true, mode, step: 0, pending: false })
}

export const goNext = () => set({ ...state, step: nextStep(state.step) })
export const goBack = () => set({ ...state, step: prevStep(state.step) })
export const goTo = (step: number) => set({ ...state, step: clampStep(step) })

/** Cierra el diálogo. En la primera visita guarda «completado» u «omitido»; reabierto a mano no escribe nada. Un fallo de almacenamiento no impide cerrar. */
export function closeOnboarding(reason: CloseReason) {
  const status = statusToSave(state.mode, reason)
  if (status) saveOnboarding(status, safeStorage())
  set({ ...CLOSED })
}

/** ¿Hay que ofrecer la bienvenida automática? Lee el registro local con tolerancia a fallos. */
export const readOnboardingRecord = () => loadOnboarding(safeStorage())

/** Solo para pruebas. */
export const resetOnboardingStore = () => {
  state = CLOSED
  listeners.clear()
}
