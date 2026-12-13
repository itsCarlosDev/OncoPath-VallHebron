// Toma de audio PCM 16 kHz mono (Int16) desde la MISMA sesión de micrófono que ya mide el volumen.
// Se hace en un AudioWorklet (hilo de audio): el hilo principal solo recibe trozos de 100 ms.
// El audio solo existe en memoria y se entrega a `onChunk`; este módulo no lo guarda ni lo reproduce.

export const PCM_SAMPLE_RATE = 16_000
export const PCM_CHUNK_SAMPLES = 1600 // 100 ms

const PROCESSOR_NAME = 'hack-pcm-tap'

// Remuestreo por promedio de ventana (suficiente para voz; whisper trabaja a 16 kHz).
const WORKLET_SOURCE = `
class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / ${PCM_SAMPLE_RATE}
    this.pos = 0
    this.sum = 0
    this.count = 0
    this.out = new Int16Array(${PCM_CHUNK_SAMPLES})
    this.filled = 0
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (!channel) return true
    for (let i = 0; i < channel.length; i++) {
      this.sum += channel[i]
      this.count++
      this.pos++
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio
        const v = Math.max(-1, Math.min(1, this.sum / this.count))
        this.out[this.filled++] = v < 0 ? v * 32768 : v * 32767
        this.sum = 0
        this.count = 0
        if (this.filled === this.out.length) {
          const buffer = this.out.buffer
          this.port.postMessage(buffer, [buffer])
          this.out = new Int16Array(${PCM_CHUNK_SAMPLES})
          this.filled = 0
        }
      }
    }
    return true
  }
}
registerProcessor('${PROCESSOR_NAME}', PcmTap)
`

export interface PcmTap {
  dispose: () => void
}

/** Prepara el worklet (asíncrono). Devuelve null si el navegador/contexto no lo permite. */
export async function loadPcmTap(
  ctx: AudioContext,
): Promise<((source: AudioNode, onChunk: (pcm: Int16Array) => void) => PcmTap) | null> {
  if (!ctx.audioWorklet) return null
  const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }))
  try {
    await ctx.audioWorklet.addModule(url)
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
  return (source, onChunk) => {
    const node = new AudioWorkletNode(ctx, PROCESSOR_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: 'explicit',
    })
    // Un nodo sin salida conectada puede no procesarse: va a un Gain a 0 -> destino (silencio absoluto).
    const mute = ctx.createGain()
    mute.gain.value = 0
    node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => onChunk(new Int16Array(event.data))
    source.connect(node)
    node.connect(mute)
    mute.connect(ctx.destination)
    return {
      dispose: () => {
        node.port.onmessage = null
        source.disconnect(node)
        node.disconnect()
        mute.disconnect()
      },
    }
  }
}
