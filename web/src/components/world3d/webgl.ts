// Detección realista de WebGL (crea un contexto de prueba y lo libera) y preferencias del dispositivo. Sin three.
export function detectWebGL(): boolean {
  try {
    if (typeof document === 'undefined') return false
    const canvas = document.createElement('canvas')
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | WebGL2RenderingContext | null
    if (!gl || typeof gl.getParameter !== 'function' || gl.isContextLost()) return false
    gl.getExtension('WEBGL_lose_context')?.loseContext() // libera el contexto de prueba
    return true
  } catch {
    return false
  }
}

export const isMobileDevice = (): boolean => {
  try {
    return window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 640
  } catch {
    return false
  }
}

export const prefersReducedMotion = (): boolean => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}
