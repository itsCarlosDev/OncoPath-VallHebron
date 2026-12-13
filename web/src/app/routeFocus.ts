// Foco tras una navegación entre rutas: lógica pura (sin DOM propio) para poder probarla con `node --test`.
// El shell lleva el foco al `<main>` solo cuando es seguro y útil: nunca en la carga inicial ni sin cambio real de ruta, y no
// le quita el foco a un diálogo, un campo de texto o un menú que el usuario está usando (p. ej. el compositor del AI Dock).

/** Dónde está el foco justo después de cambiar de ruta. */
export type FocusContext = 'none' | 'navigation' | 'content' | 'dialog' | 'field' | 'other'

/** Lo único que se necesita de un elemento: `closest` (existe en `Element`). */
export interface FocusProbe {
  closest(selector: string): unknown
}

const DIALOG = '[role="dialog"],[role="alertdialog"],[aria-modal="true"],dialog[open],[data-more-sheet]'
const FIELD = 'input,textarea,select,[contenteditable=""],[contenteditable="true"],[role="textbox"],[role="combobox"],[role="menu"],[role="listbox"]'
const NAVIGATION = 'nav,aside,header,[role="navigation"]'

/** Clasifica el elemento con foco. `body` es `document.body`; `main`, el contenedor del contenido enrutado. */
export function focusContext(active: FocusProbe | null, body: unknown, main: { contains(other: unknown): boolean } | null): FocusContext {
  if (active === null || active === body) return 'none'
  if (active.closest(DIALOG)) return 'dialog'
  if (active.closest(FIELD)) return 'field'
  if (main?.contains(active)) return 'content'
  if (active.closest(NAVIGATION)) return 'navigation'
  return 'other'
}

interface FocusDecision {
  /** Primera ejecución del efecto del shell (carga inicial): no se mueve el foco. */
  initialRender: boolean
  /** La ruta cambió respecto a la anterior (también filtra la doble ejecución de StrictMode). */
  routeChanged: boolean
  context: FocusContext
}

/** ¿Hay que llevar el foco al `<main>`? Sí si cambió la ruta y el foco no está en algo que el usuario esté manejando. */
export function shouldMoveFocusToMain({ initialRender, routeChanged, context }: FocusDecision): boolean {
  if (initialRender || !routeChanged) return false
  return context === 'none' || context === 'navigation' || context === 'content'
}
