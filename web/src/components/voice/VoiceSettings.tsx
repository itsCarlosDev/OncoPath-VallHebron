import { useEffect, useId, useState } from 'react'
import { ChevronDown, Square, Volume2 } from 'lucide-react'
import type { AssistantLang } from '@/lib/contracts'
import { cn } from '@/lib/utils'
import { LANG_NAMES } from './assistantLogic'
import { describeNeuralVoice, neuralFallbackNotice, neuralURI, usableNeuralVoices } from './neuralVoices'
import { describeVoice, fallbackNotice, PITCH_MAX, PITCH_MIN, RATE_MAX, RATE_MIN, voicesForLang } from './speechPrefs'
import { currentChoice } from './speechStore'
import { speechActions, useSpeechState } from './useSpeech'

const BTN =
  'inline-flex h-8 items-center gap-1.5 rounded-full border border-border px-3 text-xs text-foreground transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50'

/**
 * Selector discreto de voz: voces del navegador (Web Speech) y, si está instalada, la voz neuronal local (Piper, opcional).
 * Las del navegador en línea requieren consentimiento explícito; la neuronal es local y el texto no sale del equipo. La
 * preferencia (id de voz, velocidad, tono) se recuerda en `localStorage`; el consentimiento NO. No promete voces que el
 * sistema no tenga y nunca descarga nada: instalar la voz neuronal es una acción explícita (docs/TTS.md).
 */
export function VoiceSettings({ lang, className }: { lang: AssistantLang; className?: string }) {
  const speech = useSpeechState()
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const language = LANG_NAMES[lang]
  const list = voicesForLang(speech.voices, lang)
  const neuralList = usableNeuralVoices(speech.neural, lang)
  const choice = currentChoice(lang)
  const hasRemote = list.some((v) => !v.localService)
  const previewing = speech.status !== 'idle'
  const neuralSelected = choice.kind === 'neural'
  const neuralMissing = speech.neural !== null && !speech.neural.available && speech.neural.voices.some((v) => v.lang === lang)
  const selectedValue = choice.kind === 'neural' ? neuralURI(choice.voice.id) : choice.kind === 'browser' ? choice.voice.voiceURI : ''

  // Al abrir el panel se vuelve a comprobar si ya hay voz neuronal instalada (sin recargar la página).
  useEffect(() => {
    if (open) void speechActions.refreshNeural()
  }, [open])

  if (!speech.supported && neuralList.length === 0) return null
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 rounded text-xs text-primary underline-offset-2 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <Volume2 aria-hidden="true" className="size-3.5" />
        Ajustes de voz
        <ChevronDown aria-hidden="true" className={cn('size-3.5 transition-transform motion-reduce:transition-none', open && 'rotate-180')} />
      </button>

      {open && (
        <div id={panelId} role="group" aria-label="Ajustes de voz" className="mt-2 space-y-3 rounded-xl border border-border bg-foreground/[0.03] p-3 text-xs text-foreground">
          {list.length === 0 && neuralList.length === 0 ? (
            <p className="text-muted-foreground">No hay voces en {language} en este equipo. El texto de la respuesta sigue disponible.</p>
          ) : (
            <label className="block space-y-1">
              <span className="text-muted-foreground">Voz ({language})</span>
              <select
                value={selectedValue}
                onChange={(event) => speechActions.setVoice(lang, event.target.value || null)}
                className="w-full rounded-lg border border-input bg-card px-2 py-1.5 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {choice.kind === 'none' && <option value="">Sin voz utilizable (ver permiso en línea)</option>}
                {neuralList.length > 0 && (
                  <optgroup label="Voz neuronal local (Piper)">
                    {neuralList.map((v) => (
                      <option key={v.id} value={neuralURI(v.id)}>
                        {describeNeuralVoice(v)}
                      </option>
                    ))}
                  </optgroup>
                )}
                {list.length > 0 && (
                  <optgroup label="Voces del navegador">
                    {list.map((v) => {
                      const blocked = !v.localService && !speech.allowRemote
                      return (
                        <option key={v.voiceURI} value={v.voiceURI} disabled={blocked}>
                          {describeVoice(v)}
                          {blocked ? ' (requiere permiso)' : ''}
                        </option>
                      )
                    })}
                  </optgroup>
                )}
              </select>
            </label>
          )}

          {choice.kind === 'neural' && (
            <div data-effective-voice className="space-y-1 text-muted-foreground">
              <p>
                Se usará: <strong className="font-medium text-foreground">{describeNeuralVoice(choice.voice)}</strong> — se genera en este equipo; el texto no sale de él.
              </p>
              <p data-neural-license className="text-[11px] text-muted-foreground">
                Licencia de la voz: {choice.voice.license}. {choice.voice.attribution}.
              </p>
            </div>
          )}
          {choice.kind === 'browser' && (
            <p data-effective-voice className="text-muted-foreground">
              Se usará: <strong className="font-medium text-foreground">{describeVoice(choice.voice)}</strong>
              {!choice.voice.localService && ' — con consentimiento: el navegador puede enviar el texto a un servicio externo'}
            </p>
          )}
          {choice.kind === 'browser' && fallbackNotice({ voice: choice.voice, fallback: choice.fallback }) && (
            <p role="status" className="text-warning">
              {neuralFallbackNotice(choice, speech.prefs, lang) ?? fallbackNotice({ voice: choice.voice, fallback: choice.fallback })}
            </p>
          )}
          {neuralMissing && (
            <p data-neural-hint className="text-muted-foreground">
              Voz neuronal local no instalada (opcional). Se instala a petición con <code className="text-muted-foreground">uv run python scripts/dev.py setup --profile web --with-tts</code>; ver docs/TTS.md.
            </p>
          )}

          {hasRemote && (
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={speech.allowRemote} onChange={(event) => speechActions.setAllowRemote(event.target.checked)} className="mt-0.5 size-4 accent-primary" />
              <span>
                Permitir voces en línea en esta sesión. <span className="text-warning">El navegador podría enviar el texto de la respuesta a un servicio externo.</span>
              </span>
            </label>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span>Velocidad · {speech.prefs.rate.toFixed(2)}×</span>
              <input
                type="range"
                min={RATE_MIN}
                max={RATE_MAX}
                step={0.05}
                value={speech.prefs.rate}
                onChange={(event) => speechActions.setRate(Number(event.target.value))}
                className="w-full accent-primary"
              />
            </label>
            <label className="block space-y-1">
              <span>
                Tono · {speech.prefs.pitch.toFixed(2)}
                {neuralSelected && <span className="text-muted-foreground"> (no disponible en la voz neuronal)</span>}
              </span>
              <input
                type="range"
                min={PITCH_MIN}
                max={PITCH_MAX}
                step={0.05}
                value={speech.prefs.pitch}
                disabled={neuralSelected}
                onChange={(event) => speechActions.setPitch(Number(event.target.value))}
                className="w-full accent-primary disabled:opacity-40"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {previewing ? (
              <button type="button" onClick={speechActions.stop} className={BTN}>
                <Square aria-hidden="true" className="size-3.5" /> Detener
              </button>
            ) : (
              <button type="button" disabled={choice.kind === 'none'} onClick={() => speechActions.preview(lang)} className={BTN}>
                <Volume2 aria-hidden="true" className="size-3.5" /> Probar voz
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                speechActions.setVoice(lang, null)
                speechActions.setRate(1)
                speechActions.setPitch(1)
              }}
              className={BTN}
            >
              Restablecer
            </button>
          </div>
          {speech.notice && (
            <p role="status" data-speech-notice className="text-warning">
              {speech.notice}
            </p>
          )}
          {speech.error && (
            <p role="alert" className="text-destructive">
              {speech.error}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
