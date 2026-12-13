import type { SceneV2 } from './types.ts'
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
export type HistoryEntry = { scene: SceneV2; label: string }
export function createHistory(initial: SceneV2, limit = 100) {
  const max = Math.max(1, Math.floor(limit))
  let past: HistoryEntry[] = []
  let present = copy(initial)
  let future: HistoryEntry[] = []
  return {
    get current(): SceneV2 { return copy(present) },
    get canUndo(): boolean { return past.length > 0 },
    get canRedo(): boolean { return future.length > 0 },
    commit(scene: SceneV2, label: string): SceneV2 {
      const next = copy(scene)
      if (JSON.stringify(next) === JSON.stringify(present)) return copy(present)
      past.push({ scene: present, label }); if (past.length > max) past.shift()
      present = next; future = []; return copy(present)
    },
    undo(): SceneV2 | undefined {
      const prior = past.pop()
      if (!prior) return
      future.push({ scene: present, label: prior.label })
      present = prior.scene
      return copy(present)
    },
    redo(): SceneV2 | undefined {
      const next = future.pop()
      if (!next) return
      past.push({ scene: present, label: next.label })
      if (past.length > max) past.shift()
      present = next.scene
      return copy(present)
    },
    reset(scene: SceneV2): void { present = copy(scene); past = []; future = [] },
  }
}
