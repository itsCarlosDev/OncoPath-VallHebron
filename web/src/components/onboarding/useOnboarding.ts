import { useSyncExternalStore } from 'react'
import { getOnboarding, isOnboardingActive, subscribe } from './onboardingStore'

// Ganchos de React separados del almacén: así `onboardingStore.ts` es lógica pura y sus tests no necesitan `react`.
export const useOnboarding = () => useSyncExternalStore(subscribe, getOnboarding, getOnboarding)
export const useOnboardingActive = () => isOnboardingActive(useOnboarding())
