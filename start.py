"""Arranca OncoPath en local con datos sintéticos: uv run --locked python start.py"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
EXTRAS = ("api", "excel", "stt")
EXPLORER_TEMPLATE = ROOT / "src" / "hackcore" / "pathways" / "explorer" / "pathway-explorer.html"
# Variables que podrían apuntar la demostración a datos o servicios ajenos a ella.
BLOCKED_PREFIXES = ("HACK_", "AI_", "ANOMALY_", "ONCOPATH_", "GEMINI_", "ANTHROPIC_")


def fail(message: str) -> None:
    raise SystemExit(f"OncoPath: {message}")


def install_neural_voices() -> None:
    """Voces Piper en la caché de usuario, con URL y SHA-256 fijados en `tts/voices.py`."""
    from hackcore.stt import model_store
    from hackcore.tts import voices

    os.environ.pop("HACK_TTS_DIR", None)  # el servidor arranca sin ella: misma caché para ambos
    root = voices.cache_root()
    print(
        "OncoPath: las voces derivan de «lessac», con licencia solo para investigación (README).",
        flush=True,
    )
    for voice in voices.VOICES:
        print(f"OncoPath: voz {voice.name}, licencia {voice.license}", flush=True)
        for file in voice.files:
            spec = model_store.ModelSpec(file.name, file.url, file.sha256, file.size)
            try:
                model_store.ensure_model(spec, root)
            except model_store.ModelError as exc:
                fail(f"No se pudo preparar la voz {voice.id}: {exc}")


def storage_root() -> Path:
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    result = (base / "OncoPath-VH" / "synthetic-demo").resolve()
    if result.is_relative_to(ROOT):
        fail("El almacén debe quedar fuera del repositorio.")
    return result


def local_explorer(raw: str) -> Path:
    """HTML del explorador indicado por la persona: debe quedar fuera del repositorio."""
    path = Path(raw).expanduser().resolve()
    if path.suffix.lower() not in (".html", ".htm") or not path.is_file():
        fail("--explorer-html debe apuntar a un fichero .html existente.")
    if path.is_relative_to(ROOT):
        fail("El HTML del explorador debe quedar fuera del repositorio.")
    return path


def environment(store: Path, *, fixtures: bool, explorer: Path | None = None) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(BLOCKED_PREFIXES)}
    # El explorador del Editor de vías es la plantilla sintética del repositorio, si está, o el
    # HTML que la persona indique para esta ejecución. Sin ninguno, la ruta muestra el editor.
    explorer = explorer or (EXPLORER_TEMPLATE if EXPLORER_TEMPLATE.is_file() else None)
    if explorer is not None:
        env["HACK_PATHWAY_EXPLORER_HTML"] = str(explorer)
    env.update(
        {
            "ONCOPATH_NO_DOTENV": "1",
            "ONCOPATH_SERVE_WEB": "1",
            "ONCOPATH_DEMO_COHORT": "0" if fixtures else "1",
            "HACK_MODE": "sample",
            "HACK_PATHWAYS_DIR": str(store / "pathways"),
            "HACK_INGESTION_DIR": str(store / "ingestion"),
            "ANOMALY_DEMO_MODE": "1",
            "ANOMALY_REVIEW_STORE": str(store / "anomaly-review.json"),
            "AI_PROVIDER": "disabled",
        }
    )
    return env


def own_origins(port: int) -> str:
    return f"http://127.0.0.1:{port},http://localhost:{port}"


def healthy(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=5) as response:
            return response.status == 200 and json.loads(response.read()).get("status") == "ok"
    except (OSError, ValueError, urllib.error.URLError):
        return False


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=0, help="puerto fijo (por defecto, uno libre)")
    parser.add_argument(
        "--fixtures", action="store_true", help="usar los fixtures mínimos en lugar de la cohorte"
    )
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument(
        "--with-voice-model",
        action="store_true",
        help="descargar (una vez, unos 490 MB desde Hugging Face) el modelo local de dictado",
    )
    parser.add_argument(
        "--with-tts",
        action="store_true",
        help="instalar la voz neuronal local (Piper, GPL-3.0) y descargar sus voces (unos 130 MB)",
    )
    parser.add_argument(
        "--keep-imports",
        action="store_true",
        help="recuperar como pacientes la última importación CSV confirmada",
    )
    parser.add_argument(
        "--skip-build", action="store_true", help="reutilizar web/dist ya compilado"
    )
    parser.add_argument(
        "--explorer-html",
        metavar="RUTA",
        help="uso local: HTML del explorador, fuera del repositorio (puede tener datos reales)",
    )
    args = parser.parse_args()
    if args.port and args.port < 1024:
        fail("Usa un puerto igual o superior a 1024.")

    uv, node, npm = shutil.which("uv"), shutil.which("node"), shutil.which("npm")
    if not (uv and node and npm):
        fail("Se necesitan uv y Node.js 24 con npm.")
    version = subprocess.run(
        [node, "--version"], capture_output=True, text=True, check=True
    ).stdout.strip()
    if not version.startswith("v24."):
        fail(f"Se necesita Node.js 24; detectado {version}.")

    store = storage_root()
    for name in ("pathways", "ingestion"):
        (store / name).mkdir(parents=True, exist_ok=True)
    explorer = local_explorer(args.explorer_html) if args.explorer_html else None
    env = environment(store, fixtures=args.fixtures, explorer=explorer)
    if explorer is not None:
        print(
            "OncoPath: explorador local indicado por ti; puede contener datos reales, "
            "no lo grabes ni lo compartas.",
            flush=True,
        )
    # Un CSV confirmado sustituye a la cohorte sintética: los de arranques anteriores solo cuentan
    # con --keep-imports. No se escribe en el almacén, que otra instancia puede estar usando.
    if not args.keep_imports:
        env["HACK_INGESTION_ACTIVE_SINCE"] = datetime.now(UTC).isoformat()

    print("OncoPath: preparando dependencias bloqueadas…", flush=True)
    sync = [uv, "sync", "--locked", "--inexact"]
    for extra in (*EXTRAS, *(("tts",) if args.with_tts else ())):
        sync += ["--extra", extra]
    subprocess.run(sync, cwd=ROOT, check=True)
    if args.with_voice_model:
        from hackcore.stt import model_store

        try:
            print(f"OncoPath: modelo de dictado en {model_store.ensure_model()}", flush=True)
        except model_store.ModelError as exc:
            fail(f"No se pudo preparar el modelo de dictado: {exc}")
    if args.with_tts:
        install_neural_voices()
    if not (WEB / "node_modules" / ".package-lock.json").is_file():
        subprocess.run([npm, "ci", "--ignore-scripts"], cwd=WEB, env=env, check=True)
    if not args.skip_build or not (WEB / "dist" / "index.html").is_file():
        print("OncoPath: compilando interfaz…", flush=True)
        subprocess.run([npm, "run", "build"], cwd=WEB, env=env, check=True)
    if not (WEB / "src" / "brand" / "brandMarks.local.tsx").is_file():
        print(
            "OncoPath: sin recursos institucionales ni 3D restringidos (docs/ASSETS.md).",
            flush=True,
        )

    with socket.socket() as sock:
        try:
            sock.bind(("127.0.0.1", args.port))
        except OSError:
            fail(f"El puerto {args.port} está ocupado.")
        port = sock.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    # El dictado solo admite orígenes declarados: el del propio servidor en este arranque.
    env["HACK_STT_EXTRA_ORIGINS"] = own_origins(port)
    server = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "apps.api:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
        ],
        cwd=ROOT,
        env=env,
    )
    try:
        deadline = time.monotonic() + 60
        while not healthy(url + "/api/health"):
            if server.poll() is not None:
                fail(f"La API terminó con código {server.returncode}.")
            if time.monotonic() > deadline:
                fail("La API no respondió al health check.")
            time.sleep(0.25)
        print(f"OncoPath listo en {url} (datos sintéticos). Ctrl+C para cerrar.", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        server.wait()
    finally:
        if server.poll() is None:
            server.terminate()
            try:
                server.wait(timeout=8)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()


if __name__ == "__main__":
    try:
        main()
    except (OSError, subprocess.CalledProcessError) as error:
        fail(f"Fallo al preparar o arrancar la aplicación: {error}")
    except KeyboardInterrupt:
        print("\nOncoPath cerrado.")
