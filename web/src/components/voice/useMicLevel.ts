import { useCallback, useEffect, useRef, useState } from 'react'
import { createLevelEstimator, type LevelEstimate } from './micLevelEstimator'
import { loadPcmTap, type PcmTap } from './pcmTap'

export type MicStatus =
  | 'idle'
  | 'requesting'
  | 'listening'
  | 'no-signal' // captura abierta pero la pista está silenciada o solo entrega silencio digital
  | 'denied' // permiso denegado
  | 'no-device' // no hay micrófono
  | 'unsupported' // el navegador/contexto no ofrece getUserMedia o Web Audio
  | 'lost' // el micrófono se cerró o se revocó mientras escuchaba
  | 'error'

const ANALYSIS_FPS = 30
const FFT_SIZE = 1024
/** RMS float por debajo de esto = silencio digital (un micrófono vivo siempre tiene ruido eléctrico mayor). */
const DIGITAL_SILENCE_RMS = 2e-5
const NO_SIGNAL_FRAMES = 3 * ANALYSIS_FPS

type AudioContextCtor = typeof AudioContext
const audioContextCtor = (): AudioContextCtor | undefined =>
  window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext

/**
 * Nivel de micrófono normalizado (0..1) para visualización. Solo analiza amplitud en local con Web Audio:
 * el audio no se graba, no se reproduce (el analizador no se conecta a la salida) ni se envía a ningún sitio.
 *
 * Opcionalmente entrega el mismo audio como PCM 16 kHz a `pcmSinkRef` (transcripción local): comparte la
 * sesión de micrófono, así que no hay un segundo permiso. Solo se activa si hay un receptor al empezar.
 *
 * El nivel se publica en `levelRef` (sin renders de React por fotograma); solo `status` es estado de React.
 * Es una intensidad RELATIVA al ruido de fondo del propio micrófono (ver `micLevelEstimator`), no dB absolutos.
 */
export function useMicLevel() {
  const [status, setStatus] = useState<MicStatus>('idle')
  const levelRef = useRef(0)
  /** Última estimación interna (RMS, suelo, actividad…). Solo para diagnóstico en desarrollo. */
  const debugRef = useRef<LevelEstimate | null>(null)
  /** Receptor opcional de PCM Int16 a 16 kHz (trozos de 100 ms). Se lee al llamar a `start`. */
  const pcmSinkRef = useRef<((pcm: Int16Array) => void) | null>(null)
  const teardownRef = useRef<(() => void) | null>(null)
  const attemptRef = useRef(0)
  const busyRef = useRef(false)

  const release = useCallback(() => {
    teardownRef.current?.()
    teardownRef.current = null
    busyRef.current = false
    levelRef.current = 0
    debugRef.current = null
  }, [])

  const stop = useCallback(() => {
    attemptRef.current++
    release()
    setStatus('idle')
  }, [release])

  const start = useCallback(async () => {
    if (busyRef.current) return
    const AudioCtx = audioContextCtor()
    if (!navigator.mediaDevices?.getUserMedia || !AudioCtx) {
      setStatus('unsupported')
      return
    }
    busyRef.current = true
    const attempt = ++attemptRef.current
    setStatus('requesting')

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
      })
    } catch (error) {
      if (attempt !== attemptRef.current) return
      busyRef.current = false
      const name = error instanceof DOMException ? error.name : ''
      if (name === 'NotAllowedError' || name === 'SecurityError') setStatus('denied')
      else if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError')
        setStatus('no-device')
      else setStatus('error')
      return
    }
    if (attempt !== attemptRef.current) {
      // Se detuvo mientras esperábamos el permiso.
      stream.getTracks().forEach((track) => track.stop())
      return
    }

    const ctx = new AudioCtx()
    try {
      if (ctx.state === 'suspended') await ctx.resume() // Safari
    } catch {
      /* se intentará igualmente */
    }
    if (attempt !== attemptRef.current) {
      stream.getTracks().forEach((track) => track.stop())
      void ctx.close().catch(() => undefined)
      return
    }

    // El worklet se carga antes de crear el grafo para no dejar a medias un contexto ya detenido.
    const makeTap = pcmSinkRef.current ? await loadPcmTap(ctx) : null
    if (attempt !== attemptRef.current) {
      stream.getTracks().forEach((track) => track.stop())
      void ctx.close().catch(() => undefined)
      return
    }

    const source = ctx.createMediaStreamSource(stream)
    const analyser = ctx.createAnalyser()
    analyser.fftSize = FFT_SIZE
    analyser.smoothingTimeConstant = 0
    source.connect(analyser)
    // Siempre se lee el sumidero actual: puede cambiar durante la sesión sin recrear el tap.
    const tap: PcmTap | null = makeTap ? makeTap(source, (pcm) => pcmSinkRef.current?.(pcm)) : null
    // Float: el Uint8 del analizador cuantiza a 8 bits y ancla el suelo de ruido en 1/128, restando sensibilidad.
    const samples = new Float32Array(new ArrayBuffer(analyser.fftSize * Float32Array.BYTES_PER_ELEMENT))

    const tracks = stream.getAudioTracks()
    let raf = 0
    let lastMs = 0
    let silentFrames = 0
    let noSignal = false
    const flagNoSignal = (value: boolean) => {
      if (value === noSignal || attempt !== attemptRef.current) return
      noSignal = value
      setStatus(value ? 'no-signal' : 'listening')
    }
    const estimator = createLevelEstimator()
    const tick = (ms: number) => {
      raf = requestAnimationFrame(tick)
      if (ms - lastMs < 1000 / ANALYSIS_FPS - 2) return
      lastMs = ms
      analyser.getFloatTimeDomainData(samples)
      let sum = 0
      for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
      const rms = Math.sqrt(sum / samples.length)
      silentFrames = rms < DIGITAL_SILENCE_RMS ? silentFrames + 1 : 0
      if (silentFrames >= NO_SIGNAL_FRAMES) flagNoSignal(true)
      else if (silentFrames === 0 && !tracks.some((track) => track.muted)) flagNoSignal(false)
      const estimate = estimator.update(rms)
      levelRef.current = estimate.level
      debugRef.current = estimate
    }
    raf = requestAnimationFrame(tick)

    const onEnded = () => {
      if (attempt !== attemptRef.current) return
      release()
      setStatus('lost')
    }
    const onMute = () => flagNoSignal(true)
    const onUnmute = () => flagNoSignal(false)
    tracks.forEach((track) => {
      track.addEventListener('ended', onEnded)
      track.addEventListener('mute', onMute)
      track.addEventListener('unmute', onUnmute)
    })

    teardownRef.current = () => {
      cancelAnimationFrame(raf)
      tracks.forEach((track) => {
        track.removeEventListener('ended', onEnded)
        track.removeEventListener('mute', onMute)
        track.removeEventListener('unmute', onUnmute)
      })
      stream.getTracks().forEach((track) => track.stop())
      tap?.dispose()
      source.disconnect()
      analyser.disconnect()
      void ctx.close().catch(() => undefined)
    }
    setStatus('listening')
  }, [release])

  useEffect(
    () => () => {
      attemptRef.current++
      release()
    },
    [release],
  )

  return { status, start, stop, levelRef, debugRef, pcmSinkRef }
}
