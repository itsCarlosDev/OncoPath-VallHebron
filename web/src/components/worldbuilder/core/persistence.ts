import { getPreset } from './presets/catalog.ts'
import { validateScene } from './sceneSchema.ts'
import type { Registry } from './registry.ts'
import type { SceneV2 } from './types.ts'
import { MAX_SLOT_BYTES } from './limits.ts'
export { MAX_SLOT_BYTES } from './limits.ts'

export interface StorageAdapter {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export type PersistenceResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string }

function browserStorage(): StorageAdapter | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

function stable(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stable).join(',')}]`
  }

  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const pairs = Object.keys(record).sort().map((key) =>
      `${JSON.stringify(key)}:${stable(record[key])}`,
    )
    return `{${pairs.join(',')}}`
  }

  return JSON.stringify(value) ?? 'null'
}

function byteSize(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

function validateSlot(slot: string): string | undefined {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(slot)) {
    return 'nombre de slot no valido'
  }
  return undefined
}

export function createPersistence(
  registry: Registry,
  adapter: StorageAdapter | undefined = browserStorage(),
  prefix = 'crowdflow.worldbuilder.',
) {
  function save(slot: string, scene: SceneV2): PersistenceResult<void> {
    try {
      if (!adapter) return { ok: false, error: 'almacenamiento no disponible' }
      const slotError = validateSlot(slot)
      if (slotError) return { ok: false, error: slotError }

      const checked = validateScene(scene, registry)
      if (!checked.ok) return { ok: false, error: checked.errors.join('; ') }

      const text = stable(checked.scene)
      if (byteSize(text) > MAX_SLOT_BYTES) {
        return { ok: false, error: 'escena excede el tamano maximo por slot' }
      }

      adapter.setItem(prefix + slot, text)
      return { ok: true, value: undefined }
    } catch {
      return { ok: false, error: 'no se pudo guardar el slot' }
    }
  }

  function load(slot: string): PersistenceResult<SceneV2> {
    try {
      if (!adapter) return { ok: false, error: 'almacenamiento no disponible' }
      const slotError = validateSlot(slot)
      if (slotError) return { ok: false, error: slotError }

      const key = prefix + slot
      const text = adapter.getItem(key)
      if (!text) return { ok: false, error: 'slot vacio o inexistente' }
      if (byteSize(text) > MAX_SLOT_BYTES) {
        adapter.removeItem(key)
        return { ok: false, error: 'slot demasiado grande y descartado' }
      }

      const parsed = parseStoredScene(text, key, adapter)
      if (!parsed.ok) return parsed

      const checked = validateScene(parsed.value, registry)
      if (!checked.ok) {
        adapter.removeItem(key)
        return {
          ok: false,
          error: `slot corrupto y descartado: ${checked.errors.join('; ')}`,
        }
      }

      return { ok: true, value: checked.scene }
    } catch {
      return { ok: false, error: 'no se pudo recuperar el slot' }
    }
  }

  function remove(slot: string): PersistenceResult<void> {
    try {
      if (!adapter) return { ok: false, error: 'almacenamiento no disponible' }
      const slotError = validateSlot(slot)
      if (slotError) return { ok: false, error: slotError }
      adapter.removeItem(prefix + slot)
      return { ok: true, value: undefined }
    } catch {
      return { ok: false, error: 'no se pudo borrar el slot' }
    }
  }

  return { save, load, remove }
}

function parseStoredScene(
  text: string,
  key: string,
  adapter: StorageAdapter,
): PersistenceResult<unknown> {
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    adapter.removeItem(key)
    return { ok: false, error: 'slot corrupto y descartado' }
  }
}

export function exportScene(
  scene: SceneV2,
  registry: Registry,
): PersistenceResult<string> {
  const checked = validateScene(scene, registry)
  if (!checked.ok) return { ok: false, error: checked.errors.join('; ') }
  return { ok: true, value: stable(checked.scene) }
}

export function importScene(
  text: string,
  registry: Registry,
): PersistenceResult<SceneV2> {
  if (typeof text !== 'string' || byteSize(text) > MAX_SLOT_BYTES) {
    return { ok: false, error: 'texto de importacion excede el tamano maximo' }
  }

  try {
    const parsed: unknown = JSON.parse(text)
    const checked = validateScene(parsed, registry)
    return checked.ok
      ? { ok: true, value: checked.scene }
      : { ok: false, error: checked.errors.join('; ') }
  } catch {
    return { ok: false, error: 'JSON de importacion no valido' }
  }
}

export function restoreDefault(registry: Registry): PersistenceResult<SceneV2> {
  const scene = getPreset('village')
  if (!scene) return { ok: false, error: 'preset por defecto no disponible' }

  const checked = validateScene(scene, registry)
  if (checked.ok) return { ok: true, value: checked.scene }
  return {
    ok: false,
    error: `preset por defecto no valido: ${checked.errors.join('; ')}`,
  }
}
