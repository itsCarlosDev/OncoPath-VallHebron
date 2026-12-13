// Dirección del backend FastAPI según dónde corre el frontend. Las ramas nativas quedan inertes en la web.
//
// · Navegador (desarrollo, build web): rutas relativas `/api/...`, como siempre. El proxy de Vite (o el servidor que sirva el build) las
//   resuelve; `VITE_API_BASE_URL` se IGNORA aquí para no cambiar el comportamiento actual.
// · App nativa (Capacitor, iOS/Android): el WebView NO tiene un servidor propio detrás de `/api`, y `127.0.0.1` sería el propio móvil.
//   La app necesita una URL HTTPS explícita del backend autorizado, fijada al compilar con `VITE_API_BASE_URL`. Es una URL pública,
//   no un secreto: no pongas claves, tokens ni credenciales en variables `VITE_*` (acaban dentro del paquete). Sin URL válida no se
//   inventa ninguna respuesta: las llamadas fallan con un mensaje claro y la interfaz muestra su estado de error habitual.
//
// Lógica pura (sin DOM) salvo `currentBackend()`: se prueba con `node --test tests/web/`.

/** Resultado de interpretar la configuración del backend. */
export type BackendConfig =
  | { kind: 'relative' }
  | { kind: 'absolute'; base: string }
  | { kind: 'missing'; message: string }
  | { kind: 'invalid'; message: string }

/** El backend no está configurado (o la URL no es válida) en la app nativa: no se intenta ninguna petición. */
export class BackendConfigError extends Error {}

/** Interpreta `VITE_API_BASE_URL`. En navegador siempre es relativo; en nativo exige una URL `https:` sin credenciales. */
export function resolveBackend(native: boolean, raw: string | undefined): BackendConfig {
  if (!native) return { kind: 'relative' }
  const text = (raw ?? '').trim()
  if (text === '') {
    return {
      kind: 'missing',
      message: 'Esta app no tiene un backend configurado. Compílala con VITE_API_BASE_URL=https://….',
    }
  }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { kind: 'invalid', message: 'VITE_API_BASE_URL no es una URL válida.' }
  }
  if (url.protocol !== 'https:') return { kind: 'invalid', message: 'VITE_API_BASE_URL debe usar https:// (la app instalada no admite tráfico sin cifrar).' }
  if (url.username || url.password) return { kind: 'invalid', message: 'VITE_API_BASE_URL no puede llevar usuario ni contraseña.' }
  if (url.search || url.hash) return { kind: 'invalid', message: 'VITE_API_BASE_URL no puede llevar parámetros ni fragmento.' }
  if (isLoopbackHost(url.hostname)) {
    return {
      kind: 'invalid',
      message: 'VITE_API_BASE_URL no puede apuntar a localhost/127.0.0.1/::1: dentro de la app instalada serían el propio móvil (o el origen de la app), no tu ordenador. Usa el dominio HTTPS del backend autorizado (docs/MOBILE.md).',
    }
  }
  return { kind: 'absolute', base: `${url.origin}${url.pathname.replace(/\/+$/, '')}` }
}

/** Destinos de bucle local (localhost, 127.0.0.0/8, 0.0.0.0, ::1, ::, y sus formas IPv6 mapeadas). `URL` ya normaliza `127.1`, `2130706433`, etc. */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (/^127\./.test(host) || host === '0.0.0.0') return true
  if (host === '::1' || host === '::') return true
  return /^::ffff:(7f[0-9a-f]{2}|0{1,4}):/.test(host) // IPv4 mapeada: ::ffff:127.x.x.x → ::ffff:7fxx:…, ::ffff:0.0.0.0 → ::ffff:0:0
}

const isRelativePath = (path: string) => path.startsWith('/') && !path.startsWith('//')

/** URL final de una petición HTTP. Lanza `BackendConfigError` si la app nativa no tiene un backend válido. */
export function buildApiUrl(config: BackendConfig, path: string): string {
  if (!isRelativePath(path)) throw new Error(`Ruta de API no válida: ${path}`)
  if (config.kind === 'relative') return path
  if (config.kind === 'absolute') return `${config.base}${path}`
  throw new BackendConfigError(config.message)
}

/** URL final de un WebSocket; `location` solo se usa en navegador (mismo host y esquema que la página). */
export function buildWsUrl(config: BackendConfig, path: string, location: { protocol: string; host: string }): string {
  if (!isRelativePath(path)) throw new Error(`Ruta de API no válida: ${path}`)
  if (config.kind === 'relative') return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${path}`
  if (config.kind === 'absolute') return `${config.base.replace(/^https:/, 'wss:')}${path}`
  throw new BackendConfigError(config.message)
}

// ---- Entorno real (navegador/WebView) ------------------------------------------------------------------------------------------------

type CapacitorGlobal = { isNativePlatform?: () => boolean }

/** `true` dentro del WebView de Capacitor. Capacitor inyecta `window.Capacitor`; no hace falta importar su paquete en el bundle web. */
export function isNativeApp(): boolean {
  const capacitor = (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor
  return capacitor?.isNativePlatform?.() === true
}

export function currentBackend(): BackendConfig {
  const raw = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL
  return resolveBackend(isNativeApp(), raw)
}

export const apiUrl = (path: string): string => buildApiUrl(currentBackend(), path)
export const wsUrl = (path: string): string => buildWsUrl(currentBackend(), path, window.location)

/**
 * Mensaje para un fallo de conexión. Sin backend válido en nativo explica la configuración; con backend, habla de red/HTTPS/CORS;
 * en navegador conserva el texto de siempre (API local en el puerto 8000).
 */
export function unreachableMessage(error: unknown, browserMessage: string): string {
  if (error instanceof BackendConfigError) return error.message
  return isNativeApp() ? 'No se pudo conectar con el backend configurado. Comprueba la conexión, que sea HTTPS y que acepte este origen (CORS).' : browserMessage
}
