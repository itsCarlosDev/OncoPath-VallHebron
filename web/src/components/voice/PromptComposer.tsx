import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Check, Copy, Send, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'

type Props = {
  /** Pregunta confirmada (base + frases finales). Es la ÚNICA fuente: el editor no guarda una copia propia. */
  text: string
  words: number
  /** Frase en curso (provisional, de solo lectura): se enseña aparte hasta que llegue su final. */
  provisional: string
  /** Se puede editar: no mientras se dicta ni mientras se espera el final pendiente de Whisper. */
  editable: boolean
  capturing: boolean
  finishing: boolean
  /** La última parte podría faltar (timeout o conexión perdida). */
  incomplete: boolean
  /** Se puede enviar ahora (pregunta válida y sin dictado ni petición en curso). */
  canSend: boolean
  /** Hay una petición en curso: el botón lo indica. */
  sending: boolean
  onSend: () => void
  /** Ajustes de voz (selector, muestra, velocidad y tono): disponibles sin haber recibido aún una respuesta. */
  voiceSettings?: ReactNode
  onEdit: (text: string) => void
  onClose: () => void
  onDiscard: () => void
}

const SUGGESTIONS = [
  ['Qué puede hacer Nodi', '¿Qué es Nodi y qué puede hacer?'],
  ['Vía más frecuente', '¿Cuál es la vía clínica más frecuente?'],
  ['Variantes', '¿Qué variantes clínicas hay?'],
  ['Ramificaciones', '¿Qué transiciones son más comunes?'],
  ['Tiempos', '¿Cuáles son los tiempos y la desviación típica?'],
  ['Anomalías', '¿Qué anomalías clínicas hay?'],
  ['Ejemplo sintético con IA', 'Ejemplo sintético: ¿qué secuencia de prestaciones aparece más veces?'],
] as const

const BTN =
  'inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50'

/**
 * Editor de la pregunta completa, anclado sobre el AI Dock (no es un panel flotante aparte). Muestra TODO el dictado desde la
 * primera palabra, se puede editar a mano, copiar y descartar. Cerrar NO borra el borrador; descartar exige confirmación.
 * Las ediciones se aplican al instante al borrador (no hay nada «sin guardar» que perder al cerrar).
 */
export function PromptComposer(props: Props) {
  const { text, words, provisional, editable, capturing, finishing, incomplete, canSend, sending, onSend, voiceSettings, onEdit, onClose, onDiscard } = props
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const timerRef = useRef<number | undefined>(undefined)
  const titleId = useId()
  const [confirming, setConfirming] = useState(false)
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle')

  // Al abrir, el foco va al texto (con el cursor al final si se puede editar).
  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    area.focus()
    if (!area.readOnly) area.setSelectionRange(area.value.length, area.value.length)
  }, [])

  // Crece con el contenido hasta el máximo del CSS; a partir de ahí desplaza DENTRO del editor (nunca el documento).
  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    area.style.height = 'auto'
    area.style.height = `${area.scrollHeight}px`
  }, [text])

  useEffect(() => {
    if (confirming) cancelRef.current?.focus()
  }, [confirming])

  useEffect(() => () => window.clearTimeout(timerRef.current), [])

  const copy = async () => {
    window.clearTimeout(timerRef.current)
    try {
      await navigator.clipboard.writeText(text)
      setCopied('ok')
    } catch {
      areaRef.current?.select() // sin permiso de portapapeles: queda seleccionado para copiar a mano
      setCopied('fail')
    }
    timerRef.current = window.setTimeout(() => setCopied('idle'), 2200)
  }

  return (
    <div
      role="region"
      aria-labelledby={titleId}
      data-composer
      onKeyDown={(event) => {
        // Escape cancela primero la confirmación de descarte; el resto lo gestiona VoiceDemo (cerrar el editor).
        if (event.key === 'Escape' && confirming) {
          event.stopPropagation()
          setConfirming(false)
        }
      }}
 className="animate-in fade-in slide-in-from-bottom-2 absolute inset-x-0 bottom-[calc(100%+0.5rem)] dock-scroll flex max-h-[min(70vh,34rem)] flex-col overflow-y-auto rounded-2xl ai-surface p-3 duration-200 motion-reduce:animate-none"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id={titleId} className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Tu pregunta <span className="ml-1 font-mono tracking-normal text-muted-foreground normal-case">{words} {words === 1 ? 'palabra' : 'palabras'}</span>
        </h2>
        {finishing ? (
          <p role="status" className="flex items-center gap-1.5 text-xs text-primary">
            <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
            Terminando transcripción…
          </p>
        ) : incomplete ? (
          <p role="status" className="text-xs text-warning">La última parte podría estar incompleta.</p>
        ) : capturing ? (
          <p className="text-xs text-muted-foreground">Dictando · detén el micrófono para editar</p>
        ) : null}
      </div>

      {editable && !text.trim() && (
        <div className="mb-2 flex flex-wrap gap-1.5" aria-label="Preguntas sugeridas">
          {SUGGESTIONS.map(([label, question]) => (
            <button key={label} type="button" className={BTN} onClick={() => onEdit(question)}>
              {label}
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={areaRef}
        value={text}
        readOnly={!editable}
        onChange={(event) => onEdit(event.target.value)}
        onKeyDown={(event) => {
          // Ctrl/Cmd + Enter envía; Enter solo hace un salto de línea (la pregunta puede ser larga).
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            if (canSend) onSend()
          }
        }}
        aria-label="Texto de la pregunta"
        placeholder="Escribe tu pregunta o usa el micrófono."
        spellCheck
        rows={4}
        className={cn(
          'dock-scroll max-h-[40vh] min-h-24 w-full shrink-0 resize-none rounded-xl border border-input bg-foreground/[0.03] px-3 py-2 text-base leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          !editable && 'cursor-default text-foreground/90',
        )}
      />

      {!text && !provisional && !capturing && (
        <p className="mt-2 text-xs text-muted-foreground">Prueba: «resumen», «grupo north», «top 2 por total», «abrir el mapa».</p>
      )}

      {provisional && (
        // Provisional: se distingue del confirmado (cursiva, tenue, con barra). Anclado abajo: se ven las últimas líneas.
        <div aria-hidden="true" className="mt-2 flex max-h-[4.5rem] flex-col justify-end overflow-hidden border-l-2 border-primary/40 pl-2 text-sm leading-snug text-foreground/65 italic">
          <p>
            {provisional}
            {'⁠'}
            <span className="ml-1 inline-block animate-pulse text-primary not-italic motion-reduce:animate-none">▍</span>
          </p>
        </div>
      )}

      {voiceSettings && <div className="mt-2">{voiceSettings}</div>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {confirming ? (
          <>
            <span className="text-sm text-foreground">¿Descartar toda la pregunta?</span>
            <button type="button" onClick={onDiscard} className={cn(BTN, 'border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20')}>
              <Trash2 aria-hidden="true" className="size-4" />
              Sí, descartar
            </button>
            <button ref={cancelRef} type="button" onClick={() => setConfirming(false)} className={cn(BTN, 'border-border text-foreground hover:bg-foreground/5')}>
              Cancelar
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={copy} disabled={!text} className={cn(BTN, 'border-primary/40 bg-primary/10 text-primary-strong hover:bg-primary/20')}>
              {copied === 'ok' ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
              {copied === 'ok' ? 'Copiado' : copied === 'fail' ? 'Selecciona y copia' : 'Copiar'}
            </button>
            <button type="button" onClick={() => setConfirming(true)} disabled={!text && !provisional} className={cn(BTN, 'border-border text-foreground hover:border-destructive/40 hover:text-foreground')}>
              <Trash2 aria-hidden="true" className="size-4" />
              Descartar
            </button>
            <p className="ml-auto hidden text-[11px] text-muted-foreground sm:block">Ctrl/⌘ + Enter para enviar</p>
            <button type="button" onClick={onClose} className={cn(BTN, 'ml-auto border-border text-foreground hover:bg-foreground/5 sm:ml-0')}>
              Cerrar
            </button>
            <button
              type="button"
              data-composer-send
              onClick={onSend}
              disabled={!canSend}
              title={sending ? 'Hay una consulta en curso' : undefined}
              className={cn(BTN, 'border-primary/50 bg-primary/20 font-medium text-foreground hover:bg-primary/30')}
            >
              <Send aria-hidden="true" className="size-4" />
              Enviar
            </button>
          </>
        )}
      </div>
      <p aria-live="polite" className="sr-only">{copied === 'ok' ? 'Pregunta copiada al portapapeles' : ''}</p>
    </div>
  )
}
