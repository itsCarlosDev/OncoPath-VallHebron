// Señal «el arranque (Liquid Intelligence) ha terminado». Lo que se anima por debajo del overlay del boot no se ve: el
// mapa espera a esta señal para empezar su animación. Sin boot montado (navegación interna, /?boot-preview) no hay espera.
// Fábrica con dependencias inyectadas para poder probarla sin navegador (`tests/web/bootGate.test.ts`).

export const BOOT_DONE_EVENT = 'app:boot-done'
/** Si el arranque no avisa (error, pestaña en segundo plano) no se bloquea la animación para siempre. */
export const BOOT_MAX_WAIT_MS = 6000

type Root = { dataset: Record<string, string | undefined> }
type Target = Pick<EventTarget, 'addEventListener' | 'removeEventListener' | 'dispatchEvent'>
type Timers = { set: (fn: () => void, ms: number) => unknown; clear: (id: unknown) => void }

export function createBootGate(root: Root, target: Target, timers: Timers, makeEvent: (name: string) => Event) {
  return {
    /** El arranque se ha montado y aún no ha terminado. */
    isRunning: () => root.dataset.boot === 'running',
    markRunning() {
      root.dataset.boot = 'running'
    },
    markDone() {
      root.dataset.boot = 'done'
      target.dispatchEvent(makeEvent(BOOT_DONE_EVENT))
    },
    /** Llama a `cb` ya mismo si no hay arranque en curso; si lo hay, al terminar (o tras `BOOT_MAX_WAIT_MS`). Devuelve la cancelación. */
    whenDone(cb: () => void, maxWaitMs = BOOT_MAX_WAIT_MS): () => void {
      if (root.dataset.boot !== 'running') {
        cb()
        return () => undefined
      }
      let finished = false
      const finish = () => {
        if (finished) return
        finished = true
        target.removeEventListener(BOOT_DONE_EVENT, finish)
        timers.clear(timer)
        cb()
      }
      const timer = timers.set(finish, maxWaitMs)
      target.addEventListener(BOOT_DONE_EVENT, finish)
      return () => {
        finished = true
        target.removeEventListener(BOOT_DONE_EVENT, finish)
        timers.clear(timer)
      }
    },
  }
}

const browserTimers: Timers = { set: (fn, ms) => window.setTimeout(fn, ms), clear: (id) => window.clearTimeout(id as number) }
export const bootGate = createBootGate(
  { get dataset() { return document.documentElement.dataset } },
  {
    addEventListener: (type, listener) => window.addEventListener(type, listener as EventListener),
    removeEventListener: (type, listener) => window.removeEventListener(type, listener as EventListener),
    dispatchEvent: (event) => window.dispatchEvent(event),
  },
  browserTimers,
  (name) => new Event(name),
)
