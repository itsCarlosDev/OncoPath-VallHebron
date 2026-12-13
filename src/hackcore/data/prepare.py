"""Inspección y conversión acotada a Parquet. Batch manual: nunca se llama desde un endpoint.

Política: ante datos corruptos o esquemas distintos entre ficheros se falla con un mensaje
accionable; no se descartan filas en silencio. El RAW no se modifica nunca.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import platform
import re
import sys
import time
from collections.abc import Iterator
from contextlib import ExitStack
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from tempfile import NamedTemporaryFile

import duckdb

from hackcore.config import ConfigError, DuckDBLimits
from hackcore.data.sources import (
    CSV_FORMATS,
    CsvDialect,
    check_local_output,
    connect,
    exact_file_literal,
    expand_source,
    files_expr,
)

CONVERTIBLE = {".csv", ".tsv", ".json", ".jsonl", ".ndjson", ".parquet"}
_JSON_WHITESPACE = re.compile(r"[ \t\r\n]*")
_JSON_RECORD_LIMIT = 16 * 1024 * 1024
_JSON_STAGE_LIMIT_ENV = "HACK_JSON_STAGE_MAX_BYTES"
_JSON_STAGE_DEFAULT = 1024**3


class PrepareError(RuntimeError):
    """Entrada, salida o datos no aptos para convertir, con un mensaje accionable."""


def _check_format(source: Path) -> None:
    suffix = source.suffix.lower()
    if suffix not in CONVERTIBLE:
        raise PrepareError(f"Formato no soportado: '{suffix}'. Soportados: {sorted(CONVERTIBLE)}")


def _input_files(source: Path) -> list[Path]:
    try:
        return expand_source(source, authorized_root=os.environ.get("HACK_DATA_ROOT"))
    except OSError:
        if source.suffix.lower() == ".json":
            raise ConfigError(
                "Indica un fichero JSON local legible o un glob con coincidencias."
            ) from None
        raise


def _json_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    record = dict(pairs)
    if len(record) != len(pairs):
        raise PrepareError("JSON con claves repetidas. Usa una clave única por columna.")
    return record


def _json_records(file: Path) -> Iterator[dict[str, object]]:
    """Valida la gramática del array y decodifica como máximo un registro por vez."""
    decoder = json.JSONDecoder(
        object_pairs_hook=_json_object, parse_int=Decimal, parse_float=Decimal
    )
    malformed = "JSON malformado. Revisa llaves, comas y valores del array."
    with file.open(encoding="utf-8") as handle:
        buffer = ""
        pos = 0

        def read_more(size: int = 65536) -> bool:
            nonlocal buffer, pos
            chunk = handle.read(size)
            buffer = buffer[pos:] + chunk
            pos = 0
            return bool(chunk)

        def peek() -> str:
            nonlocal pos
            while True:
                pos = _JSON_WHITESPACE.match(buffer, pos).end()
                if pos < len(buffer):
                    return buffer[pos]
                if not read_more():
                    return ""

        if peek() != "[":
            raise PrepareError(
                "JSON requiere un array de registros en la raíz. Extrae explícitamente "
                "la colección del objeto envolvente o prepara un array de objetos planos."
            )
        pos += 1
        if peek() == "]":
            raise PrepareError("Array JSON vacío. Usa un fichero con al menos un registro.")
        while True:
            if peek() != "{":
                raise PrepareError(
                    "JSON malformado o fila no válida. Cada elemento debe ser un objeto plano."
                )
            while True:
                try:
                    record, pos = decoder.raw_decode(buffer, pos)
                    break
                except json.JSONDecodeError:
                    remaining = len(buffer) - pos
                    if remaining >= _JSON_RECORD_LIMIT:
                        raise PrepareError("Registro JSON demasiado grande o malformado.") from None
                    if not read_more(min(max(remaining, 65536), _JSON_RECORD_LIMIT - remaining)):
                        raise PrepareError(malformed) from None
                except (InvalidOperation, RecursionError):
                    raise PrepareError(malformed) from None
            yield record
            separator = peek()
            pos += 1
            if separator == "]":
                if peek():
                    raise PrepareError(malformed)
                return
            if separator != ",":
                raise PrepareError(malformed)


def _json_reader(files: list[Path], stack: ExitStack) -> tuple[tuple[tuple[str, str], ...], str]:
    """Materializa temporalmente escalares exactos, sin inferencia numérica del lector JSON."""
    raw_limit = os.environ.get(_JSON_STAGE_LIMIT_ENV, str(_JSON_STAGE_DEFAULT))
    try:
        limit = int(raw_limit) if re.fullmatch(r"[0-9]+", raw_limit) else 0
    except ValueError:
        limit = 0
    if limit <= 0:
        raise ConfigError(f"{_JSON_STAGE_LIMIT_ENV} debe ser un entero positivo en bytes.")

    try:
        names = ()
        kinds: dict[str, type] = {}
        widths: dict[str, tuple[int, int]] = {}
        handle = stack.enter_context(
            NamedTemporaryFile(prefix="hackcore-json-", suffix=".jsonl", delete_on_close=False)
        )
        staged = Path(handle.name)
        remaining = limit
        for file in files:
            if file.suffix.lower() != ".json":
                raise PrepareError("El glob JSON debe contener únicamente ficheros .json.")
            for record in _json_records(file):
                if not names:
                    names = tuple(record)
                    # Los nombres se usan en SQL, fuera del JSONL temporal.
                    for name in names:
                        name.encode("utf-8")
                    if (
                        not names
                        or any(not n or "\0" in n for n in names)
                        or len({n.casefold() for n in names}) != len(names)
                    ):
                        raise PrepareError(
                            "JSON requiere nombres de campo no vacíos, sin NUL y únicos "
                            "aunque cambien las mayúsculas."
                        )
                    fields = set(names)
                if record.keys() != fields:
                    raise PrepareError("Filas JSON con campos distintos. Unifica las claves.")
                values = {}
                for i, name in enumerate(names):
                    value = record[name]
                    if value is not None:
                        kind = type(value)
                        if kind not in (str, bool, Decimal):
                            raise PrepareError(
                                "JSON requiere valores planos: texto, booleanos, números "
                                "finitos o nulos. Aplana los valores anidados."
                            )
                        if kinds.setdefault(name, kind) is not kind:
                            raise PrepareError(
                                "Tipos incompatibles en una columna JSON. Unifica sus valores."
                            )
                        if isinstance(value, Decimal):
                            exponent = value.as_tuple().exponent
                            whole, scale = widths.get(name, (0, 0))
                            whole = max(whole, value.adjusted() + 1 if value else 0)
                            scale = max(scale, -exponent)
                            if whole + scale > 38:
                                raise PrepareError(
                                    "Precisión JSON fuera de DECIMAL(38). Exporta esa columna "
                                    "como texto para conservar su valor exacto."
                                )
                            widths[name] = (whole, scale)
                            value = format(value, "f") if value else "0"
                    values[f"c{i}"] = value
                row = json.dumps(values, ensure_ascii=False).encode("utf-8")
                if len(row) >= _JSON_RECORD_LIMIT:
                    raise PrepareError("Registro JSON demasiado grande. Reduce su tamaño.")
                remaining -= len(row) + 1
                if remaining < 0:
                    raise PrepareError(
                        f"El JSONL temporal supera el límite de {limit} bytes. "
                        "Divide la entrada en lotes o ajusta "
                        f"{_JSON_STAGE_LIMIT_ENV} al espacio temporal disponible."
                    )
                handle.write(row + b"\n")
        handle.close()
    except UnicodeError:
        raise PrepareError("JSON requiere texto UTF-8 y valores Unicode válidos.") from None
    except OSError:
        raise PrepareError(
            "No se pudo leer el JSON o escribir su temporal. Revisa permisos y espacio local."
        ) from None

    schema = []
    columns = []
    aliases = []
    for i, name in enumerate(names):
        dtype = "BOOLEAN" if kinds.get(name) is bool else "VARCHAR"
        if name in widths:
            whole, scale = widths[name]
            dtype = f"DECIMAL({max(1, whole + scale)},{scale})"
        schema.append((name, dtype))
        columns.append(f"'c{i}': '{dtype}'")
        aliases.append(f"c{i} AS {_ident(name)}")
    reader = (
        f"(SELECT {', '.join(aliases)} FROM read_json({exact_file_literal(staged)}, "
        f"format='newline_delimited', columns={{{', '.join(columns)}}}))"
    )
    return tuple(schema), reader


def _sniff_csv(
    con: duckdb.DuckDBPyConnection, file: Path, encoding: str | None = None
) -> CsvDialect:
    """Una única pasada completa por CSV: dialecto, columnas y tipos. SkipRows > 0 se rechaza:
    con filas irregulares el sniffer se salta líneas y devuelve column0..N sin error.
    """
    try:
        extra = f", encoding={_sql_literal_text(encoding)}" if encoding else ""
        cur = con.execute(
            f"SELECT * FROM sniff_csv({exact_file_literal(file)}, sample_size=-1{extra})"
        )
        names = [d[0] for d in cur.description]
        row = dict(zip(names, cur.fetchone(), strict=True))
    except duckdb.Error as exc:
        raise PrepareError(f"No se pudo analizar el CSV {file.name}: {exc}") from exc
    if row["SkipRows"]:
        raise PrepareError(
            f"{file.name}: DuckDB omitiría {row['SkipRows']} línea(s) al inicio (filas irregulares "
            "o líneas de cabecera/comentario). No se convierte en silencio: corrige el fichero."
        )
    return CsvDialect(
        delimiter=row["Delimiter"],
        quote=row["Quote"],
        escape=row["Escape"],
        newline=row["NewLineDelimiter"],
        comment=row["Comment"],
        skip_rows=int(row["SkipRows"]),
        has_header=bool(row["HasHeader"]),
        date_format=row["DateFormat"],
        timestamp_format=row["TimestampFormat"],
        columns=tuple((str(c["name"]), str(c["type"])) for c in row["Columns"]),
        encoding=encoding,
    )


def _schema(
    con: duckdb.DuckDBPyConnection, file: Path, encoding: str | None = None
) -> tuple[tuple[tuple[str, str], ...], CsvDialect | None]:
    if file.stat().st_size == 0:
        raise PrepareError(f"{file.name} está vacío (0 bytes).")
    dialect = None
    if file.suffix.lower() in CSV_FORMATS:
        dialect = _sniff_csv(con, file, encoding)
        schema = dialect.columns
    else:
        try:
            rows = con.execute(f"DESCRIBE SELECT * FROM {files_expr([file], file.suffix)}")
            schema = tuple((str(r[0]), str(r[1])) for r in rows.fetchall())
        except duckdb.Error as exc:
            raise PrepareError(f"No se pudo leer {file.name}: {exc}") from exc
    if not schema:
        raise PrepareError(f"{file.name} no tiene columnas (¿fichero vacío?).")
    if dialect is not None and len(schema) == 1:
        _guard_single_column(file, schema[0][0])
    return schema, dialect


def file_schema(
    con: duckdb.DuckDBPyConnection, file: Path, encoding: str | None = None
) -> tuple[tuple[tuple[str, str], ...], CsvDialect | None]:
    """Esquema (y dialecto CSV/TSV) de UN fichero con las mismas garantías que `inspect`."""
    return _schema(con, file, encoding)


def _guard_single_column(file: Path, column: str) -> None:
    """El autodetector de CSV puede colapsar a una sola columna si alguna fila es irregular,
    y convertiría datos mal leídos sin avisar. Un nombre de columna con delimitador lo delata.
    """
    delimiters = [d for d in (",", ";", "	", "|") if d in column]
    if delimiters:
        raise PrepareError(
            f"{file.name}: DuckDB no detectó el delimitador (una sola columna llamada "
            f"'{column}'). Hay filas irregulares o un delimitador atípico; revisa el fichero."
        )


def _schemas(
    con: duckdb.DuckDBPyConnection, files: list[Path]
) -> tuple[dict[Path, tuple], dict[Path, CsvDialect]]:
    schemas, dialects = {}, {}
    for f in files:
        schemas[f], dialect = _schema(con, f)
        if dialect is not None:
            dialects[f] = dialect
    return schemas, dialects


def _dialect_mismatch(dialects: dict[Path, CsvDialect]) -> str | None:
    """Los CSV de una misma fuente se leen con un único dialecto: si difieren, no se aplica
    en silencio el del primero a todos.
    """
    first_file, first = next(iter(dialects.items()), (None, None))
    for f, d in dialects.items():
        if d != first:
            return (
                f"Dialectos CSV distintos entre ficheros: {first_file.name} y {f.name} difieren "
                "en delimitador, comillas, cabecera, saltos de línea o formatos de fecha."
            )
    return None


def _drift(schemas: dict[Path, tuple]) -> str | None:
    distinct = {s for s in schemas.values()}
    if len(distinct) <= 1:
        return None
    first = next(iter(schemas.items()))
    other = next((f, s) for f, s in schemas.items() if s != first[1])
    return (
        f"Esquemas distintos entre ficheros: {first[0].name} tiene {len(first[1])} columnas "
        f"y {other[0].name} tiene {len(other[1])} o tipos/nombres diferentes."
    )


def _ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def geo_quality(con: duckdb.DuckDBPyConnection, src: str, lat: str, lon: str) -> dict:
    """Calidad de coordenadas en una sola pasada (lectura completa). Solo informa; no corrige.

    `invertidos_sospechosos` solo detecta pares claramente imposibles (lat fuera de ±90 con lon
    dentro de ±90): un par invertido dentro de rango no se puede detectar sin conocer la zona;
    compara `bbox_p01_p99` con la región esperada.
    """
    la, lo = f"TRY_CAST({_ident(lat)} AS DOUBLE)", f"TRY_CAST({_ident(lon)} AS DOUBLE)"
    row = con.execute(
        f"""SELECT count(*),
            count(*) FILTER (WHERE {_ident(lat)} IS NULL OR {_ident(lon)} IS NULL),
            count(*) FILTER (WHERE ({_ident(lat)} IS NOT NULL AND {la} IS NULL)
                                OR ({_ident(lon)} IS NOT NULL AND {lo} IS NULL)),
            count(*) FILTER (WHERE {la} = 0 AND {lo} = 0),
            count(*) FILTER (WHERE {la} IS NOT NULL AND {lo} IS NOT NULL
                                AND ({la} NOT BETWEEN -90 AND 90 OR {lo} NOT BETWEEN -180 AND 180)),
            count(*) FILTER (WHERE {la} NOT BETWEEN -90 AND 90 AND {lo} BETWEEN -90 AND 90),
            min({la}) FILTER (WHERE {la} BETWEEN -90 AND 90 AND {lo} BETWEEN -180 AND 180),
            max({la}) FILTER (WHERE {la} BETWEEN -90 AND 90 AND {lo} BETWEEN -180 AND 180),
            min({lo}) FILTER (WHERE {la} BETWEEN -90 AND 90 AND {lo} BETWEEN -180 AND 180),
            max({lo}) FILTER (WHERE {la} BETWEEN -90 AND 90 AND {lo} BETWEEN -180 AND 180),
            approx_quantile({la}, 0.01), approx_quantile({la}, 0.99),
            approx_quantile({lo}, 0.01), approx_quantile({lo}, 0.99)
            FROM {src}"""
    ).fetchone()
    total, nulls, not_numeric, zeros, out_of_range, swapped = (int(v) for v in row[:6])
    return {
        "lat": lat,
        "lon": lon,
        "rows": total,
        "nulos": nulls,
        "no_numericos": not_numeric,
        "cero_cero": zeros,
        "fuera_de_rango": out_of_range,
        "invertidos_sospechosos": swapped,
        "bbox_valido": {"lat": [row[6], row[7]], "lon": [row[8], row[9]]},
        "bbox_p01_p99": {"lat": [row[10], row[11]], "lon": [row[12], row[13]]},
    }


def inspect_source(
    source: Path,
    sample: int = 0,
    count: bool = False,
    limits: DuckDBLimits | None = None,
    lat: str | None = None,
    lon: str | None = None,
) -> dict:
    """Formato, ficheros, tamaño y esquema tentativo. La muestra y el conteo son opcionales:
    `count` implica una lectura completa y la muestra puede contener datos privados.
    Con `lat` y `lon` añade la calidad de coordenadas (lectura completa).
    """
    if (lat is None) != (lon is None):
        raise PrepareError("--lat y --lon se usan juntos.")
    _check_format(source)
    files = _input_files(source)
    is_json = source.suffix.lower() == ".json"
    with ExitStack() as stack, connect(limits) as con:
        if is_json:
            first, src = _json_reader(files, stack)
            drift = None
        else:
            schemas, dialects = _schemas(con, files)
            first = schemas[files[0]]
            drift = _drift(schemas) or _dialect_mismatch(dialects)
            src = files_expr(files, source.suffix, next(iter(dialects.values()), None))
        result: dict = {
            "format": source.suffix.lower().lstrip("."),
            "files": len(files),
            "bytes": sum(f.stat().st_size for f in files),
            "schema": [{"name": n, "type": t} for n, t in first],
            "problems": [],
        }
        if drift:
            result["problems"].append(drift)
        try:
            if sample > 0:
                cur = con.execute(f"SELECT * FROM {src} LIMIT {int(sample)}")
                cols = [d[0] for d in cur.description]
                result["sample"] = [dict(zip(cols, row, strict=True)) for row in cur.fetchall()]
            if count:
                result["rows"] = con.execute(f"SELECT count(*) FROM {src}").fetchone()[0]
            if lat is not None and lon is not None:
                names = {n for n, _ in first}
                missing = [c for c in (lat, lon) if c not in names]
                if missing:
                    raise PrepareError(
                        f"Columnas inexistentes: {', '.join(missing)}. Disponibles: {sorted(names)}"
                    )
                geo = geo_quality(con, src, lat, lon)
                result["geo"] = geo
                for key, text in (
                    ("nulos", "filas con lat o lon nulos"),
                    ("no_numericos", "filas con lat o lon no numéricos"),
                    ("cero_cero", "filas en (0, 0)"),
                    ("fuera_de_rango", "filas fuera de rango (lat ±90, lon ±180)"),
                    ("invertidos_sospechosos", "filas con lat/lon probablemente invertidos"),
                ):
                    if geo[key]:
                        result["problems"].append(f"{geo[key]} {text}")
        except duckdb.Error as exc:
            if is_json:
                raise PrepareError(
                    "No se pudo consultar el JSON. Revisa las opciones y los límites de DuckDB."
                ) from None
            raise PrepareError(f"Error leyendo {source}: {exc}") from exc
    return result


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _sql_literal_text(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def _sql_literal(path: Path) -> str:
    return "'" + path.as_posix().replace("'", "''") + "'"


def to_parquet(
    source: Path,
    output: Path,
    overwrite: bool = False,
    hash_inputs: bool = False,
    limits: DuckDBLimits | None = None,
    command: list[str] | None = None,
    geo_sort: tuple[str, str, float] | None = None,
) -> dict:
    """Convierte CSV/TSV/JSON/JSONL/NDJSON/Parquet y escribe `<output>.manifest.json`.

    Escribe a un fichero temporal y renombra al terminar; el manifiesto solo existe si la
    conversión se completó. Rechaza sobrescribir una salida existente salvo `overwrite`.

    `geo_sort=(lat, lon, delta)` ordena las filas por celda de `delta` grados. Acelera mucho las
    consultas por bbox (poda de grupos de filas) y comprime mejor, pero cambia el orden de las
    filas y necesita memoria/disco temporal (ver HACK_DUCKDB_TEMP_DIRECTORY).
    """
    _check_format(source)
    if output.suffix.lower() != ".parquet":
        raise PrepareError("La salida debe terminar en .parquet.")
    manifest_path = output.with_name(output.name + ".manifest.json")
    tmp = output.with_name(output.name + ".tmp")
    manifest_tmp = manifest_path.with_name(manifest_path.name + ".tmp")
    for destination in (output, manifest_path, tmp, manifest_tmp):
        check_local_output(destination)
    if output.is_dir():
        raise PrepareError("--output es un directorio. Indica un fichero .parquet.")
    files = _input_files(source)
    is_json = source.suffix.lower() == ".json"
    resolved_inputs = {f.resolve() for f in files}
    if output.resolve() in resolved_inputs:
        raise PrepareError(
            "La salida coincide con un fichero de entrada: el RAW no se sobrescribe."
        )
    if manifest_path.resolve() in resolved_inputs:
        raise PrepareError("El manifiesto coincide con una entrada. Elige otra salida.")
    if (output.exists() or manifest_path.exists()) and not overwrite:
        raise PrepareError("La salida ya existe. Usa otra ruta o --overwrite si es intencionado.")
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp.unlink(missing_ok=True)  # resto de una ejecución fallida anterior, generado por nosotros

    with ExitStack() as output_stack:
        output_stack.callback(tmp.unlink, missing_ok=True)
        started = time.monotonic()
        with ExitStack() as stack, connect(limits) as con:
            if is_json:
                schema, reader = _json_reader(files, stack)
            else:
                schemas, dialects = _schemas(con, files)
                drift = _drift(schemas) or _dialect_mismatch(dialects)
                if drift:
                    raise PrepareError(
                        drift
                        + " No se convierte; unifica los ficheros o conviértelos por separado."
                    )
                schema = schemas[files[0]]
                reader = files_expr(files, source.suffix, next(iter(dialects.values()), None))
            order_by = ""
            if geo_sort is not None:
                lat, lon, delta = geo_sort
                names = {n for n, _ in schema}
                missing = [c for c in (lat, lon) if c not in names]
                if missing:
                    raise PrepareError(
                        f"Columnas inexistentes para --geo-sort: {', '.join(missing)}. "
                        f"Disponibles: {sorted(names)}"
                    )
                if not (delta > 0 and math.isfinite(delta)):
                    raise PrepareError(
                        f"El tamaño de celda de --geo-sort debe ser > 0, no {delta}."
                    )
                order_by = (
                    f" ORDER BY floor(TRY_CAST({_ident(lat)} AS DOUBLE) / {float(delta)!r}), "
                    f"floor(TRY_CAST({_ident(lon)} AS DOUBLE) / {float(delta)!r})"
                )
            try:
                rows_written = con.execute(
                    f"COPY (SELECT * FROM {reader}{order_by}) "
                    f"TO {_sql_literal(tmp)} (FORMAT parquet)"
                ).fetchone()[0]
            except duckdb.Error as exc:
                if is_json:
                    raise PrepareError(
                        "Fallo al convertir el JSON. "
                        "Revisa el espacio local y los límites de DuckDB."
                    ) from None
                raise PrepareError(
                    f"Fallo al convertir {source}: {exc}. No se descartan filas en silencio: "
                    "corrige el dato o declara delimitador/encoding/tipos."
                ) from exc
        manifest = {
            "created_utc": datetime.now(UTC).isoformat(timespec="seconds"),
            "command": command if command is not None else sys.argv,
            "versions": {
                "python": platform.python_version(),
                "duckdb": duckdb.__version__,
                "os": f"{platform.system()} {platform.machine()}",
            },
            "limits": (limits or DuckDBLimits.from_env()).as_config(),
            "sources": [
                {
                    "path": f.as_posix(),
                    "bytes": f.stat().st_size,
                    **({"sha256": _sha256(f)} if hash_inputs else {}),
                }
                for f in files
            ],
            "schema": [{"name": n, "type": t} for n, t in schema],
            "rows_written": rows_written,
            **(
                {"geo_sort": {"lat": geo_sort[0], "lon": geo_sort[1], "cell_deg": geo_sort[2]}}
                if geo_sort
                else {}
            ),
            "output": {"path": output.as_posix(), "bytes": tmp.stat().st_size},
            "duration_s": round(time.monotonic() - started, 3),
        }
        manifest_tmp.unlink(missing_ok=True)
        output_stack.callback(manifest_tmp.unlink, missing_ok=True)
        manifest_tmp.write_text(
            json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        # Retira el manifiesto anterior antes de reemplazar el Parquet. Si falla la publicación
        # queda un Parquet sin manifiesto, que se puede detectar.
        manifest_path.unlink(missing_ok=True)
        tmp.replace(output)
        manifest_tmp.replace(manifest_path)
    return manifest
