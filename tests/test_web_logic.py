"""Lógica pura del AI Dock (tests/web/*.test.ts) con `node --test` (Node 24 ejecuta TypeScript)."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which("node")


def _node_major() -> int:
    out = subprocess.run([NODE, "--version"], capture_output=True, text=True, check=False).stdout
    return int(out.strip().lstrip("v").split(".")[0] or 0)


@pytest.mark.skipif(NODE is None, reason="Node no instalado")
def test_dock_transcript_logic():
    if _node_major() < 24:
        pytest.skip("hace falta Node 24 (ejecuta TypeScript directamente)")
    # --test-force-exit: un temporizador pendiente (p. ej. un fallo del cliente) no debe colgar
    # la suite
    command = [NODE, "--test", "--test-force-exit", "tests/web/*.test.ts"]
    result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, check=False)
    assert result.returncode == 0, result.stdout[-3000:] + result.stderr[-2000:]
