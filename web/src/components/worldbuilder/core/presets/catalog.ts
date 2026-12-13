import { desert } from './desert.ts'
import { nature } from './nature.ts'
import { vallHebron, VALL_HEBRON_PRESET_ID } from './vallHebron.ts'
import { village } from './village.ts'
import type { SceneV2 } from '../types.ts'

const presets: Readonly<Record<string, { scene: SceneV2; label?: string }>> = {
  village: { scene: village },
  desert: { scene: desert, label: 'Desierto' },
  nature: { scene: nature, label: 'Naturaleza' },
  [VALL_HEBRON_PRESET_ID]: { scene: vallHebron },
}

export function listPresets(): Array<{ id: string; name: string; label: string }> {
  return Object.entries(presets).map(([id, { scene, label }]) => ({
    id, name: scene.name, label: label ?? scene.name,
  }))
}

export function getPreset(id: string): SceneV2 | undefined {
  const scene = Object.hasOwn(presets, id) ? presets[id].scene : undefined
  return scene ? structuredClone(scene) : undefined
}
