"""Sesión de transcripción progresiva sobre un motor Whisper intercambiable.

Núcleo puro: sin red ni FastAPI.

Qué es y qué NO es «tiempo real» aquí: Whisper no emite texto token a token. Esta sesión simula
progresión así:
  1. Un VAD por energía detecta el inicio y el fin de cada frase; los silencios nunca llegan al
     modelo.
  2. Mientras hay voz, cada `partial_interval_s` se re-decodifica la frase en curso y se emite un
     `partial` PROVISIONAL: puede cambiar y sustituye al anterior de la misma frase.
  3. Al terminar la frase (silencio o tope de duración) se decodifica una vez más y se emite un
     `final` confirmado.
No se inventan parciales: cada `partial` es una decodificación real del audio recibido hasta ese
momento.

Concurrencia: `feed` (hilo del bucle de red) y `poll` (hilo de trabajo, decodifica) pueden
ejecutarse a la vez. `feed` nunca bloquea en el motor. La memoria está acotada: el audio de frases
cerradas sin decodificar nunca supera `max_pending_s`; si el motor no da abasto se descartan las
frases más antiguas y se cuentan en `stats`.
"""

from __future__ import annotations

import threading
import time
from collections import deque
from dataclasses import dataclass
from typing import Protocol

import numpy as np

from hackcore.contracts import SttTranscriptEvent as TranscriptEvent
from hackcore.stt.filters import clean_text, normalize
from hackcore.stt.vad import FRAME_SAMPLES, FRAME_SECONDS, SAMPLE_RATE, EnergyVad

DEFAULT_GLOSSARY = "Claude Code, Codex, Antigravity, FastAPI, DuckDB, React, Vite, Whisper."


class SpeechEngine(Protocol):
    """Contrato mínimo de un motor: audio float32 mono a 16 kHz -> texto. Debe cargar el modelo
    una sola vez."""

    name: str

    def transcribe(self, audio: np.ndarray, *, language: str | None, prompt: str | None) -> str: ...


@dataclass(frozen=True)
class StreamConfig:
    partial_interval_s: float = 0.8  # cada cuánto audio nuevo se refresca el texto provisional
    min_speech_s: float = 0.35  # voz mínima para decodificar (evita clics y golpes)
    end_silence_s: float = 0.7  # silencio que cierra la frase
    max_utterance_s: float = 20.0  # tope: se corta en el punto más tranquilo y se sigue
    max_partial_window_s: float = 15.0  # el parcial solo re-decodifica los últimos N s de la frase
    preroll_s: float = 0.3  # audio previo al inicio detectado, para no perder la primera sílaba
    trailing_keep_s: float = 0.25  # silencio final que se conserva en el audio de la frase
    max_pending_s: float = 30.0  # tope duro de audio de frases cerradas aún sin decodificar
    prompt_chars: int = 200  # contexto previo que se pasa al motor
    glossary: str = DEFAULT_GLOSSARY


@dataclass
class _Job:
    seq: int
    audio: np.ndarray
    start_s: float
    end_s: float


@dataclass
class SessionStats:
    received_s: float = 0.0
    finals: int = 0
    partials: int = 0
    dropped_s: float = 0.0  # audio descartado por falta de capacidad del motor
    decode_ms_total: int = 0


class StreamingTranscriber:
    def __init__(
        self,
        engine: SpeechEngine,
        *,
        language: str | None = None,
        config: StreamConfig | None = None,
    ) -> None:
        self.engine = engine
        self.language = language  # None = detección automática
        self.config = config or StreamConfig()
        self.stats = SessionStats()
        self._lock = threading.Lock()
        self._vad = EnergyVad()
        self._carry = np.zeros(0, dtype=np.float32)  # resto < 1 fotograma
        self._preroll: deque[np.ndarray] = deque(
            maxlen=max(1, round(self.config.preroll_s / FRAME_SECONDS))
        )
        self._utt: list[np.ndarray] = []  # fotogramas de la frase en curso
        self._in_speech = False
        self._silence_frames = 0
        self._speech_frames = 0
        self._total_samples = 0
        self._utt_start_sample = 0
        self._seq = 0
        self._partial_at_samples = 0
        self._last_partial = ""
        self._last_final_norm = ""
        self._last_final_text = ""
        self._last_final_end_s = -1e9
        self._jobs: deque[_Job] = deque()

    # ------------------------------------------------------------------ entrada

    def feed(self, pcm: np.ndarray) -> None:
        """Añade audio PCM int16 mono a 16 kHz. Barato: solo VAD y copia; no decodifica."""
        samples = pcm.astype(np.float32) / 32768.0
        with self._lock:
            self.stats.received_s += samples.size / SAMPLE_RATE
            data = np.concatenate((self._carry, samples)) if self._carry.size else samples
            usable = (data.size // FRAME_SAMPLES) * FRAME_SAMPLES
            self._carry = data[usable:].copy()
            for start in range(0, usable, FRAME_SAMPLES):
                self._frame(data[start : start + FRAME_SAMPLES].copy())

    def _frame(self, frame: np.ndarray) -> None:
        cfg = self.config
        speech = self._vad.process(frame)
        self._total_samples += FRAME_SAMPLES
        if not self._in_speech:
            if not speech:
                self._preroll.append(frame)
                return
            self._utt = [*self._preroll, frame]
            self._utt_start_sample = self._total_samples - len(self._utt) * FRAME_SAMPLES
            self._preroll.clear()
            self._in_speech = True
            self._speech_frames = 1
            self._silence_frames = 0
            self._partial_at_samples = self._total_samples
            self._last_partial = ""
            return
        self._utt.append(frame)
        if speech:
            self._speech_frames += 1
            self._silence_frames = 0
        else:
            self._silence_frames += 1
        if self._silence_frames * FRAME_SECONDS >= cfg.end_silence_s:
            self._close_utterance(keep_tail=0)
        elif len(self._utt) * FRAME_SECONDS >= cfg.max_utterance_s:
            self._split_utterance()

    # ------------------------------------------------------------ cierre de frases

    def _close_utterance(self, *, keep_tail: int) -> None:
        """Pasa la frase en curso a la cola de finales (bajo lock). `keep_tail`: fotogramas que se
        arrastran."""
        frames = self._utt
        if keep_tail:
            head, tail = frames[:-keep_tail], frames[-keep_tail:]
        else:
            head, tail = frames, []
        # Recorta el silencio final largo: deja solo `trailing_keep_s`.
        trim = max(0, self._silence_frames - round(self.config.trailing_keep_s / FRAME_SECONDS))
        if trim and not keep_tail:
            head = head[: len(head) - trim]
        voiced = self._speech_frames * FRAME_SECONDS
        if head and voiced >= self.config.min_speech_s:
            start = self._utt_start_sample / SAMPLE_RATE
            self._enqueue(
                _Job(self._seq, np.concatenate(head), start, start + len(head) * FRAME_SECONDS)
            )
        self._seq += 1
        self._last_partial = ""
        if tail:
            self._utt = list(tail)
            self._utt_start_sample = self._total_samples - len(tail) * FRAME_SAMPLES
            self._speech_frames = len(tail)
            self._silence_frames = 0
            self._partial_at_samples = self._total_samples
        else:
            self._utt = []
            self._in_speech = False
            self._speech_frames = 0
            self._silence_frames = 0
            self._vad.speech = False

    def _split_utterance(self) -> None:
        """Frase demasiado larga: corta en el fotograma más tranquilo de los últimos 4 s y
        continúa."""
        window = min(len(self._utt), round(4.0 / FRAME_SECONDS))
        energies = [float(np.mean(np.square(f))) for f in self._utt[-window:]]
        cut_from_end = window - int(np.argmin(energies)) - 1  # fotogramas que quedan tras el corte
        self._close_utterance(keep_tail=max(1, cut_from_end))

    def _enqueue(self, job: _Job) -> None:
        self._jobs.append(job)
        pending = sum(j.audio.size for j in self._jobs) / SAMPLE_RATE
        while pending > self.config.max_pending_s and len(self._jobs) > 1:
            dropped = self._jobs.popleft()
            self.stats.dropped_s += dropped.audio.size / SAMPLE_RATE
            pending -= dropped.audio.size / SAMPLE_RATE

    # ------------------------------------------------------------ decodificación

    def needs_poll(self) -> bool:
        """¿Hay trabajo para `poll`? Barato; lo consulta el bucle de red tras cada `feed`."""
        with self._lock:
            if self._jobs:
                return True
            if (
                not self._in_speech
                or self._speech_frames * FRAME_SECONDS < self.config.min_speech_s
            ):
                return False
            return (
                self._total_samples - self._partial_at_samples
            ) / SAMPLE_RATE >= self.config.partial_interval_s

    def poll(self) -> list[TranscriptEvent]:
        """Decodifica lo pendiente (bloquea en el motor: llamar desde un hilo de trabajo)."""
        events: list[TranscriptEvent] = []
        while True:
            with self._lock:
                job = self._jobs.popleft() if self._jobs else None
            if job is None:
                break
            event = self._decode_final(job)
            if event:
                events.append(event)
        partial = self._decode_partial()
        if partial:
            events.append(partial)
        return events

    def _prompt(self) -> str | None:
        parts = [self.config.glossary, self._last_final_text[-self.config.prompt_chars :]]
        prompt = " ".join(p for p in parts if p).strip()
        return prompt or None

    def _run(self, audio: np.ndarray) -> tuple[str, int]:
        prompt = self._prompt()
        started = time.perf_counter()
        raw = self.engine.transcribe(audio, language=self.language, prompt=prompt)
        elapsed = int((time.perf_counter() - started) * 1000)
        self.stats.decode_ms_total += elapsed
        return clean_text(raw, prompt=prompt or ""), elapsed

    def _decode_final(self, job: _Job) -> TranscriptEvent | None:
        text, ms = self._run(job.audio)
        norm = normalize(text)
        if not norm:  # vacío o alucinación
            return None
        # Las frases no se solapan, así que no hay duplicados «honestos» entre ventanas. Solo se
        # frena el bucle típico de Whisper (misma frase larga repetida seguida); las frases cortas
        # repetidas («sí», «vale») son habla real.
        repeated = (
            norm == self._last_final_norm
            and len(norm.split()) >= 4
            and job.start_s - self._last_final_end_s < 3.0
        )
        self._last_final_end_s = job.end_s
        if repeated:
            return None
        self._last_final_norm = norm
        self._last_final_text = text
        self.stats.finals += 1
        return TranscriptEvent("final", job.seq, text, job.start_s, job.end_s, ms)

    def _decode_partial(self) -> TranscriptEvent | None:
        with self._lock:
            if (
                not self._in_speech
                or self._speech_frames * FRAME_SECONDS < self.config.min_speech_s
            ):
                return None
            if (
                self._total_samples - self._partial_at_samples
            ) / SAMPLE_RATE < self.config.partial_interval_s:
                return None
            seq = self._seq
            keep = round(self.config.max_partial_window_s / FRAME_SECONDS)
            frames = self._utt[-keep:]
            audio = np.concatenate(frames)
            end_sample = self._total_samples
            start_s = (end_sample - audio.size) / SAMPLE_RATE
            self._partial_at_samples = end_sample
        text, ms = self._run(audio)
        with self._lock:
            if seq != self._seq or not text or text == self._last_partial:
                return None  # la frase ya se cerró (llegará su final) o no hay cambio
            self._last_partial = text
            self.stats.partials += 1
        return TranscriptEvent("partial", seq, text, start_s, end_sample / SAMPLE_RATE, ms)

    def flush(self) -> list[TranscriptEvent]:
        """Cierra la frase en curso (parada del micrófono) y decodifica todo lo pendiente."""
        with self._lock:
            if self._in_speech:
                self._close_utterance(keep_tail=0)
            self._carry = np.zeros(0, dtype=np.float32)
        return self.poll()
