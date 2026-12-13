import type { SttReason, SttServerMessage } from './contracts'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const REASONS: string[] = ['ok', 'missing-package', 'missing-model']

/** Valida un mensaje del servidor: el tipado de TypeScript no comprueba lo que llega por la red. */
export function parseSttMessage(raw: unknown): SttServerMessage | null {
  if (typeof raw !== 'string') return null
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(v)) return null
  if (v.type === 'status') {
    if (v.state === 'preparing' || v.state === 'ready') return { type: 'status', state: v.state }
    if (v.state === 'unavailable' && typeof v.reason === 'string' && REASONS.includes(v.reason)) {
      return { type: 'status', state: 'unavailable', reason: v.reason as SttReason, detail: String(v.detail ?? '') }
    }
    if (v.state === 'error') {
      return { type: 'status', state: 'error', detail: String(v.detail ?? ''), recoverable: v.recoverable === true }
    }
    return null
  }
  if (
    (v.type === 'partial' || v.type === 'final') &&
    v.kind === v.type &&
    typeof v.seq === 'number' &&
    typeof v.text === 'string' &&
    typeof v.start_s === 'number' &&
    typeof v.end_s === 'number' &&
    typeof v.decode_ms === 'number'
  ) {
    return { type: v.type, kind: v.type, seq: v.seq, text: v.text, start_s: v.start_s, end_s: v.end_s, decode_ms: v.decode_ms }
  }
  return null
}
