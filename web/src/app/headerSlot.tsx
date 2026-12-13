import { createContext, useContext, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

const HeaderSlotContext = createContext<{ target: HTMLElement | null; setTarget: (el: HTMLElement | null) => void }>({ target: null, setTarget: () => undefined })

export function HeaderSlotProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  return <HeaderSlotContext.Provider value={{ target, setTarget }}>{children}</HeaderSlotContext.Provider>
}

/** Lo usa la cabecera: `<div ref={useHeaderSlotRef()} />` marca dónde se pintan las acciones de la página. */
export const useHeaderSlotRef = () => useContext(HeaderSlotContext).setTarget

/**
 * Acciones de la página en la cabecera global, sin tocar el router: `<PageHeaderActions><Button/></PageHeaderActions>`.
 * Se montan con la página y desaparecen al navegar. No renderiza nada hasta que la cabecera existe.
 */
export function PageHeaderActions({ children }: { children: ReactNode }) {
  const { target } = useContext(HeaderSlotContext)
  return target ? createPortal(children, target) : null
}
