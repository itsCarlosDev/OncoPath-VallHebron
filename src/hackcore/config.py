"""Configuración por entorno. Sin rutas absolutas: todo se resuelve con pathlib.

Variables (ver .env.example):
  HACK_MODE       "sample" (por defecto) o "full".
  HACK_DUCKDB_MEMORY_LIMIT / HACK_DUCKDB_THREADS / HACK_DUCKDB_TEMP_DIRECTORY
                  Límites opcionales de DuckDB. Sin definir, no cambia el comportamiento.
  HACK_DATA_ROOT  Carpeta externa con los datos completos. Solo se exige en modo "full".
                  Si es relativa, se resuelve respecto a la raíz del repo (no al cwd).
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SAMPLE_DIR = REPO_ROOT / "tests" / "fixtures"
MODES = ("sample", "full")


class ConfigError(RuntimeError):
    """Configuración ausente o inválida, con un mensaje accionable."""


def load_dotenv(path: Path | None = None) -> None:
    """Carga .env UTF-8 (con o sin BOM) sin pisar variables ya definidas en el entorno."""
    if os.environ.get("ONCOPATH_NO_DOTENV") == "1":
        return
    path = path or REPO_ROOT / ".env"
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


@dataclass(frozen=True)
class Settings:
    mode: str
    data_dir: Path

    @classmethod
    def from_env(cls, mode: str | None = None) -> Settings:
        load_dotenv()
        mode = (mode or os.environ.get("HACK_MODE") or "sample").lower()
        if mode not in MODES:
            raise ConfigError(f"HACK_MODE='{mode}' no válido. Usa uno de: {', '.join(MODES)}.")
        if mode == "sample":
            return cls(mode, SAMPLE_DIR)
        root = os.environ.get("HACK_DATA_ROOT")
        if not root:
            raise ConfigError(
                "HACK_MODE=full requiere HACK_DATA_ROOT (carpeta con los datos). "
                "Defínela en .env o en el entorno."
            )
        data_dir = Path(root).expanduser()
        if not data_dir.is_absolute():
            data_dir = REPO_ROOT / data_dir  # una sola vez, respecto a la raíz del repo
        if not data_dir.is_dir():
            raise ConfigError(f"HACK_DATA_ROOT no existe o no es una carpeta: {data_dir}")
        return cls(mode, data_dir)


_MEMORY_RE = re.compile(r"^\d+(\.\d+)?\s?(KB|MB|GB|TB|KiB|MiB|GiB|TiB)$", re.IGNORECASE)


@dataclass(frozen=True)
class DuckDBLimits:
    """Recursos opcionales de DuckDB. Los límites de memoria no acotan todo el proceso."""

    memory_limit: str | None = None
    threads: int | None = None
    temp_directory: Path | None = None

    @classmethod
    def from_env(cls) -> DuckDBLimits:
        load_dotenv()
        memory = (os.environ.get("HACK_DUCKDB_MEMORY_LIMIT") or "").strip() or None
        if memory and not _MEMORY_RE.match(memory):
            raise ConfigError(
                f"HACK_DUCKDB_MEMORY_LIMIT='{memory}' no válido. Ejemplos: 4GB, 512MB, 1.5GiB."
            )
        raw_threads = (os.environ.get("HACK_DUCKDB_THREADS") or "").strip()
        threads = None
        if raw_threads:
            if not raw_threads.isdigit() or int(raw_threads) < 1:
                raise ConfigError(
                    f"HACK_DUCKDB_THREADS='{raw_threads}' no válido. Usa un entero >= 1."
                )
            threads = int(raw_threads)
        raw_temp = (os.environ.get("HACK_DUCKDB_TEMP_DIRECTORY") or "").strip()
        temp = None
        if raw_temp:
            temp = Path(raw_temp).expanduser()
            if not temp.is_absolute():
                temp = REPO_ROOT / temp  # igual que HACK_DATA_ROOT: respecto a la raíz del repo
        return cls(memory, threads, temp)

    def as_config(self) -> dict[str, str | int]:
        """Opciones para duckdb.connect(config=...): sin interpolar SQL."""
        config: dict[str, str | int] = {}
        if self.memory_limit:
            config["memory_limit"] = self.memory_limit
        if self.threads:
            config["threads"] = self.threads
        if self.temp_directory:
            config["temp_directory"] = str(self.temp_directory)
        return config
