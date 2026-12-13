"""Validación de rutas y archivos de entrada. Solo stdlib: no necesita el extra `docs`.

Las rutas se aceptan solo dentro de raíces autorizadas, sin enlaces simbólicos ni junctions en
ningún componente. Los archivos se validan por extensión y por firma antes de llegar al conversor,
para que un archivo corrupto nunca se acepte como texto plano.
"""

from __future__ import annotations

import os
import zipfile
from pathlib import Path

from hackcore.config import REPO_ROOT

SUPPORTED = (".pdf", ".docx", ".pptx")
TABULAR = (".xlsx", ".xlsm", ".xls", ".csv", ".tsv", ".parquet", ".json", ".jsonl")
MAX_BYTES = 50 * 1024 * 1024  # tamaño máximo del archivo de entrada
MAX_UNCOMPRESSED = 500 * 1024 * 1024  # suma descomprimida máxima de un contenedor OOXML
MAX_ZIP_ENTRIES = 10_000
MAX_RATIO = 200  # relación descomprimido/comprimido máxima (bombas zip)
_OOXML_MAIN = {".docx": "word/document.xml", ".pptx": "ppt/presentation.xml"}

PIPELINE_HINT = (
    "los datos tabulares destinados a cálculo o ML siguen el pipeline de datos de CF-016 "
    "(scripts/data.py), no esta conversión a Markdown"
)


class DocumentError(RuntimeError):
    """Fallo explícito y recuperable. `reason` es estable; el mensaje no incluye contenido."""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason


def _norm(path: Path) -> Path:
    return Path(os.path.normcase(os.path.abspath(path)))


def resolve_root(root: str | Path) -> Path:
    """Raíz autorizada: carpeta existente sin enlaces ni junctions en ningún componente."""
    p = Path(root).expanduser()
    if not p.is_absolute():
        p = REPO_ROOT / p
    # Antes de realpath (que los ocultaría) y sin abspath: este colapsaría «enlace/..».
    current = Path(p.anchor)
    for part in p.parts[1:]:
        current = current / part
        if _is_link(current):
            raise DocumentError(
                "symlink", "La raíz autorizada atraviesa un enlace simbólico o junction."
            )
    if not p.is_dir():
        raise DocumentError("bad-root", f"La raíz autorizada no existe o no es carpeta: {p}")
    return Path(os.path.realpath(p))


def _is_link(path: Path) -> bool:
    return path.is_symlink() or path.is_junction()


def resolve_input(candidate: str | Path, roots: list[Path]) -> tuple[Path, Path]:
    """Devuelve (archivo, raíz) si `candidate` está dentro de una raíz sin enlaces intermedios.

    Una ruta relativa se interpreta respecto a cada raíz por orden. Lanza `outside-root` si no
    queda dentro de ninguna y `symlink` si algún componente (incluida la raíz hasta el archivo)
    es un enlace simbólico o una junction.
    """
    raw = Path(candidate).expanduser()
    options = [raw] if raw.is_absolute() else [root / raw for root in roots]
    link_seen = False
    for option in options:
        lexical = _norm(option)
        for root in roots:
            base = _norm(root)
            if not lexical.is_relative_to(base):
                continue
            current = root
            for part in lexical.relative_to(base).parts:
                current = current / part
                if _is_link(current):
                    link_seen = True
                    break
            else:
                real = Path(os.path.realpath(option))
                if not _norm(real).is_relative_to(base):
                    link_seen = True
                    continue
                if not real.is_file():
                    raise DocumentError("not-found", f"No existe el archivo: {option.name}")
                return real, root
    if link_seen:
        raise DocumentError("symlink", "La ruta atraviesa un enlace simbólico o junction.")
    raise DocumentError("outside-root", "La ruta queda fuera de los directorios autorizados.")


def check_extension(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in TABULAR:
        raise DocumentError("tabular", f"{ext} no se convierte a Markdown: {PIPELINE_HINT}.")
    if ext not in SUPPORTED:
        raise DocumentError(
            "unsupported",
            f"Formato no admitido ({ext or 'sin extensión'}). Admitidos: " + ", ".join(SUPPORTED),
        )
    return ext


def check_file(path: Path, ext: str) -> int:
    """Valida tamaño, firma y estructura. Devuelve el tamaño en bytes."""
    size = path.stat().st_size
    if size == 0:
        raise DocumentError("empty", f"El archivo está vacío: {path.name}")
    if size > MAX_BYTES:
        raise DocumentError("too-large", f"Supera el máximo de {MAX_BYTES // 2**20} MiB.")
    if ext == ".pdf":
        with path.open("rb") as handle:
            if b"%PDF-" not in handle.read(1024):
                raise DocumentError("corrupt", f"No es un PDF válido: {path.name}")
        return size
    try:
        with zipfile.ZipFile(path) as archive:
            infos = archive.infolist()
            names = {i.filename for i in infos}
            if "[Content_Types].xml" not in names or _OOXML_MAIN[ext] not in names:
                raise DocumentError("corrupt", f"No es un {ext} válido: {path.name}")
            if len(infos) > MAX_ZIP_ENTRIES:
                raise DocumentError("zip-bomb", "El contenedor tiene demasiadas entradas.")
            total = sum(i.file_size for i in infos)
            packed = max(sum(i.compress_size for i in infos), 1)
            if total > MAX_UNCOMPRESSED or total / packed > MAX_RATIO:
                raise DocumentError("zip-bomb", "El contenido descomprimido es desproporcionado.")
    except zipfile.BadZipFile as exc:
        raise DocumentError("corrupt", f"No es un {ext} válido: {path.name}") from exc
    return size
