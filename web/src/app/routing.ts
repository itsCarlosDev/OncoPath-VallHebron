// Lógica pura del router (sin React ni DOM): testeable con `node --test tests/web/`.

/** Quita parámetros, hash y la barra final; `''` es `/`. No cambia mayúsculas: las rutas distinguen caso. */
export function normalizePath(input: string): string {
  const path = input.split(/[?#]/, 1)[0] ?? ''
  const trimmed = path.length > 1 ? path.replace(/\/+$/, '') : path
  return trimmed === '' ? '/' : trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

export function matchRoute<T extends { path: string }>(routes: readonly T[], pathname: string): T | undefined {
  const path = normalizePath(pathname)
  return routes.find((route) => normalizePath(route.path) === path)
}

type ClickLike = {
  button: number
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  defaultPrevented: boolean
}

/** Un clic se gestiona sin recarga solo si es un clic simple y el destino es interno (se conserva abrir en pestaña nueva). */
export function shouldHandleClick(event: ClickLike, target: string | null | undefined): boolean {
  if (event.defaultPrevented || event.button !== 0) return false
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  return target == null || target === '' || target === '_self'
}

export function isInternalHref(href: string): boolean {
  return href.startsWith('/') && !href.startsWith('//')
}
