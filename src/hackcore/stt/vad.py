"""Detector de voz por energía (VAD) para audio PCM a 16 kHz. Solo numpy; sin modelos ni red.

Es deliberadamente simple: decide qué fragmentos merecen pasar por Whisper y evita transcribir
silencio (que es donde el modelo «inventa» frases). Un VAD neuronal (Silero) sería más robusto con
ruido de fondo, pero exige descargar un modelo; si hace falta, se sustituye detrás de la misma
interfaz `process(frame) -> bool`.
"""

from __future__ import annotations

import numpy as np

SAMPLE_RATE = 16_000
FRAME_SAMPLES = SAMPLE_RATE // 50  # 20 ms
FRAME_SECONDS = FRAME_SAMPLES / SAMPLE_RATE


class EnergyVad:
    """Umbral relativo al ruido de fondo, con histéresis (entrar alto, salir bajo)."""

    def __init__(
        self,
        *,
        enter_gain: float = 3.0,
        exit_gain: float = 2.0,
        enter_floor: float = 0.010,
        exit_floor: float = 0.006,
        initial_noise: float = 0.003,
    ) -> None:
        self.noise = initial_noise
        self.speech = False
        self._enter_gain = enter_gain
        self._exit_gain = exit_gain
        self._enter_floor = enter_floor
        self._exit_floor = exit_floor

    def process(self, frame: np.ndarray) -> bool:
        """`frame`: float32 en [-1, 1], un bloque de 20 ms. Devuelve si hay voz."""
        rms = float(np.sqrt(np.mean(np.square(frame, dtype=np.float32)))) if frame.size else 0.0
        enter = max(self.noise * self._enter_gain, self._enter_floor)
        exit_ = max(self.noise * self._exit_gain, self._exit_floor)
        self.speech = rms > exit_ if self.speech else rms > enter
        if not self.speech:
            # El ruido de fondo solo se aprende en silencio: baja deprisa y sube con calma.
            self.noise += (rms - self.noise) * (0.2 if rms < self.noise else 0.02)
        return self.speech
