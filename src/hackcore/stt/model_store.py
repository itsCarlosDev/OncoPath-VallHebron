"""Modelo Whisper en una caché de usuario FUERA del repo: ubicación, descarga y reutilización.

Solo biblioteca estándar y sin imports relativos: `scripts/dev.py setup --with-stt` lo carga por
ruta
antes de que exista el entorno (no puede importar `hackcore`, que arrastra pandas y duckdb).

Garantías:
  * Revisión INMUTABLE del repo del modelo y SHA-256 esperado: el nombre o el tamaño no bastan.
  * La descarga va a `<modelo>.part` (reanudable). Solo si el hash coincide se renombra de forma
    atómica a su nombre final y se escribe el marcador `<modelo>.verified.json`. Un fallo nunca
    deja un modelo «válido».
  * Con el marcador vigente (mismo tamaño y mtime) no se vuelve a descargar ni a calcular el hash.
  * En el arranque de la app no hay red: solo se comprueba el marcador.
"""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import shutil
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

APP_DIR = "crowdflow"
CHUNK = 1024 * 1024
USER_AGENT = "crowdflow-setup/1.0"
TIMEOUT_S = 30


@dataclass(frozen=True)
class ModelSpec:
    name: str
    url: str
    sha256: str
    size: int


_REPO = "ggerganov/whisper.cpp"
# Commit del repo en Hugging Face que contiene este archivo
# (comprobado con las cabeceras x-linked-etag y x-linked-size).
_REVISION = "5359861c739e955e79d9a303bcbc70fb988958b1"
SMALL = ModelSpec(
    name="ggml-small.bin",
    url=f"https://huggingface.co/{_REPO}/resolve/{_REVISION}/ggml-small.bin",
    sha256="1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
    size=487_601_967,
)


class ModelError(RuntimeError):
    """Fallo de descarga o verificación, con un mensaje accionable."""


# ------------------------------------------------------------------ ubicación


def cache_root() -> Path:
    """Caché de usuario por plataforma. Nunca dentro del repo."""
    home = Path.home()
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or home / "AppData" / "Local")
    elif sys.platform == "darwin":
        base = home / "Library" / "Caches"
    else:
        base = Path(os.environ.get("XDG_CACHE_HOME") or home / ".cache")
    return base / APP_DIR / "whisper"


def model_file(spec: ModelSpec = SMALL, root: Path | None = None) -> Path:
    return (root or cache_root()) / spec.name


def _marker(path: Path) -> Path:
    return path.with_name(path.name + ".verified.json")


def _part(path: Path) -> Path:
    return path.with_name(path.name + ".part")


# ----------------------------------------------------------------- verificación


def is_verified(spec: ModelSpec = SMALL, root: Path | None = None) -> bool:
    """Comprobación barata (sin hash): el marcador coincide con el archivo actual."""
    path = model_file(spec, root)
    try:
        info = path.stat()
        data = json.loads(_marker(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    return (
        data.get("sha256") == spec.sha256
        and data.get("size") == info.st_size == spec.size
        and data.get("mtime_ns") == info.st_mtime_ns
    )


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


def _write_marker(spec: ModelSpec, path: Path) -> None:
    info = path.stat()
    payload = {
        "name": spec.name,
        "sha256": spec.sha256,
        "size": info.st_size,
        "mtime_ns": info.st_mtime_ns,
        "source": spec.url,
    }
    tmp = _marker(path).with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    os.replace(tmp, _marker(path))


def resolve_model(env: dict[str, str] | None = None) -> tuple[Path | None, str]:
    """Modelo y origen: `custom` (HACK_WHISPER_MODEL, sin verificar) o `cache` (verificado)."""
    environ = os.environ if env is None else env
    custom = (environ.get("HACK_WHISPER_MODEL") or "").strip()
    if custom:
        return Path(custom).expanduser(), "custom"
    if is_verified():
        return model_file(), "cache"
    return None, "cache"


# ------------------------------------------------------------------ descarga


def _format_mib(value: float) -> str:
    return f"{value / 1024 / 1024:.1f}"


def ensure_model(
    spec: ModelSpec = SMALL,
    root: Path | None = None,
    *,
    urlopen: Callable = urllib.request.urlopen,
    out: Callable[[str], None] = lambda text: print(text, flush=True),
) -> Path:
    """Deja el modelo verificado en la caché y devuelve su ruta. Si ya está, no usa la red."""
    path = model_file(spec, root)
    if is_verified(spec, root):
        out(f"Modelo ya verificado, no se descarga: {path}")
        return path

    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        # Existe pero sin marcador vigente: se comprueba el hash; si no cuadra, no se conserva.
        out("Comprobando el modelo existente (SHA-256)...")
        if sha256_file(path) == spec.sha256 and path.stat().st_size == spec.size:
            _write_marker(spec, path)
            out(f"Modelo verificado: {path}")
            return path
        out("El archivo existente no coincide con el esperado: se descarta.")
        path.unlink()
    _marker(path).unlink(missing_ok=True)

    free = shutil.disk_usage(path.parent).free
    part = _part(path)
    have = part.stat().st_size if part.exists() else 0
    if have > spec.size:
        part.unlink()
        have = 0
    if free < spec.size - have + 50 * 1024 * 1024:
        raise ModelError(
            f"Espacio insuficiente en {path.parent}: hacen falta ~{_format_mib(spec.size)} MiB "
            f"y hay {_format_mib(free)} MiB libres."
        )

    if have < spec.size:  # un .part ya completo (p. ej. caída antes del hash) solo se verifica
        _download(spec, part, have, urlopen, out)

    out("Verificando SHA-256...")
    actual = sha256_file(part)
    if actual != spec.sha256:
        part.unlink(missing_ok=True)
        raise ModelError(
            f"SHA-256 incorrecto (esperado {spec.sha256[:12]}..., obtenido {actual[:12]}...). "
            "Se ha descartado la descarga; vuelve a ejecutar el comando."
        )
    os.replace(part, path)  # atómico: el nombre final solo existe con el contenido verificado
    _write_marker(spec, path)
    out(f"Modelo verificado y listo: {path}")
    return path


def _download(
    spec: ModelSpec, part: Path, have: int, urlopen: Callable, out: Callable[[str], None]
) -> None:
    headers = {"User-Agent": USER_AGENT}
    if have:
        headers["Range"] = f"bytes={have}-"
        out(f"Reanudando la descarga desde {_format_mib(have)} MiB...")
    request = urllib.request.Request(spec.url, headers=headers)
    try:
        response = urlopen(request, timeout=TIMEOUT_S)
    except (urllib.error.URLError, OSError, http.client.HTTPException) as exc:
        raise ModelError(
            f"No se pudo conectar para descargar el modelo ({exc}). Comprueba Internet y repite el "
            "comando: se reanuda donde quedó."
        ) from exc
    with response:
        status = getattr(response, "status", None) or response.getcode()
        if have and status != 206:
            have = 0  # el servidor ignoró Range: se reinicia en limpio
        elif status not in (200, 206):
            raise ModelError(f"El servidor respondió {status} al pedir el modelo.")
        out(
            f"Descargando {spec.name} ({_format_mib(spec.size)} MiB) "
            f"desde {spec.url.split('/')[2]}..."
        )
        done = have
        started = time.monotonic()
        last_print = 0.0
        try:
            with part.open("ab" if have else "wb") as handle:
                while chunk := response.read(CHUNK):
                    handle.write(chunk)
                    done += len(chunk)
                    now = time.monotonic()
                    if now - last_print >= 2.0 or done >= spec.size:
                        last_print = now
                        rate = (done - have) / max(now - started, 1e-6)
                        out(
                            f"  {_format_mib(done)}/{_format_mib(spec.size)} MiB "
                            f"({100 * done / spec.size:.0f}%) {_format_mib(rate)} MiB/s"
                        )
        except (urllib.error.URLError, OSError, http.client.HTTPException) as exc:
            raise ModelError(
                f"La descarga se interrumpió ({exc}). Repite el comando para reanudarla."
            ) from exc
    if part.stat().st_size != spec.size:
        raise ModelError(
            f"Descarga incompleta ({_format_mib(part.stat().st_size)} de "
            f"{_format_mib(spec.size)} MiB). "
            "Repite el comando para reanudarla."
        )
