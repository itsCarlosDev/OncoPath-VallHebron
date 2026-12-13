"""Nodos geográficos universales (T-031): de cualquier dataset a puntos {id, título, lat, lng}.

Reutiliza la lectura segura del explorador (ids opacos, esquema real, parámetros, límite de
tiempo): no hay otro camino de lectura de ficheros. Las coordenadas se validan SIEMPRE como WGS84
en grados. Un CRS proyectado (p. ej. UTM, EPSG:25831) se detecta y se avisa, pero no se
convierte: suponer que sus números son latitud y longitud pintaría el mapa en un sitio
equivocado sin ningún aviso.

La validación y los recuentos se hacen en DuckDB sobre TODO el conjunto filtrado; al navegador
solo viajan hasta `MAX_NODES` nodos (una muestra determinista repartida por el fichero).
"""

from __future__ import annotations

import math
import re
from pathlib import Path
from typing import Any

from hackcore.contracts import GeoNode, GeoNodes, GeoSkipped, GeoSuggestion
from hackcore.data.catalog import DatasetQueryError
from hackcore.data.explorer import (
    MAX_COLUMNS,
    RowFilter,
    _cell,
    _connect,
    _execute,
    _ident,
    _is_numeric,
    _is_scalar,
    _open,
    _where,
)

DEFAULT_NODES = 5_000
MAX_NODES = 10_000
MAX_PROPERTIES = 20
MAX_TEXT = 200
MAX_DESCRIPTION = 1_000

_LAT = {"lat", "latitude", "latitud", "latitudine"}
_LNG = {"lng", "lon", "long", "longitude", "longitud", "longitudine"}
_TITLE = {"title", "titulo", "nombre", "name", "label", "etiqueta", "nom"}
_ID = {"id", "uuid", "guid", "codigo", "code", "key"}
_CATEGORY = {"category", "categoria", "type", "tipo", "class", "clase", "kind"}
_STATUS = {"status", "estado", "state", "estat"}
_DESCRIPTION = {"description", "descripcion", "desc", "detail", "detalle", "nota", "notes"}


def _tokens(name: str) -> list[str]:
    spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", name)
    return [t for t in re.split(r"[^A-Za-z0-9]+", spaced.lower()) if t]


def _is_coord_type(type_name: str) -> bool:
    return _is_numeric(type_name) or type_name.upper().startswith("VARCHAR")


def _pick(columns: list[tuple[str, str]], names: set[str], *, coord: bool = False) -> str | None:
    """Primera columna cuyo nombre (entero o por palabras) está en `names`; exacta antes."""
    usable = [(n, t) for n, t in columns if (_is_coord_type(t) if coord else _is_scalar(t))]
    for n, _ in usable:
        if n.strip().lower() in names:
            return n
    for n, _ in usable:
        if any(token in names for token in _tokens(n)):
            return n
    return None


def suggest_geo_columns(root: Path, ds_id: str, *, encoding: str | None = None) -> GeoSuggestion:
    source = _open(root, ds_id, encoding)
    columns = list(source.columns[:MAX_COLUMNS])
    lat = _pick(columns, _LAT, coord=True)
    lng = _pick(columns, _LNG, coord=True)
    if lat is None or lng is None or lat == lng:
        lat = lng = None  # media pareja no sirve
    others = [(n, t) for n, t in columns if n not in (lat, lng)]
    picks: dict[str, str | None] = {}
    for key, names in (
        ("title", _TITLE),
        ("id", _ID),
        ("category", _CATEGORY),
        ("status", _STATUS),
        ("description", _DESCRIPTION),
    ):
        picks[key] = _pick(others, names)
        if picks[key]:
            others = [(n, t) for n, t in others if n != picks[key]]
    return GeoSuggestion(dataset_id=source.entry.id, lat=lat, lng=lng, **picks)


def _check_column(columns: dict[str, str], name: str | None, role: str, *, coord: bool) -> None:
    if name is None:
        return
    type_name = columns.get(name)
    if type_name is None:
        raise DatasetQueryError(f"La columna de {role} no existe en el dataset.")
    if coord and not _is_coord_type(type_name):
        raise DatasetQueryError(f"La columna «{name}» no es numérica: no puede ser una coordenada.")
    if not _is_scalar(type_name) or "BLOB" in type_name.upper():
        raise DatasetQueryError(f"La columna «{name}» no se puede usar como {role}.")


def _text(value: Any, limit: int) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text[:limit] if text else None


def _prop_select(i: int, name: str, type_name: str) -> str:
    ident = _ident(name)
    upper = type_name.upper()
    if "TIME ZONE" in upper or upper == "DATE":
        return f"CAST({ident} AS VARCHAR) AS p{i}"
    return f"{ident} AS p{i}"


def geo_nodes(
    root: Path,
    ds_id: str,
    *,
    lat: str,
    lng: str,
    title: str | None = None,
    id_column: str | None = None,
    category: str | None = None,
    status: str | None = None,
    description: str | None = None,
    properties: list[str] | None = None,
    search: str | None = None,
    filters: list[RowFilter] | None = None,
    limit: int = DEFAULT_NODES,
    encoding: str | None = None,
) -> GeoNodes:
    if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= MAX_NODES:
        raise DatasetQueryError(f"El número de nodos debe estar entre 1 y {MAX_NODES}.")
    properties = list(dict.fromkeys(properties or []))
    if len(properties) > MAX_PROPERTIES:
        raise DatasetQueryError(f"Como máximo {MAX_PROPERTIES} atributos adicionales.")
    if lat == lng:
        raise DatasetQueryError("Latitud y longitud deben ser columnas distintas.")
    search = (search or "").strip() or None
    filters = list(filters or [])

    source = _open(root, ds_id, encoding)
    columns = dict(source.columns)
    _check_column(columns, lat, "latitud", coord=True)
    _check_column(columns, lng, "longitud", coord=True)
    for value, role in (
        (title, "título"),
        (id_column, "identificador"),
        (category, "categoría"),
        (status, "estado"),
        (description, "descripción"),
    ):
        _check_column(columns, value, role, coord=False)
    for name in properties:
        _check_column(columns, name, "atributo", coord=False)
    where, params, _ = _where(columns, search, filters)

    rn = "__hc_gn"
    while rn in columns:
        rn += "_"
    la, ln = "la", "ln"
    inner = (
        f"SELECT TRY_CAST({_ident(lat)} AS DOUBLE) AS {la}, "
        f"TRY_CAST({_ident(lng)} AS DOUBLE) AS {ln} FROM {source.expr} {where}"
    )
    finite = f"isfinite({la}) AND isfinite({ln})"
    in_range = f"{la} BETWEEN -90 AND 90 AND {ln} BETWEEN -180 AND 180"
    valid = f"({finite} AND {in_range})"
    stats_sql = (
        f"SELECT count(*), "
        f"count(*) FILTER (WHERE {la} IS NULL OR {ln} IS NULL), "
        f"count(*) FILTER (WHERE {la} IS NOT NULL AND {ln} IS NOT NULL AND NOT ({finite})), "
        f"count(*) FILTER (WHERE {finite} AND NOT ({in_range})), "
        f"count(*) FILTER (WHERE {valid}), "
        f"count(*) FILTER (WHERE {valid} AND {la} = 0 AND {ln} = 0), "
        f"count(*) FILTER (WHERE {finite} AND NOT ({in_range}) "
        f"AND {la} BETWEEN -180 AND 180 AND {ln} BETWEEN -90 AND 90), "
        f"min({ln}) FILTER (WHERE {valid}), min({la}) FILTER (WHERE {valid}), "
        f"max({ln}) FILTER (WHERE {valid}), max({la}) FILTER (WHERE {valid}), "
        f"max(abs({la})) FILTER (WHERE {finite}), max(abs({ln})) FILTER (WHERE {finite}), "
        f"count(DISTINCT CASE WHEN {valid} THEN {la}::VARCHAR || ',' || {ln}::VARCHAR END) "
        f"FROM ({inner}) t"
    )
    con = _connect()
    try:
        s = _execute(con, stats_sql, params)[0]
        total, missing, non_finite, out_of_range, n_valid, zero_zero, swapped = (
            int(v) for v in s[:7]
        )
        bbox = [float(v) for v in s[7:11]] if n_valid else None
        max_lat, max_lng = s[11], s[12]
        duplicates = n_valid - int(s[13])

        nodes: list[GeoNode] = []
        truncated_props = False
        step = max(1, math.ceil(n_valid / limit))
        if n_valid:
            extras = [
                ("c0", title),
                ("c1", id_column),
                ("c2", category),
                ("c3", status),
                ("c4", description),
            ]
            select = [
                rn,
                f"TRY_CAST({_ident(lat)} AS DOUBLE) AS {la}",
                f"TRY_CAST({_ident(lng)} AS DOUBLE) AS {ln}",
            ]
            select += [
                f"CAST({_ident(col)} AS VARCHAR) AS {alias}" if col else f"NULL AS {alias}"
                for alias, col in extras
            ]
            select += [_prop_select(i, n, columns[n]) for i, n in enumerate(properties)]
            # El muestreo cuenta solo filas VÁLIDAS (`vr`): contar la posición en el fichero daría
            # menos nodos de los pedidos, o ninguno, si las válidas no coinciden con el paso.
            sql = (
                f"SELECT * EXCLUDE (vr) FROM (SELECT *, row_number() OVER () AS vr FROM "
                f"(SELECT * FROM (SELECT {', '.join(select)} "
                f"FROM (SELECT row_number() OVER () AS {rn}, * FROM {source.expr}) {where}) t "
                f"WHERE {valid})) v WHERE (vr - 1) % {step} = 0 ORDER BY {rn} LIMIT {limit}"
            )
            stats = {"truncated": 0}
            seen: set[str] = set()
            for row in _execute(con, sql, params):
                position, y, x, c_title, c_id, c_cat, c_status, c_desc, *props = row
                node_id = _text(c_id, MAX_TEXT) if id_column else None
                if node_id is None:
                    node_id = f"row-{position}"
                elif node_id in seen:
                    node_id = f"{node_id}#{position}"
                seen.add(node_id)
                shown_title = _text(c_title, MAX_TEXT) or (
                    node_id if id_column else f"Punto {position}"
                )
                nodes.append(
                    GeoNode(
                        id=node_id,
                        row=int(position),
                        title=shown_title,
                        lat=float(y),
                        lng=float(x),
                        category=_text(c_cat, MAX_TEXT),
                        status=_text(c_status, MAX_TEXT),
                        description=_text(c_desc, MAX_DESCRIPTION),
                        properties={
                            n: _cell(v, stats) for n, v in zip(properties, props, strict=True)
                        },
                    )
                )
            truncated_props = stats["truncated"] > 0
    finally:
        con.close()

    warnings: list[str] = []
    if total == 0:
        warnings.append("Ninguna fila cumple la búsqueda o los filtros.")
    elif n_valid == 0:
        warnings.append("Ninguna fila tiene coordenadas WGS84 válidas con las columnas elegidas.")
    if out_of_range > 0 and max(float(max_lat or 0), float(max_lng or 0)) > 1000:
        warnings.append(
            "Los valores parecen coordenadas proyectadas (metros, p. ej. UTM/EPSG:25831), no "
            "grados "
            "WGS84. No se convierten: reproyecta el dato antes de usarlo."
        )
    if swapped:
        warnings.append(
            f"{swapped} filas serían válidas con latitud y longitud intercambiadas: "
            "revisa las columnas elegidas."
        )
    if zero_zero:
        warnings.append(
            f"{zero_zero} nodos están en (0, 0): válidos, pero suelen ser coordenadas vacías."
        )
    if duplicates:
        warnings.append(
            f"{duplicates} nodos repiten las coordenadas de otro (se dibujan superpuestos)."
        )
    if n_valid > limit:
        warnings.append(
            f"Hay {n_valid} nodos válidos: se muestra una muestra de {len(nodes)} repartida "
            "por el fichero."
        )

    return GeoNodes(
        dataset_id=source.entry.id,
        total_rows=total,
        valid=n_valid,
        shown=len(nodes),
        sampled=n_valid > limit,
        skipped=GeoSkipped(missing=missing, non_finite=non_finite, out_of_range=out_of_range),
        zero_zero=zero_zero,
        duplicate_coordinates=duplicates,
        suspected_swapped=swapped,
        bbox=bbox,
        warnings=warnings,
        properties_truncated=truncated_props,
        nodes=nodes,
    )


__all__ = ["geo_nodes", "suggest_geo_columns"]
