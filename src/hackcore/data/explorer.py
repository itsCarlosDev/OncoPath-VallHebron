"""Explorador de datasets: esquema, perfil y filas paginadas sobre ficheros autorizados.

Seguridad: el usuario solo aporta un id opaco (resuelto por `catalog`), nombres de columna que se
contrastan con el esquema real y valores que viajan como parámetros SQL (nunca concatenados). No hay
SQL libre. Los mensajes de error no incluyen rutas ni contenido de ficheros.

Rendimiento: el esquema se infiere UNA vez por (fichero, mtime, tamaño, codificación) y se reutiliza
(CSV con dialecto fijado, JSON con columnas explícitas), así que cada página no vuelve a inferir
tipos. Cada consulta tiene un límite de tiempo (`QUERY_TIMEOUT_S`) y DuckDB tiene memoria acotada.
"""

from __future__ import annotations

import json
import logging
import math
import threading
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import duckdb

from hackcore.config import DuckDBLimits
from hackcore.contracts import (
    ColumnProfile,
    DatasetColumn,
    DatasetInfo,
    DatasetList,
    DatasetProfile,
    DatasetRows,
    DatasetSummary,
)
from hackcore.data.catalog import (
    CatalogEntry,
    DatasetError,
    DatasetQueryError,
    DatasetTimeout,
    resolve_dataset,
    scan,
)
from hackcore.data.prepare import PrepareError, file_schema
from hackcore.data.sources import CSV_FORMATS, JSON_FORMATS, files_expr

log = logging.getLogger("hackcore.explorer")

QUERY_TIMEOUT_S = 20.0
MAX_COLUMNS = 200
MAX_LIMIT = 200
MAX_OFFSET = 10_000_000
MAX_SEARCH = 200
MAX_FILTERS = 8
MAX_CELL_CHARS = 2000
EXACT_MAX_BYTES = 64 * 1024 * 1024  # por encima, el perfil y el conteo inicial son parciales
SAMPLE_ROWS = 100_000
ENCODINGS = ("utf-8", "latin-1", "utf-16")
FILTER_OPS = ("eq", "neq", "contains", "gt", "gte", "lt", "lte", "is_null", "not_null")
_NEEDS_VALUE = {"eq", "neq", "contains", "gt", "gte", "lt", "lte"}
_ORDERED = {"gt", "gte", "lt", "lte"}
_NUMERIC_PREFIXES = (
    "TINYINT", "SMALLINT", "INTEGER", "BIGINT", "HUGEINT", "UTINYINT", "USMALLINT", "UINTEGER",
    "UBIGINT", "UHUGEINT", "FLOAT", "DOUBLE", "DECIMAL",
)  # fmt: skip
_TEMPORAL_PREFIXES = ("DATE", "TIMESTAMP", "TIME")
_NON_SCALAR_MARKERS = ("[", "STRUCT", "MAP", "UNION", "BLOB", "BIT", "ENUM")
_ROW_NUMBER = "__hc_rn"
_CACHE_SIZE = 128
_cache: dict[tuple, Any] = {}
_cache_lock = threading.Lock()


def _remember(key: tuple, value: Any) -> Any:
    with _cache_lock:
        if len(_cache) >= _CACHE_SIZE:
            _cache.pop(next(iter(_cache)))
        _cache[key] = value
    return value


def _ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _lit(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def _is_numeric(type_name: str) -> bool:
    return type_name.upper().startswith(_NUMERIC_PREFIXES)


def _is_temporal(type_name: str) -> bool:
    return type_name.upper().startswith(_TEMPORAL_PREFIXES)


def _is_scalar(type_name: str) -> bool:
    upper = type_name.upper()
    return not any(marker in upper for marker in _NON_SCALAR_MARKERS)


@dataclass(frozen=True)
class _Source:
    entry: CatalogEntry
    columns: tuple[tuple[str, str], ...]
    expr: str
    encoding: str | None
    signature: tuple


@dataclass(frozen=True)
class RowFilter:
    column: str
    op: str
    value: str | None = None


def _limits() -> DuckDBLimits:
    base = DuckDBLimits.from_env()
    return DuckDBLimits(base.memory_limit or "2GB", base.threads, base.temp_directory)


def _connect() -> duckdb.DuckDBPyConnection:
    from hackcore.data.sources import connect

    con = connect(_limits())
    con.execute("SET preserve_insertion_order = true")  # el orden por defecto es el del fichero
    con.execute("SET TimeZone = 'UTC'")  # instantes con zona horaria en UTC
    return con


def _readable_message(exc: Exception, encoding: str | None) -> str:
    """Mensaje seguro para un fallo de lectura: sin rutas ni contenido del fichero."""
    text = str(exc)
    lowered = text.lower()
    if any(k in lowered for k in ("utf-8", "unicode", "utf8", "encoding", "codific")):
        return (
            "El archivo no se puede leer con la codificación "
            f"{encoding or 'UTF-8'}. Prueba otra (por ejemplo latin-1)."
        )
    if isinstance(exc, PrepareError) and "/" not in text and "\\" not in text and len(text) < 300:
        return text  # mensajes propios de F3 («filas irregulares…»), que no llevan rutas
    return (
        "No se pudo leer el archivo: formato dañado, delimitador irregular o filas inconsistentes."
    )


def _read_expr(path: Path, suffix: str, schema, dialect) -> str:
    if suffix in JSON_FORMATS:
        # Columnas explícitas: evita volver a inferir tipos recorriendo el fichero en cada consulta.
        cols = ", ".join(f"{_lit(n)}: {_lit(t)}" for n, t in schema)
        return f"read_json({_lit(path.as_posix())}, columns={{{cols}}})"
    return files_expr([path], suffix, dialect)


def _open(root: Path, ds_id: str, encoding: str | None) -> _Source:
    entry = resolve_dataset(root, ds_id)
    suffix = entry.path.suffix.lower()
    if encoding is not None:
        if encoding not in ENCODINGS:
            raise DatasetQueryError(f"Codificación no admitida. Opciones: {', '.join(ENCODINGS)}.")
        if suffix not in CSV_FORMATS:
            raise DatasetQueryError("La codificación solo se puede elegir en archivos CSV y TSV.")
        if encoding == "utf-8":
            encoding = None
    try:
        stat = entry.path.stat()
    except OSError as exc:
        raise DatasetQueryError("El archivo ya no está disponible.") from exc
    signature = (str(entry.path), stat.st_mtime_ns, stat.st_size, encoding)
    with _cache_lock:
        cached = _cache.get(("source", signature))
    if cached is not None:
        return cached
    if stat.st_size == 0:
        raise DatasetQueryError("El archivo está vacío.")
    con = _connect()
    try:
        schema, dialect = file_schema(con, entry.path, encoding)
    except (PrepareError, duckdb.Error) as exc:
        log.warning("schema_failure type=%s", type(exc).__name__)
        raise DatasetQueryError(_readable_message(exc, encoding)) from exc
    finally:
        con.close()
    source = _Source(
        entry, schema, _read_expr(entry.path, suffix, schema, dialect), encoding, signature
    )
    return _remember(("source", signature), source)


def _execute(con: duckdb.DuckDBPyConnection, sql: str, params: list[Any] | None = None):
    """Ejecuta con límite de tiempo (interrumpe la consulta) y errores sin información interna."""
    fired = threading.Event()

    def stop() -> None:
        fired.set()
        con.interrupt()

    timer = threading.Timer(QUERY_TIMEOUT_S, stop)
    timer.daemon = True
    timer.start()
    try:
        return con.execute(sql, params or []).fetchall()
    except duckdb.Error as exc:
        if fired.is_set():
            raise DatasetTimeout("La consulta tardó demasiado y se canceló.") from exc
        log.warning("query_failure type=%s", type(exc).__name__)
        lowered = str(exc).lower()
        if isinstance(exc, duckdb.ConversionException) or "conversion" in lowered:
            raise DatasetQueryError(
                "Algún valor del filtro no es válido para el tipo de su columna."
            ) from exc
        if isinstance(exc, duckdb.OutOfMemoryException):
            raise DatasetQueryError("La consulta necesita demasiada memoria.") from exc
        raise DatasetQueryError(
            "No se pudo leer el archivo: puede haber cambiado o tener filas dañadas."
        ) from exc
    finally:
        timer.cancel()


def _select_item(name: str, type_name: str) -> str:
    """Columna a proyectar. DATE y los tipos con zona horaria viajan como texto: `fetchall` de
    TIMESTAMPTZ exige `pytz` (no instalado) y DATE «infinity» se leería como 9999-12-31."""
    ident = _ident(name)
    upper = type_name.upper()
    if "TIME ZONE" in upper or upper == "DATE":
        return f"CAST({ident} AS VARCHAR) AS {ident}"
    return ident


def _visible(source: _Source) -> tuple[tuple[tuple[str, str], ...], bool]:
    cols = source.columns
    return cols[:MAX_COLUMNS], len(cols) > MAX_COLUMNS


def _cell(value: Any, stats: dict[str, int]) -> Any:
    """Valor JSON seguro: sin NaN/Inf, sin enteros que JavaScript redondearía, texto acotado."""
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value if abs(value) <= 2**53 - 1 else str(value)
    if isinstance(value, float):
        if math.isfinite(value):
            return value
        return "NaN" if value != value else ("Infinity" if value > 0 else "-Infinity")
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, datetime | date | time):
        return value.isoformat()
    if isinstance(value, timedelta):
        return str(value)
    if isinstance(value, bytes | bytearray | memoryview):
        return f"<binario {len(value)} bytes>"
    if isinstance(value, list | tuple | dict | set):
        text = json.dumps(value, default=str, ensure_ascii=False)
    else:
        text = str(value)
    if len(text) > MAX_CELL_CHARS:
        stats["truncated"] += 1
        return text[:MAX_CELL_CHARS]
    return text


# --- Catálogo, esquema y perfil -----------------------------------------------------------------


def list_datasets(root: Path, *, mode: str, synthetic: bool) -> DatasetList:
    entries, truncated = scan(root)
    return DatasetList(
        mode=mode,
        synthetic=synthetic,
        datasets=[DatasetSummary(e.id, e.name, e.format, e.bytes) for e in entries],
        truncated=truncated,
    )


def _count(source: _Source, where: str, params: list[Any], key: tuple) -> int:
    cache_key = ("count", source.signature, key)
    with _cache_lock:
        cached = _cache.get(cache_key)
    if cached is not None:
        return cached
    con = _connect()
    try:
        total = int(_execute(con, f"SELECT count(*) FROM {source.expr} {where}", params)[0][0])
    finally:
        con.close()
    return _remember(cache_key, total)


def dataset_info(
    root: Path, ds_id: str, *, mode: str, synthetic: bool, encoding: str | None = None
) -> DatasetInfo:
    source = _open(root, ds_id, encoding)
    visible, truncated = _visible(source)
    entry = source.entry
    warnings: list[str] = []
    if truncated:
        warnings.append(f"Se muestran {MAX_COLUMNS} de {len(source.columns)} columnas.")
    if any(n.startswith("column") and n[6:].isdigit() for n, _ in source.columns):
        warnings.append("Hay columnas sin nombre (column0, column1…): ¿falta la fila de cabecera?")
    if len(source.columns) == 1 and entry.format in CSV_FORMATS:
        warnings.append(
            "Solo se detectó una columna: puede que el delimitador sea atípico o que haya "
            "líneas de título antes de la cabecera."
        )
    row_count: int | None = None
    if entry.format == "parquet" or entry.bytes <= EXACT_MAX_BYTES:
        row_count = _count(source, "", [], ())
        if row_count == 0:
            warnings.append("El dataset no tiene filas.")
    else:
        warnings.append("Archivo grande: el total de filas se calcula al consultar.")
    return DatasetInfo(
        id=entry.id,
        name=entry.name,
        format=entry.format,
        bytes=entry.bytes,
        data_mode=mode,
        synthetic=synthetic,
        encoding=source.encoding,
        column_count=len(source.columns),
        columns=[DatasetColumn(n, t) for n, t in visible],
        columns_truncated=truncated,
        row_count=row_count,
        row_count_exact=row_count is not None,
        warnings=warnings,
    )


def dataset_profile(root: Path, ds_id: str, *, encoding: str | None = None) -> DatasetProfile:
    source = _open(root, ds_id, encoding)
    cache_key = ("profile", source.signature)
    with _cache_lock:
        cached = _cache.get(cache_key)
    if cached is not None:
        return cached
    visible, _ = _visible(source)
    exact = source.entry.format == "parquet" or source.entry.bytes <= EXACT_MAX_BYTES
    origin = source.expr if exact else f"(SELECT * FROM {source.expr} LIMIT {SAMPLE_ROWS})"
    parts = ["count(*)"]
    for name, type_name in visible:
        ident = _ident(name)
        parts += [f"count({ident})", f"approx_count_distinct({ident})"]
        if _is_numeric(type_name) or _is_temporal(type_name):
            parts += [f"CAST(min({ident}) AS VARCHAR)", f"CAST(max({ident}) AS VARCHAR)"]
    con = _connect()
    try:
        row = _execute(con, f"SELECT {', '.join(parts)} FROM {origin}")[0]
    finally:
        con.close()
    examined = int(row[0])
    cursor = 1
    columns: list[ColumnProfile] = []
    warnings: list[str] = []
    empty: list[str] = []
    for name, type_name in visible:
        non_null, distinct = int(row[cursor]), int(row[cursor + 1])
        cursor += 2
        low = high = None
        if _is_numeric(type_name) or _is_temporal(type_name):
            low, high = row[cursor], row[cursor + 1]
            cursor += 2
        nulls = examined - non_null
        columns.append(
            ColumnProfile(
                name,
                type_name,
                nulls,
                round(100 * nulls / examined, 2) if examined else None,
                distinct,
                low,
                high,
            )  # fmt: skip
        )
        if examined and nulls == examined:
            empty.append(name)
    if empty:
        shown = ", ".join(f"«{n[:60]}»" for n in empty[:8])
        more = f" y {len(empty) - 8} más" if len(empty) > 8 else ""
        warnings.append(f"Columnas vacías (todo nulos): {shown}{more}.")
    if examined == 0:
        warnings.append("El dataset no tiene filas.")
    if not exact:
        warnings.append(
            f"Archivo grande: perfil sobre las primeras {examined:,} filas, no sobre todo."
        )
    profile = DatasetProfile(
        dataset_id=source.entry.id,
        scope="exact" if exact else "sample",
        rows_examined=examined,
        row_count=examined if exact else None,
        columns=columns,
        warnings=warnings,
    )
    return _remember(cache_key, profile)


# --- Filas paginadas ----------------------------------------------------------------------------


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _where(
    columns: dict[str, str], search: str | None, filters: list[RowFilter]
) -> tuple[str, list[Any], tuple]:
    clauses: list[str] = []
    params: list[Any] = []
    if search:
        pattern = f"%{_escape_like(search)}%"
        likes = [
            f"CAST({_ident(n)} AS VARCHAR) ILIKE ? ESCAPE '\\'"
            for n, t in columns.items()
            if "BLOB" not in t.upper()
        ]
        if likes:
            clauses.append("(" + " OR ".join(likes) + ")")
            params += [pattern] * len(likes)
    for flt in filters:
        type_name = columns.get(flt.column)
        if type_name is None:
            raise DatasetQueryError("Filtro sobre una columna que no existe.")
        if flt.op not in FILTER_OPS:
            raise DatasetQueryError("Operador de filtro no admitido.")
        ident = _ident(flt.column)
        if flt.op == "is_null":
            clauses.append(f"{ident} IS NULL")
        elif flt.op == "not_null":
            clauses.append(f"{ident} IS NOT NULL")
        else:
            if flt.value is None or (flt.value == "" and flt.op in _ORDERED):
                raise DatasetQueryError("Falta el valor del filtro.")
            if flt.op == "contains":
                clauses.append(f"CAST({ident} AS VARCHAR) ILIKE ? ESCAPE '\\'")
                params.append(f"%{_escape_like(flt.value)}%")
                continue
            if not _is_scalar(type_name):
                raise DatasetQueryError(f"La columna «{flt.column}» no admite ese filtro.")
            sql_op = {"eq": "=", "neq": "<>", "gt": ">", "gte": ">=", "lt": "<", "lte": "<="}[
                flt.op
            ]
            clauses.append(f"{ident} {sql_op} CAST(? AS {type_name})")
            params.append(flt.value)
    key = (search or "", tuple((f.column, f.op, f.value) for f in filters))
    return ("WHERE " + " AND ".join(clauses) if clauses else ""), params, key


def dataset_rows(
    root: Path,
    ds_id: str,
    *,
    offset: int = 0,
    limit: int = 50,
    search: str | None = None,
    sort: str | None = None,
    sort_dir: str | None = None,
    filters: list[RowFilter] | None = None,
    encoding: str | None = None,
) -> DatasetRows:
    if not isinstance(offset, int) or isinstance(offset, bool) or not 0 <= offset <= MAX_OFFSET:
        raise DatasetQueryError("Página fuera de rango.")
    if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= MAX_LIMIT:
        raise DatasetQueryError(f"El tamaño de página debe estar entre 1 y {MAX_LIMIT}.")
    search = (search or "").strip() or None
    if search and len(search) > MAX_SEARCH:
        raise DatasetQueryError("La búsqueda es demasiado larga.")
    filters = list(filters or [])
    if len(filters) > MAX_FILTERS:
        raise DatasetQueryError(f"Como máximo {MAX_FILTERS} filtros.")
    if sort_dir not in (None, "asc", "desc"):
        raise DatasetQueryError("Dirección de orden no válida.")

    source = _open(root, ds_id, encoding)
    visible, truncated = _visible(source)
    columns = dict(source.columns)
    if sort is not None and sort not in columns:
        raise DatasetQueryError("No se puede ordenar por una columna que no existe.")
    where, params, key = _where(columns, search, filters)

    total = _count(source, where, params, key)
    names = ", ".join(_select_item(n, t) for n, t in visible)
    rn = _ROW_NUMBER
    while rn in columns:
        rn += "_"
    if sort is None:
        sql = f"SELECT {names} FROM {source.expr} {where} LIMIT {limit} OFFSET {offset}"
        sort_dir_out = None
    else:
        direction = "DESC" if sort_dir == "desc" else "ASC"
        # Desempate por la posición original: páginas consecutivas no repiten ni saltan filas.
        sql = (
            f"SELECT {names} FROM (SELECT *, row_number() OVER () AS {rn} "
            f"FROM {source.expr}) {where} "
            f"ORDER BY {_ident(sort)} {direction} NULLS LAST, {rn} "
            f"LIMIT {limit} OFFSET {offset}"
        )
        sort_dir_out = "desc" if direction == "DESC" else "asc"
    con = _connect()
    try:
        raw = _execute(con, sql, params)
    finally:
        con.close()
    stats = {"truncated": 0}
    rows = [[_cell(v, stats) for v in row] for row in raw]
    return DatasetRows(
        dataset_id=source.entry.id,
        offset=offset,
        limit=limit,
        total=total,
        columns=[DatasetColumn(n, t) for n, t in visible],
        rows=rows,
        search=search,
        sort=sort,
        sort_dir=sort_dir_out,
        stable_order=True,
        truncated_cells=stats["truncated"],
        columns_truncated=truncated,
    )


__all__ = [
    "DatasetError",
    "RowFilter",
    "dataset_info",
    "dataset_profile",
    "dataset_rows",
    "list_datasets",
]
