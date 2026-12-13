"""Lectura perezosa de fuentes. DuckDB lee de disco: no carga todo el dataset en RAM."""

from __future__ import annotations

import glob
import os
import re
import stat
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import duckdb

from hackcore import config
from hackcore.config import ConfigError, DuckDBLimits
from hackcore.documents.safety import DocumentError, resolve_input, resolve_root

READERS = {
    ".csv": "read_csv_auto",
    ".tsv": "read_csv_auto",  # el sniffer detecta el tabulador; no se asume TSV para `.txt`
    ".parquet": "read_parquet",
    ".json": "read_json_auto",
    ".jsonl": "read_json_auto",
    ".ndjson": "read_json_auto",
}

GLOB_CHARS = "*?["
# Path puede reducir «s3://» a «s3:/». Una letra de unidad de Windows sigue siendo válida.
_URI_SCHEME = re.compile(r"^[a-z][a-z0-9+.-]+:/", re.IGNORECASE)

# Formatos cuyo lector infiere tipos desde una muestra: con la de DuckDB por defecto (20.480
# filas) un decimal tardío en una columna entera se trunca o redondea. Se infiere sobre todo el
# fichero (una pasada extra de lectura). Parquet lleva su esquema y no lo necesita.
JSON_FORMATS = {".json", ".jsonl", ".ndjson"}
CSV_FORMATS = {".csv", ".tsv"}


def inference_options(suffix: str) -> str:
    """Opciones de `read_csv_auto`/`read_json_auto` para inferir tipos sobre todo el dato.

    JSON además muestrea por defecto solo los 32 primeros ficheros de un glob: `-1` los lee todos.
    """
    suffix = suffix.lower()
    if suffix in CSV_FORMATS:
        return ", sample_size=-1"
    if suffix in JSON_FORMATS:
        return ", sample_size=-1, maximum_sample_files=-1"
    return ""


def has_glob(source: Path) -> bool:
    return any(c in source.as_posix() for c in GLOB_CHARS)


def _require_local_source(source: Path) -> None:
    if _URI_SCHEME.match(source.as_posix()):
        raise ConfigError("La fuente debe ser un fichero local. Las URI remotas no se admiten.")


def _local_absolute(path: Path, base: Path) -> Path:
    _require_local_source(path)
    if path.as_posix().startswith("//") or (path.anchor and not path.is_absolute()):
        raise ConfigError("Usa una ruta local con unidad y directorio explícitos.")
    if os.name == "nt" and any(
        ":" in part or Path(part).is_reserved() or (part != ".." and part.endswith((".", " ")))
        for part in path.parts[bool(path.anchor) :]
    ):
        raise ConfigError("Usa nombres locales sin dispositivos, flujos alternativos ni alias.")
    return base / path


def _local_mode(path: Path) -> int:
    """Inspecciona una entrada sin seguir enlaces ni puntos de reanálisis de Windows."""
    try:
        info = path.lstat()
    except (FileNotFoundError, NotADirectoryError):
        return 0
    if stat.S_ISLNK(info.st_mode) or (
        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    ):
        raise ConfigError("La ruta atraviesa un enlace simbólico, junction o punto de reanálisis.")
    return info.st_mode


def _checked_path(path: Path) -> int:
    current = Path(path.anchor)
    mode = _local_mode(current)
    for part in path.parts[1:]:
        current /= part
        mode = _local_mode(current)
        if not mode:
            break
    return mode


def check_local_output(path: Path) -> None:
    """Permite una salida aún inexistente, con los mismos controles locales de redirección."""
    _checked_path(_local_absolute(path, Path.cwd()))


def _glob_files(directory: Path, parts: tuple[str, ...]) -> Iterator[Path]:
    if not parts:
        return
    part, *rest_list = parts
    rest = tuple(rest_list)
    if part == "**":
        yield from _glob_files(directory, rest)
        # glob recursivo de stdlib sigue enlaces de directorio. Aquí se comprueba cada
        # entrada antes de descender. Los ocultos conservan la semántica de glob.
        for name in glob.iglob("*", root_dir=directory):
            child = directory / name
            mode = _local_mode(child)
            if stat.S_ISDIR(mode):
                yield from _glob_files(child, parts)
            elif not rest and stat.S_ISREG(mode):
                yield child
        return
    for name in glob.iglob(part, root_dir=directory):
        child = directory / name
        mode = _local_mode(child)
        if rest and stat.S_ISDIR(mode):
            yield from _glob_files(child, rest)
        elif not rest and stat.S_ISREG(mode):
            yield child


def expand_source(source: Path, *, authorized_root: str | None = None) -> list[Path]:
    """Ficheros que cubre `source`: él mismo o las coincidencias del glob (`*`, `?`, `[]`, `**`).

    Un fichero existente gana sobre la interpretación como glob (nombres con corchetes).
    Política: los ficheros ocultos (.nombre) NO casan con `*` ni `?` (semántica de `glob`); para
    incluirlos hay que nombrarlos con un patrón que empiece por punto (`.*.csv`).
    Con `authorized_root`, la preparación exige contención léxica y resuelta.
    Lanza ConfigError si no existe o si el patrón no coincide con nada.
    """
    absolute = _local_absolute(source, Path.cwd())
    root = None
    pattern_base = Path(absolute.anchor)
    if authorized_root:
        root_path = _local_absolute(Path(authorized_root).expanduser(), config.REPO_ROOT)
        if ".." in absolute.parts or ".." in root_path.parts:
            raise ConfigError("Evita componentes «..» al usar HACK_DATA_ROOT.")
        if not absolute.is_relative_to(root_path):
            raise ConfigError("La entrada debe quedar dentro de HACK_DATA_ROOT.")
        _checked_path(root_path)
        try:
            root = resolve_root(root_path)
        except DocumentError:
            raise ConfigError("HACK_DATA_ROOT debe ser una carpeta local existente.") from None
        pattern_base = root_path

    # Windows no permite «*» ni «?» como nombres literales; lstat da ERROR_INVALID_NAME.
    can_be_literal = os.name != "nt" or not any(c in absolute.as_posix() for c in "*?")
    if can_be_literal and stat.S_ISREG(_checked_path(absolute)):
        matches = [absolute]
    elif has_glob(absolute.relative_to(pattern_base)):
        parts = absolute.relative_to(pattern_base).parts
        split = next(i for i, part in enumerate(parts) if any(c in part for c in GLOB_CHARS))
        directory = pattern_base.joinpath(*parts[:split])
        if ".." in parts[split:]:
            raise ConfigError("Evita componentes «..» después del primer comodín.")
        matches = []
        if stat.S_ISDIR(_checked_path(directory)):
            if root is not None and not directory.resolve().is_relative_to(root):
                raise ConfigError("El directorio del patrón debe quedar dentro de HACK_DATA_ROOT.")
            matches = sorted(set(_glob_files(directory, parts[split:])))
        if not matches:
            raise ConfigError("Ningún fichero coincide con el patrón de entrada.")
    else:
        raise ConfigError("No se encuentra el dataset. Indica un fichero local legible.")

    if root is not None:
        try:
            matches = [resolve_input(match, [root])[0] for match in matches]
        except DocumentError:
            raise ConfigError(
                "Cada coincidencia debe ser un fichero dentro de HACK_DATA_ROOT."
            ) from None
    return matches


def reader_expr(source: Path) -> str:
    """Expresión SQL FROM para un fichero o un glob (p. ej. data/**/*.parquet).

    La ruta va como literal escapado y en formato POSIX (DuckDB lo admite en Windows).
    """
    _require_local_source(source)
    reader = READERS.get(source.suffix.lower())
    if reader is None:
        raise ValueError(f"Formato no soportado: '{source.suffix}'. Soportados: {sorted(READERS)}")
    literal = source.as_posix().replace("'", "''")
    return f"{reader}('{literal}'{inference_options(source.suffix)})"


def exact_file_literal(file: Path) -> str:
    """DuckDB interpreta patrones incluso en listas. Escapa un nombre ya validado."""
    return "'" + glob.escape(file.as_posix()).replace("'", "''") + "'"


@dataclass(frozen=True)
class CsvDialect:
    """Resultado de un único `sniff_csv(..., sample_size=-1)`: dialecto y columnas.

    Las lecturas posteriores usan `auto_detect=false` con estos valores, así que no vuelven a
    autodetectar nada con la muestra por defecto (20.480 filas) y leen lo mismo que se describió.
    """

    delimiter: str
    quote: str
    escape: str
    newline: str
    comment: str
    skip_rows: int
    has_header: bool
    date_format: str | None
    timestamp_format: str | None
    columns: tuple[tuple[str, str], ...]
    encoding: str | None = None  # None = UTF-8 (valor por defecto de DuckDB)

    def options(self) -> str:
        def lit(value: str) -> str:
            return "'" + value.replace("'", "''") + "'"

        # `(empty)` es la forma en que sniff_csv informa de "sin carácter"
        def char(value: str) -> str:
            return lit("" if value == "(empty)" else value)

        cols = ", ".join(f"{lit(n)}: {lit(ty)}" for n, ty in self.columns)
        parts = [
            "auto_detect=false",
            f"delim={char(self.delimiter)}",
            f"quote={char(self.quote)}",
            f"escape={char(self.escape)}",
            f"new_line={lit(self.newline)}",
            f"skip={self.skip_rows}",
            f"comment={char(self.comment)}",
            f"header={'true' if self.has_header else 'false'}",
            f"columns={{{cols}}}",
        ]
        if self.date_format:
            parts.append(f"dateformat={lit(self.date_format)}")
        if self.timestamp_format:
            parts.append(f"timestampformat={lit(self.timestamp_format)}")
        if self.encoding:
            parts.append(f"encoding={lit(self.encoding)}")
        return ", ".join(parts)


def files_expr(files: list[Path], suffix: str, dialect: CsvDialect | None = None) -> str:
    """Expresión FROM sobre una lista EXACTA de ficheros ya expandidos por `expand_source`.

    DuckDB no vuelve a interpretar ningún patrón: lo que se valida, hashea y documenta es lo
    que se lee. Para CSV, `dialect` (de un sniff completo) fija dialecto y tipos.
    """
    reader = READERS.get(suffix.lower())
    if reader is None:
        raise ValueError(f"Formato no soportado: '{suffix}'. Soportados: {sorted(READERS)}")
    literals = ", ".join(exact_file_literal(file) for file in files)
    if suffix.lower() in CSV_FORMATS and dialect is not None:
        return f"read_csv([{literals}], {dialect.options()})"
    return f"{reader}([{literals}]{inference_options(suffix)})"


def connect(limits: DuckDBLimits | None = None) -> duckdb.DuckDBPyConnection:
    """Conexión local en memoria. Sin `limits`, usa HACK_DUCKDB_* si están definidas."""
    limits = limits or DuckDBLimits.from_env()
    return duckdb.connect(
        ":memory:",
        config={
            **limits.as_config(),
            "autoinstall_known_extensions": False,
            "autoload_known_extensions": False,
        },
    )
