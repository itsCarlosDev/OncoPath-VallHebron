"""Lógica de la sesión de transcripción progresiva, con un motor simulado y audio sintético. No
requiere Whisper."""

from __future__ import annotations

import numpy as np
import pytest

from hackcore.stt import StreamConfig, StreamingTranscriber
from hackcore.stt.engine import EngineError
from hackcore.stt.filters import clean_text, normalize
from hackcore.stt.vad import SAMPLE_RATE

RNG = np.random.default_rng(7)


def speech(seconds: float, amp: float = 0.1) -> np.ndarray:
    t = np.arange(int(seconds * SAMPLE_RATE)) / SAMPLE_RATE
    wave = amp * (np.sin(2 * np.pi * 220 * t) + 0.5 * np.sin(2 * np.pi * 440 * t)) / 1.5
    return (wave * 32767).astype(np.int16)


def silence(seconds: float, rms: float = 0.002) -> np.ndarray:
    return (RNG.normal(0, rms, int(seconds * SAMPLE_RATE)) * 32767).astype(np.int16)


class FakeEngine:
    """Devuelve «hablo Ns» según la duración del audio; vacío si el audio es (casi) silencio."""

    name = "fake"

    def __init__(self, text: str | None = None) -> None:
        self.calls: list[dict] = []
        self.text = text
        self.fail = False

    def transcribe(self, audio, *, language, prompt):
        self.calls.append(
            {
                "seconds": audio.size / SAMPLE_RATE,
                "language": language,
                "prompt": prompt,
                "rms": float(np.sqrt(np.mean(audio**2))),
            }
        )
        if self.fail:
            raise EngineError("boom")
        if float(np.sqrt(np.mean(audio**2))) < 0.01:
            return ""
        return self.text if self.text is not None else f"hablo {round(audio.size / SAMPLE_RATE)}s"


def run(session: StreamingTranscriber, audio: np.ndarray, chunk_s: float = 0.1) -> list:
    """Alimenta en trozos de 100 ms como el navegador y sondea tras cada uno, como hace el
    servidor."""
    events = []
    step = int(chunk_s * SAMPLE_RATE)
    for i in range(0, audio.size, step):
        session.feed(audio[i : i + step])
        while session.needs_poll():
            events += session.poll()
    return events


def test_silence_never_reaches_the_engine():
    engine = FakeEngine()
    session = StreamingTranscriber(engine)
    events = run(session, silence(10))
    assert events == []
    assert engine.calls == []


def test_one_utterance_yields_partials_then_a_single_final_with_same_seq():
    engine = FakeEngine()
    session = StreamingTranscriber(engine)
    events = run(session, np.concatenate([silence(1), speech(3), silence(1.5)]))
    partials = [e for e in events if e.kind == "partial"]
    finals = [e for e in events if e.kind == "final"]
    assert len(finals) == 1
    assert len(partials) >= 2  # progresión real: re-decodificaciones de la frase en curso
    assert {e.seq for e in partials} == {finals[0].seq}
    assert events[-1].kind == "final"  # el final cierra: ningún parcial rancio después
    assert all(c["seconds"] <= 4.2 for c in engine.calls)  # nunca se manda el silencio largo


def test_two_utterances_are_two_finals_with_distinct_seq():
    engine = FakeEngine()
    session = StreamingTranscriber(engine)
    events = run(session, np.concatenate([speech(1.5), silence(1.2), speech(2.5), silence(1.2)]))
    finals = [e for e in events if e.kind == "final"]
    assert [e.text for e in finals] == ["hablo 2s", "hablo 3s"]
    assert finals[0].seq != finals[1].seq
    assert finals[0].end_s <= finals[1].start_s + 0.01


def test_identical_consecutive_finals_are_not_repeated():
    session = StreamingTranscriber(FakeEngine("Vamos a probar FastAPI"))
    events = run(session, np.concatenate([speech(1.5), silence(1.2), speech(1.5), silence(1.2)]))
    assert [e.kind for e in events if e.kind == "final"] == ["final"]


@pytest.mark.parametrize(
    "hallucination", ["Gracias por ver el vídeo", "[Música]", "…", "y y y y y y y y"]
)
def test_hallucinations_on_noise_are_dropped(hallucination):
    session = StreamingTranscriber(FakeEngine(hallucination))
    events = run(session, np.concatenate([speech(1.5), silence(1.5)]))
    assert events == []


def test_long_monologue_is_split_without_losing_audio_or_exceeding_the_cap():
    cfg = StreamConfig(max_utterance_s=8.0)
    engine = FakeEngine()
    session = StreamingTranscriber(engine, config=cfg)
    events = run(session, np.concatenate([speech(30), silence(1.5)]))
    finals = [e for e in events if e.kind == "final"]
    assert len(finals) >= 3
    assert max(e.end_s - e.start_s for e in finals) <= 8.0 + 0.5
    covered = sum(e.end_s - e.start_s for e in finals)
    assert covered >= 29.0  # el corte conserva el audio: sin huecos entre ventanas
    ordered = sorted(finals, key=lambda e: e.start_s)
    for a, b in zip(ordered, ordered[1:], strict=False):
        assert b.start_s >= a.end_s - 0.05  # sin solapes: no se repiten palabras entre ventanas


def test_backpressure_bounds_memory_when_the_engine_cannot_keep_up():
    cfg = StreamConfig(max_pending_s=10.0)
    session = StreamingTranscriber(FakeEngine(), config=cfg)
    audio = np.concatenate(
        [np.concatenate([speech(2), silence(1)]) for _ in range(40)]
    )  # 120 s sin sondear
    step = SAMPLE_RATE // 10
    for i in range(0, audio.size, step):
        session.feed(audio[i : i + step])
    pending = sum(job.audio.size for job in session._jobs) / SAMPLE_RATE
    assert pending <= 10.0 + 3.0
    assert session.stats.dropped_s > 80
    assert len(session.poll()) >= 1  # y la sesión sigue viva


def test_flush_closes_the_utterance_in_progress():
    session = StreamingTranscriber(FakeEngine())
    run(session, speech(2.0))
    finals = [e for e in session.flush() if e.kind == "final"]
    assert len(finals) == 1


def test_language_prompt_and_context_reach_the_engine():
    engine = FakeEngine()
    session = StreamingTranscriber(engine, language="ca")
    run(session, np.concatenate([speech(1.5), silence(1.2), speech(1.5), silence(1.2)]))
    assert {c["language"] for c in engine.calls} == {"ca"}
    assert "DuckDB" in engine.calls[0]["prompt"]
    assert "hablo" in engine.calls[-1]["prompt"]  # el final anterior se pasa como contexto


def test_engine_error_propagates_and_the_session_recovers():
    engine = FakeEngine()
    session = StreamingTranscriber(engine)
    engine.fail = True
    with pytest.raises(EngineError):
        run(session, np.concatenate([speech(2), silence(1.2)]))
    engine.fail = False
    events = run(session, np.concatenate([speech(1.5), silence(1.2)]))
    assert [e.kind for e in events if e.kind == "final"] == ["final"]


def test_short_click_is_not_transcribed():
    engine = FakeEngine()
    session = StreamingTranscriber(engine)
    events = run(session, np.concatenate([silence(1), speech(0.12), silence(1.5)]))
    assert events == [] and engine.calls == []


def test_clean_text_and_normalize():
    assert normalize("¡Hola, Món! Això és…") == "hola mon aixo es"
    assert clean_text("  - Vamos a probar DuckDB ") == "Vamos a probar DuckDB"
    assert clean_text("Claude Code, Codex.", prompt="Claude Code, Codex.") == ""
    assert clean_text("a b a b a b a b a b a b") == ""
