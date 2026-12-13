"""Catálogo de datasets autorizados: descubre ficheros dentro de UNA carpeta raíz y los identifica
con ids opacos. El navegador nunca envía rutas: solo ids que este módulo resuelve.

Reglas: sin ocultos ni dotfiles, sin enlaces simbólicos que escapen de la raíz, sin ficheros
especiales, solo formatos de lectura conocidos, y recorrido acotado (profundidad y nº de ficheros).
Los mensajes de error no contienen rutas absolutas.
"""

from __future__ import annotations

import hashlib
import os
import re
import stat
from dataclasses import dataclass
from pathlib import Path

EXPLORABLE = frozenset({".csv", ".tsv", ".parquet", ".jsonl", ".ndjson", ".json"})
MAX_FILES = 500
MAX_DEPTH = 4
MAX_SCANNED = 20_000  # entradas inspeccionadas: corta un árbol enorme aunque casi nada case
ID_RE = re.compile(r"^ds_[0-9a-f]{16}$")
_SKIP_DIRS = frozenset({"__pycache__", "node_modules"})
_GLOB_CHARS = frozenset("*?[")
_HIDDEN_ATTR = getattr(stat, "FILE_ATTRIBUTE_HIDDEN", 0)


class DatasetError(Exception):
    """Error esperado del explorador, con un mensaje seguro para mostrar al usuario."""

    status = 422

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


class DatasetNotFound(DatasetError):
    status = 404


class DatasetQueryError(DatasetError):
    status = 422


class DatasetTimeout(DatasetError):
    status = 504


@dataclass(frozen=True)
class CatalogEntry:
    id: str
    name: str  # ruta relativa a la raíz, en formato POSIX (nunca absoluta)
    format: str
    bytes: int
    path: Path  # solo uso interno: no se serializa


def dataset_id(relative_name: str) -> str:
    return "ds_" + hashlib.sha256(relative_name.encode("utf-8")).hexdigest()[:16]


def _hidden(entry: os.DirEntry) -> bool:
    if entry.name.startswith("."):
        return True
    try:
        return bool(
            getattr(entry.stat(follow_symlinks=False), "st_file_attributes", 0) & _HIDDEN_ATTR
        )
    except OSError:
        return True


def _inside(root: Path, candidate: Path) -> Path | None:
    try:
        resolved = candidate.resolve(strict=True)
    except (OSError, RuntimeError):
        return None
    return resolved if resolved.is_relative_to(root) else None


def scan(root: Path) -> tuple[list[CatalogEntry], bool]:
    """(entradas ordenadas por nombre, ¿recortado?). Recorrido acotado y determinista."""
    try:
        base = root.resolve(strict=True)
    except (OSError, RuntimeError):
        return [], False
    found: list[CatalogEntry] = []
    scanned = 0
    truncated = False
    stack: list[tuple[Path, int]] = [(base, 0)]
    while stack and not truncated:
        folder, depth = stack.pop()
        try:
            entries = sorted(os.scandir(folder), key=lambda e: e.name.casefold())
        except OSError:
            continue
        for entry in entries:
            scanned += 1
            if scanned > MAX_SCANNED or len(found) >= MAX_FILES:
                truncated = True
                break
            try:
                if _hidden(entry):
                    continue
                if entry.is_dir(follow_symlinks=False):
                    # Enlaces simbólicos y uniones de Windows (junctions) pueden salir de la raíz.
                    if (
                        depth < MAX_DEPTH
                        and entry.name not in _SKIP_DIRS
                        and _inside(base, Path(entry.path)) is not None
                        and not entry.is_symlink()
                        and not entry.is_junction()
                    ):
                        stack.append((Path(entry.path), depth + 1))
                    continue
                suffix = Path(entry.name).suffix.lower()
                if suffix not in EXPLORABLE:
                    continue
                if _GLOB_CHARS.intersection(entry.name):
                    continue  # DuckDB leería otro fichero que case con el patrón (b[1] → b1)
                real = _inside(base, Path(entry.path))  # sigue enlaces, pero deben quedar dentro
                if real is None or not real.is_file():
                    continue
                info = real.stat()
                if not stat.S_ISREG(info.st_mode):
                    continue
                relative = Path(entry.path).relative_to(base).as_posix()
                found.append(
                    CatalogEntry(
                        dataset_id(relative), relative, suffix.lstrip("."), info.st_size, real
                    )
                )
            except (OSError, ValueError):
                continue
    found.sort(key=lambda e: e.name.casefold())
    return found, truncated


def resolve_dataset(root: Path, ds_id: str) -> CatalogEntry:
    """Id opaco -> entrada del catálogo. Un id desconocido o malformado es «no encontrado»."""
    if not isinstance(ds_id, str) or not ID_RE.match(ds_id):
        raise DatasetNotFound("Dataset no encontrado.")
    entries, _ = scan(root)
    for entry in entries:
        if entry.id == ds_id:
            return entry
    raise DatasetNotFound("Dataset no encontrado.")
