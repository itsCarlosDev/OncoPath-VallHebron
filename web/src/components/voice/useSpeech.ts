import { useSyncExternalStore } from 'react'
import * as speechStore from './speechStore'

/** Estado compartido de la voz del asistente (ver `speechStore.ts`). Todas las instancias ven lo mismo. */
export function useSpeechState() {
  return useSyncExternalStore(speechStore.subscribe, speechStore.getState, speechStore.getState)
}

export const speechActions = {
  speak: speechStore.speak,
  preview: speechStore.preview,
  stop: speechStore.stop,
  setVoice: speechStore.setVoice,
  setRate: speechStore.setRate,
  setPitch: speechStore.setPitch,
  setAllowRemote: speechStore.setAllowRemote,
  refreshNeural: speechStore.refreshNeural,
}
