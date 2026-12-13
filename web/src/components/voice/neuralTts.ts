// Reproductor de la voz neuronal local con Web Audio API. Pide el WAV a `POST /api/tts` (solo loopback), lo decodifica y
// lo reproduce a través de un `AnalyserNode`: el nivel que escribe en `level` es la amplitud REAL de la salida (RMS), no una
// animación de estado. Sin DOM propio: todo lo del navegador entra por `deps`, así que se prueba con `node --test`.
//
// Garantías: cada `play` cancela el anterior (fetch abortado, fuente parada, bucle de nivel detenido); los eventos de un
// `play` anterior se ignoran; `stop()` es idempotente y deja `level.current` en 0; nunca se reproduce nada por sí solo.

import { apiUrl } from '../../lib/apiBase.ts'

export type NeuralFailureKind = 'unavailable' | 'busy' | 'network' | 'decode' | 'playback' | 'rejected'
export type NeuralFailure = { kind: NeuralFailureKind; message: string }

export type NeuralRequest = { text: string; voice: string; speed: number }
export type NeuralEvents = { onStart: () => void; onEnd: () => void; onError: (failure: NeuralFailure) => void }

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  arrayBuffer(): Promise<ArrayBuffer>
  json(): Promise<unknown>
}>

export type AnalyserLike = { fftSize: number; getFloatTimeDomainData(array: Float32Array<ArrayBuffer>): void; connect(node: unknown): void; disconnect(): void }
export type SourceLike = { buffer: unknown; onended: (() => void) | null; connect(node: unknown): void; disconnect(): void; start(): void; stop(): void }
export type ContextLike = {
  state: string
  destination: unknown
  resume(): Promise<void>
  close(): Promise<void>
  decodeAudioData(data: ArrayBuffer): Promise<unknown>
  createBufferSource(): SourceLike
  createAnalyser(): AnalyserLike
}

export type NeuralDeps = {
  fetch: FetchLike
  createContext: () => ContextLike
  /** Programa el siguiente muestreo del nivel; devuelve cómo cancelarlo. */
  schedule: (fn: () => void) => () => void
}

/** Ganancia RMS → 0..1. La voz hablada ronda 0,05–0,2 de RMS; ×2,8 la lleva al rango útil (medido en Chrome con Piper: media ≈0,4 y picos ≈0,8) de la luz y los puntos. */
export const LEVEL_GAIN = 2.8

export function rmsOf(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / samples.length)
}

export const levelFromRms = (rms: number) => Math.min(1, Math.max(0, Number.isFinite(rms) ? rms * LEVEL_GAIN : 0))

/** Ataque rápido y caída más lenta, para que las sílabas se vean sin parpadeo. */
export const smoothLevel = (previous: number, target: number) => previous + (target - previous) * (target > previous ? 0.6 : 0.25)

function defaultDeps(): NeuralDeps {
  const g = globalThis as unknown as {
    fetch?: NeuralDeps['fetch']
    AudioContext?: new () => ContextLike
    webkitAudioContext?: new () => ContextLike
    requestAnimationFrame?: (cb: () => void) => number
    cancelAnimationFrame?: (id: number) => void
  }
  return {
    fetch: (url, init) => {
      if (!g.fetch) return Promise.reject(new Error('fetch no disponible'))
      return g.fetch(url, init)
    },
    createContext: () => {
      const Ctor = g.AudioContext ?? g.webkitAudioContext
      if (!Ctor) throw new Error('Web Audio no disponible')
      return new Ctor()
    },
    schedule: (fn) => {
      if (g.requestAnimationFrame && g.cancelAnimationFrame) {
        const id = g.requestAnimationFrame(fn)
        return () => g.cancelAnimationFrame?.(id)
      }
      const id = setTimeout(fn, 33)
      return () => clearTimeout(id)
    },
  }
}

export interface NeuralPlayer {
  /** Amplitud REAL de la salida (0..1), actualizada mientras suena; 0 en reposo. */
  readonly level: { current: number }
  play(request: NeuralRequest, events: NeuralEvents): void
  /** Corta la petición, la decodificación o la reproducción en curso. Idempotente. */
  stop(): void
  /** Carga la voz en el servidor (primera síntesis ~2 s) sin reproducir nada. Mejor esfuerzo: nunca falla. */
  warm(voice: string): void
  /** Libera el contexto de audio. */
  dispose(): void
}

export function createNeuralPlayer(overrides: Partial<NeuralDeps> = {}): NeuralPlayer {
  const deps = { ...defaultDeps(), ...overrides }
  const level = { current: 0 }
  let seq = 0
  let controller: AbortController | null = null
  let context: ContextLike | null = null
  let source: SourceLike | null = null
  let analyser: AnalyserLike | null = null
  let cancelLoop: (() => void) | null = null

  const teardown = () => {
    cancelLoop?.()
    cancelLoop = null
    if (source) {
      source.onended = null
      try {
        source.stop()
      } catch {
        // ya había terminado
      }
      source.disconnect()
      source = null
    }
    analyser?.disconnect()
    analyser = null
    level.current = 0
  }

  const startLevelLoop = (node: AnalyserLike, id: number) => {
    const buffer = new Float32Array(node.fftSize)
    const tick = () => {
      if (id !== seq) return
      node.getFloatTimeDomainData(buffer)
      level.current = smoothLevel(level.current, levelFromRms(rmsOf(buffer)))
      cancelLoop = deps.schedule(tick)
    }
    cancelLoop = deps.schedule(tick)
  }

  const stop = () => {
    seq++
    controller?.abort()
    controller = null
    teardown()
  }

  const play: NeuralPlayer['play'] = (request, events) => {
    stop()
    const id = seq
    const current = () => id === seq
    const ctrl = new AbortController()
    controller = ctrl
    let ctx: ContextLike
    try {
      // Se crea/reanuda SÍNCRONAMENTE: `play` cuelga de un gesto del usuario (autoplay del navegador).
      ctx = context ??= deps.createContext()
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
    } catch {
      events.onError({ kind: 'playback', message: 'Este navegador no puede reproducir audio con Web Audio.' })
      return
    }

    void (async () => {
      let decoded: unknown
      try {
        const response = await deps.fetch(apiUrl('/api/tts'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: request.text, voice: request.voice, speed: request.speed }),
          signal: ctrl.signal,
        })
        if (!current()) return
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { detail?: { reason?: string } } | null
          if (!current()) return
          const reason = body?.detail?.reason
          const kind: NeuralFailureKind = response.status === 503 ? 'unavailable' : response.status === 429 ? 'busy' : response.status === 422 || reason === 'bad-text' ? 'rejected' : 'playback'
          events.onError({ kind, message: kind === 'unavailable' ? 'La voz neuronal local no está instalada.' : kind === 'busy' ? 'El motor de voz está ocupado.' : 'El motor de voz no pudo generar el audio.' })
          return
        }
        const bytes = await response.arrayBuffer()
        if (!current()) return
        try {
          decoded = await ctx.decodeAudioData(bytes)
        } catch {
          if (current()) events.onError({ kind: 'decode', message: 'No se pudo decodificar el audio de la voz neuronal.' })
          return
        }
      } catch {
        if (current()) events.onError({ kind: 'network', message: 'No se pudo conectar con la voz neuronal local.' })
        return
      }
      if (!current()) return

      try {
        const node = ctx.createBufferSource()
        const meter = ctx.createAnalyser()
        meter.fftSize = 1024
        node.buffer = decoded
        node.connect(meter)
        meter.connect(ctx.destination)
        node.onended = () => {
          if (!current()) return
          teardown()
          events.onEnd()
        }
        source = node
        analyser = meter
        node.start()
        startLevelLoop(meter, id)
        events.onStart() // `speaking` solo cuando la fuente ya está sonando
      } catch {
        teardown()
        if (current()) events.onError({ kind: 'playback', message: 'No se pudo reproducir el audio.' })
      }
    })()
  }

  const warm: NeuralPlayer['warm'] = (voice) => {
    const ctrl = new AbortController()
    // `apiUrl` puede lanzar (app nativa sin backend): dentro de la promesa para que el calentamiento falle en silencio.
    void Promise.resolve()
      .then(() => deps.fetch(apiUrl('/api/tts'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Hola', voice, speed: 1 }), signal: ctrl.signal }))
      .catch(() => undefined)
  }

  const dispose = () => {
    stop()
    const ctx = context
    context = null
    void ctx?.close().catch(() => undefined)
  }

  return { level, play, stop, warm, dispose }
}
