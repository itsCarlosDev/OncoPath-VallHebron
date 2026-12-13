import { createContext, useContext } from 'react'

export type DockLayout = {
  /** Sidebar de escritorio expandido (en móvil es un drawer y no cuenta). */
  sidebarExpanded: boolean
  /** Hay un panel modal encima (drawer móvil): el dock no recibe clics ni foco. */
  inert: boolean
  /**
   * Otro overlay (p. ej. el menú de perfil) necesita el espacio inferior: con el dock en reposo se minimiza temporalmente.
   * Para sumar otro overlay basta con incluirlo en este booleano desde AppShell (no hay un gestor aparte).
   */
  overlayOpen: boolean
  /** Viewport móvil (< md): el dock en reposo es una barra inferior compacta. */
  compact: boolean
}

export const DockLayoutContext = createContext<DockLayout>({ sidebarExpanded: false, inert: false, overlayOpen: false, compact: false })
export const useDockLayout = () => useContext(DockLayoutContext)
