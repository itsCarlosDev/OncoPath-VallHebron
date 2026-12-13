"""Explorador de pacientes y recorrido asistencial reconstruido desde las prestaciones.

Fuente: un CSV con el esquema de `repte1_prestacions_cancer_colon.csv` (separador `;`, una fila
por prestación). Reglas de reconstrucción, sin inventar eventos:

- Se agrupa por paciente (`NHC`); el episodio (`EPISODI`) se conserva como atributo.
- El orden cronológico es `DATA_HORA_PRESTACIO`; los empates se resuelven por la fecha de la
  orden clínica y, después, por el orden de la fila en el fichero (estable y reproducible).
- Las filas cuyo `NHC` no es un código hexadecimal (p. ej. el trozo de un registro partido) no son
  de ningún paciente: se excluyen y se cuentan en `quality.rows_invalid_patient`.
- Las prestaciones sin fecha de realización no se colocan en la línea temporal: se cuentan y se
  devuelven aparte.
- El intervalo de cada actividad es el tiempo desde la actividad fechada anterior del paciente.
- Tipo, código y descripción se devuelven tal cual vienen del fichero: no se reinterpretan.

Origen del fichero (por orden): `mode="sample"` explícito → fixture sintético;
importación confirmada → vista procesada; `HACK_PATIENTS_SOURCE` → ese fichero;
`HACK_MODE=full` → depurado.csv o el CSV original dentro de `HACK_DATA_ROOT`.

La tabla se carga una vez en DuckDB en memoria y se recarga si cambia el fichero. Las consultas
usan parámetros; ningún texto del navegador se interpola en SQL.
"""

from __future__ import annotations

import csv
import os
import re
import threading
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

import duckdb
import pyarrow as pa

from hackcore import config
from hackcore.config import ConfigError, Settings
from hackcore.data.sources import connect
from hackcore.patient_journeys.adapters import CLINICAL_FIELDS
from hackcore.patient_journeys.csv_reader import ReadReport, read_delimited

DEFAULT_FILE = "repte1_prestacions_cancer_colon.csv"
SAMPLE_FILE = (
    config.REPO_ROOT / "demo_data" / "prestacions_sintetiques.csv"
    if os.environ.get("ONCOPATH_DEMO_COHORT") == "1"
    else config.SAMPLE_DIR / "patients" / "prestacions_sintetic.csv"
)
SOURCE_ENV = "HACK_PATIENTS_SOURCE"

MAX_LIMIT = 200
MAX_ACTIVITIES = 5_000
MAX_FACET_VALUES = 300

# Columna lógica -> columna del CSV. Las opcionales que falten se leen como NULL.
COLUMNS = {
    "nhc": "NHC",
    "episode": "EPISODI",
    "activity_id": "NUM_PRESTACIO",
    "ordered_at": "DATA_HORA_ORDRE_CLINICA",
    "performed_at": "DATA_HORA_PRESTACIO",
    "type": "TIPUS_PRESTACIO",
    "code": "CODI_PRESTACIO",
    "description": "DESCR_PRESTACIO",
    "status": "ESTAT_PRESTACIO",
    "unit_manager_code": "CODI_UT_GESTORA",
    "unit_manager": "DESCR_UT_GESTORA",
    "unit_requester_code": "CODI_UT_SOLICITANT",
    "unit_requester": "DESCR_UT_SOLICITANT",
    "service_code": "CODI_SERVEI_SOLICITANT",
    "service": "DESCR_SERVEI_SOLICITANT",
    "plan": "TIPUS_PLAN_MONOGRAFIC",
    "diagnosis_episode": "DIAG_ONCOLOGIC_EPISODI",
    "diagnosis_order": "DIAG_ONCOLOGIC_ORDRE_CLINICA",
    "performer": "REALITZADOR_PRESTACIO",
    "agenda": "AGENDA",
    **CLINICAL_FIELDS,
}
REQUIRED = ("nhc", "performed_at", "type", "description")
TIMESTAMPS = ("ordered_at", "performed_at")
TEXT_FIELDS = [k for k in COLUMNS if k not in TIMESTAMPS]

# Ordenaciones permitidas del listado (clave pública -> expresión SQL fija).
SORT_KEYS = {
    "nhc": "nhc",
    "n_activities": "n_activities",
    "n_episodes": "n_episodes",
    "n_types": "n_types",
    "first_at": "first_at",
    "last_at": "last_at",
    "duration_days": "duration_days",
    "main_diagnosis": "main_diagnosis",
}

NHC_SEARCH_RE = re.compile(r"^[0-9A-F]{0,128}$")
NHC_RE = re.compile(r"^[0-9A-F]{1,128}$")
DIAG_CODE_RE = re.compile(r"^[A-Z]\d{1,3}(\.\d{1,3})?$")
# «C18.7: Neoplasia maligna, colon sigmoide || C18.9: …»
DIAG_PART_RE = re.compile(r"^\s*([A-Z]\d{1,3}(?:\.\d{1,3})?)\s*:\s*(.+?)\s*$")


class PatientsError(Exception):
    """Error con estado HTTP y mensaje apto para el usuario (sin rutas locales)."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


# --------------------------------------------------------------------------- origen y carga


def _active_processed_view() -> Path | None:
    """Última importación confirmada de la administración de datos (fuente procesada común)."""
    from hackcore.data.ingestion.service import active_view

    return active_view()


@dataclass(frozen=True)
class Source:
    path: Path
    synthetic: bool
    label: str


def resolve_source(mode: str | None = None) -> Source:
    if mode is not None and mode.lower() == "sample":
        return Source(SAMPLE_FILE, True, "sample")
    config.load_dotenv()
    processed = _active_processed_view()
    if processed is not None:
        return Source(processed, False, "processed")
    raw = (os.environ.get(SOURCE_ENV) or "").strip()
    if raw:
        path = Path(raw).expanduser()
        if not path.is_absolute():
            path = config.REPO_ROOT / path
        return Source(path, False, "custom")
    try:
        settings = Settings.from_env(mode)
    except ConfigError as exc:
        raise PatientsError(400, str(exc).split(":")[0] + ".") from exc
    if settings.mode == "full":
        curated = settings.data_dir / "depurado.csv"
        if curated.is_file():
            return Source(curated, False, "full")
        return Source(settings.data_dir / DEFAULT_FILE, False, "full")
    return Source(SAMPLE_FILE, True, "sample")


@dataclass
class Store:
    key: tuple[str, int, int]
    con: duckdb.DuckDBPyConnection
    synthetic: bool
    label: str
    diagnosis_labels: dict[str, str] = field(default_factory=dict)
    quality: dict[str, int] = field(default_factory=dict)
    cache: dict[Any, Any] = field(default_factory=dict)  # resultados derivados (cohortes)

    def cursor(self) -> duckdb.DuckDBPyConnection:
        return self.con.cursor()  # cada consulta en su propio cursor: seguro entre hilos


_LOCK = threading.Lock()
_STORES: dict[str, Store] = {}


def _file_key(path: Path) -> tuple[str, int, int]:
    try:
        st = path.stat()
    except OSError as exc:
        raise PatientsError(
            404,
            "No se encuentra el fichero de prestaciones. Define HACK_PATIENTS_SOURCE o "
            f"HACK_MODE=full con HACK_DATA_ROOT que contenga {DEFAULT_FILE}.",
        ) from exc
    if not path.is_file():
        raise PatientsError(404, "La fuente de prestaciones no es un fichero.")
    return (str(path.resolve()), st.st_mtime_ns, st.st_size)


def _sql_text(column: str | None) -> str:
    if column is None:
        return "CAST(NULL AS VARCHAR)"
    return f"NULLIF(trim(\"{column}\"), '')"


def _read_csv(path: Path) -> tuple[pa.Table, dict[str, int]]:
    """Lee el CSV con el lector único de ``patient_journeys`` (``csv_reader``).

    Repara registros partidos por un salto de línea sin comillas, rechaza (con motivo y fila)
    los que tienen campos de más y nunca absorbe una fila válida. Ver ``csv_reader``.
    """
    report = ReadReport()
    try:
        rows = [
            row for _, row in read_delimited(path, encoding="utf-8-sig", required=(), report=report)
        ]
        with path.open(encoding="utf-8-sig", newline="") as fh:
            header = [h.strip() for h in next(csv.reader(fh, delimiter=";"), [])]
    except (OSError, UnicodeDecodeError, csv.Error) as exc:
        raise PatientsError(
            422, "No se pudo leer el fichero de prestaciones (CSV UTF-8 con ';')."
        ) from exc
    if not header:
        raise PatientsError(422, "El fichero de prestaciones está vacío.")
    table = pa.table({name: pa.array([r[name] for r in rows], pa.string()) for name in header})
    return table, {
        "rows_read": len(rows),
        "rows_repaired": len(report.repaired),
        "rows_dropped": len(report.rejected),
    }


def _load(source: Source) -> Store:
    key = _file_key(source.path)
    table, quality = _read_csv(source.path)
    present = set(table.column_names)
    missing = [COLUMNS[k] for k in REQUIRED if COLUMNS[k] not in present]
    if missing:
        raise PatientsError(422, "Faltan columnas obligatorias: " + ", ".join(missing))
    con = connect()
    con.register("raw_arrow", table)
    con.execute("CREATE TABLE raw AS SELECT * FROM raw_arrow")
    con.unregister("raw_arrow")
    del table
    if "QC_DECISION" in present:
        # Vista analítica: las filas que la revisión médica excluye no entran (el original sigue).
        quality["rows_excluded_by_decision"] = con.execute(
            "SELECT count(*) FROM raw WHERE lower(trim(\"QC_DECISION\")) = 'exclude'"
        ).fetchone()[0]
        con.execute("DELETE FROM raw WHERE lower(trim(\"QC_DECISION\")) = 'exclude'")
        quality["rows_read"] -= quality["rows_excluded_by_decision"]

    def col(k: str) -> str | None:
        return COLUMNS[k] if COLUMNS[k] in present else None

    select = [
        "row_number() OVER () AS seq",
        f"upper({_sql_text(col('nhc'))}) AS nhc",
        *(f"{_sql_text(col(k))} AS {k}" for k in TEXT_FIELDS if k != "nhc"),
        *(f"TRY_CAST({_sql_text(col(k))} AS TIMESTAMP) AS {k}" for k in TIMESTAMPS),
        # La hora solo consta si el texto original la trae: solo fecha no inventa 00:00.
        f"regexp_matches(coalesce({_sql_text(col('performed_at'))}, ''), "
        "'[0-9]{1,2}:[0-9]{2}') AS performed_has_time",
    ]
    con.execute(f"CREATE TABLE act0 AS SELECT {', '.join(select)} FROM raw")
    con.execute(
        "CREATE TABLE act AS SELECT *, list_distinct(regexp_extract_all("
        r"coalesce(diagnosis_episode, ''), '([A-Z]\d{1,3}(?:\.\d{1,3})?)\s*:', 1)) AS diag_codes "
        "FROM act0 WHERE regexp_full_match(coalesce(nhc, ''), '[0-9A-F]{1,128}')"
    )
    con.execute("DROP TABLE act0")
    con.execute("DROP TABLE raw")
    con.execute(
        """
        CREATE TABLE pat AS
        SELECT nhc,
               count(*) AS n_activities,
               count(performed_at) AS n_dated,
               count(DISTINCT episode) AS n_episodes,
               count(DISTINCT type) AS n_types,
               min(performed_at) AS first_at,
               max(performed_at) AS last_at,
               (epoch(max(performed_at)) - epoch(min(performed_at))) / 86400.0 AS duration_days,
               mode(diagnosis_episode) AS main_diagnosis,
               mode(type) AS main_type,
               list_distinct(list(type) FILTER (WHERE type IS NOT NULL)) AS types,
               list_distinct(list(service) FILTER (WHERE service IS NOT NULL)) AS services,
               list_distinct(flatten(list(diag_codes))) AS diag_codes
        FROM act GROUP BY nhc
        """
    )
    con.execute("CREATE INDEX act_nhc ON act (nhc)")
    quality["rows_invalid_patient"] = con.execute(
        "SELECT ? - count(*) FROM act", [quality["rows_read"]]
    ).fetchone()[0]
    quality["unparsed_performed_at"] = con.execute(
        "SELECT count(*) FROM act WHERE performed_at IS NULL"
    ).fetchone()[0]
    labels: Counter[tuple[str, str]] = Counter()
    for value, n in con.execute(
        "SELECT diagnosis_episode, count(*) FROM act WHERE diagnosis_episode IS NOT NULL GROUP BY 1"
    ).fetchall():
        for part in str(value).split("||"):
            m = DIAG_PART_RE.match(part)
            if m:
                labels[(m.group(1), m.group(2))] += n
    best: dict[str, tuple[int, str]] = {}
    for (code, text), n in labels.items():
        if code not in best or n > best[code][0]:
            best[code] = (n, text)
    return Store(
        key, con, source.synthetic, source.label, {c: t for c, (_, t) in best.items()}, quality
    )


def _store(mode: str | None) -> Store:
    source = resolve_source(mode)
    key = _file_key(source.path)
    with _LOCK:
        current = _STORES.get(source.label)
        if current is not None and current.key == key:
            return current
        store = _load(source)
        _STORES[source.label] = store
        if current is not None:
            current.con.close()
        return store


def clear_cache() -> None:
    with _LOCK:
        for store in _STORES.values():
            store.con.close()
        _STORES.clear()


# --------------------------------------------------------------------------- utilidades


def _iso(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat(timespec="seconds")
    if isinstance(value, date):
        return value.isoformat()
    return str(value)


def _round(value: Any, digits: int = 2) -> float | None:
    return None if value is None else round(float(value), digits)


def _codes_for(store: Store, value: str) -> list[str]:
    """`C18` abarca C18 y todas sus subcategorías presentes; `C18.7`, solo esa."""
    value = value.strip().upper()
    if not DIAG_CODE_RE.match(value):
        raise PatientsError(422, "Código de diagnóstico no válido (ej.: C18 o C18.7).")
    known = store.diagnosis_labels
    if "." in value:
        return [value]
    return [value, *(c for c in known if c.startswith(value + "."))]


# --------------------------------------------------------------------------- facetas


def cohort_facets(mode: str | None = None) -> dict[str, Any]:
    store = _store(mode)
    cur = store.cursor()
    totals = cur.execute(
        "SELECT count(*), count(DISTINCT nhc), count(DISTINCT episode), "
        "count(*) - count(performed_at), min(performed_at), max(performed_at) FROM act"
    ).fetchone()
    types = cur.execute(
        "SELECT type, count(*), count(DISTINCT nhc) FROM act WHERE type IS NOT NULL "
        "GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ?",
        [MAX_FACET_VALUES],
    ).fetchall()
    services = cur.execute(
        "SELECT service, count(*), count(DISTINCT nhc) FROM act WHERE service IS NOT NULL "
        "GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ?",
        [MAX_FACET_VALUES],
    ).fetchall()
    statuses = cur.execute(
        "SELECT status, count(*) FROM act WHERE status IS NOT NULL GROUP BY 1 ORDER BY 2 DESC"
    ).fetchall()
    diag_rows = cur.execute(
        "SELECT code, count(*) FROM (SELECT unnest(diag_codes) AS code FROM pat) "
        "GROUP BY 1 ORDER BY 1"
    ).fetchall()
    by_code = dict(diag_rows)
    groups: Counter[str] = Counter()
    for (nhc_codes,) in cur.execute("SELECT diag_codes FROM pat").fetchall():
        for g in {c.split(".")[0] for c in nhc_codes or []}:
            groups[g] += 1
    diagnoses = []
    for g in sorted(groups):
        diagnoses.append({"code": g, "label": None, "patients": groups[g], "group": True})
        for code in sorted(c for c in by_code if c.split(".")[0] == g and c != g):
            diagnoses.append(
                {
                    "code": code,
                    "label": store.diagnosis_labels.get(code),
                    "patients": int(by_code[code]),
                    "group": False,
                }
            )
    return {
        "synthetic": store.synthetic,
        "source": store.label,
        "totals": {
            "activities": int(totals[0]),
            "patients": int(totals[1]),
            "episodes": int(totals[2]),
            "undated_activities": int(totals[3]),
            "first_at": _iso(totals[4]),
            "last_at": _iso(totals[5]),
        },
        "types": [{"value": v, "activities": int(n), "patients": int(p)} for v, n, p in types],
        "services": [
            {"value": v, "activities": int(n), "patients": int(p)} for v, n, p in services
        ],
        "statuses": [{"value": v, "activities": int(n)} for v, n in statuses],
        "diagnoses": diagnoses,
        "quality": {k: int(v) for k, v in store.quality.items()},
    }


# --------------------------------------------------------------------------- listado


@dataclass(frozen=True)
class PatientFilters:
    search: str | None = None
    activity_type: str | None = None
    service: str | None = None
    diagnosis: str | None = None
    date_from: date | None = None
    date_to: date | None = None
    min_activities: int | None = None


def list_patients(
    filters: PatientFilters,
    *,
    offset: int = 0,
    limit: int = 50,
    sort: str | None = None,
    sort_dir: str = "asc",
    mode: str | None = None,
) -> dict[str, Any]:
    store = _store(mode)
    limit = max(1, min(int(limit), MAX_LIMIT))
    offset = max(0, int(offset))
    where: list[str] = []
    params: list[Any] = []
    if filters.search:
        needle = re.sub(r"\s+", "", filters.search).upper()
        if not NHC_SEARCH_RE.match(needle):
            raise PatientsError(422, "El código de paciente solo contiene dígitos y letras A-F.")
        if needle:
            where.append("contains(nhc, ?)")
            params.append(needle)
    if filters.activity_type:
        where.append("list_contains(types, ?)")
        params.append(filters.activity_type)
    if filters.service:
        where.append("list_contains(services, ?)")
        params.append(filters.service)
    if filters.diagnosis:
        where.append("list_has_any(diag_codes, ?::VARCHAR[])")
        params.append(_codes_for(store, filters.diagnosis))
    if filters.date_from or filters.date_to:
        if filters.date_from and filters.date_to and filters.date_from > filters.date_to:
            raise PatientsError(422, "La fecha inicial es posterior a la final.")
        cond = ["a.nhc = pat.nhc"]
        if filters.date_from:
            cond.append("a.performed_at >= ?")
            params.append(datetime.combine(filters.date_from, datetime.min.time()))
        if filters.date_to:
            cond.append("a.performed_at < ?")
            params.append(
                datetime.combine(filters.date_to + timedelta(days=1), datetime.min.time())
            )
        where.append(f"EXISTS (SELECT 1 FROM act a WHERE {' AND '.join(cond)})")
    if filters.min_activities:
        where.append("n_activities >= ?")
        params.append(int(filters.min_activities))
    clause = f"WHERE {' AND '.join(where)}" if where else ""
    sort_key = sort if sort in SORT_KEYS else "nhc"
    direction = "DESC" if sort_dir == "desc" else "ASC"
    order = f"{SORT_KEYS[sort_key]} {direction} NULLS LAST, nhc ASC"
    cur = store.cursor()
    total = cur.execute(f"SELECT count(*) FROM pat {clause}", params).fetchone()[0]
    rows = cur.execute(
        "SELECT nhc, n_activities, n_dated, n_episodes, n_types, first_at, last_at, "
        f"duration_days, main_diagnosis, main_type FROM pat {clause} ORDER BY {order} "
        "LIMIT ? OFFSET ?",
        [*params, limit, offset],
    ).fetchall()
    return {
        "synthetic": store.synthetic,
        "source": store.label,
        "offset": offset,
        "limit": limit,
        "total": int(total),
        "sort": sort_key,
        "sort_dir": direction.lower(),
        "patients": [
            {
                "nhc": r[0],
                "n_activities": int(r[1]),
                "n_dated": int(r[2]),
                "n_episodes": int(r[3]),
                "n_types": int(r[4]),
                "first_at": _iso(r[5]),
                "last_at": _iso(r[6]),
                "duration_days": _round(r[7], 1),
                "main_diagnosis": r[8],
                "main_type": r[9],
            }
            for r in rows
        ],
    }


# --------------------------------------------------------------------------- recorrido

_ACTIVITY_FIELDS = [
    "seq",
    "episode",
    "activity_id",
    "ordered_at",
    "performed_at",
    "type",
    "code",
    "description",
    "status",
    "service_code",
    "service",
    "unit_requester_code",
    "unit_requester",
    "unit_manager_code",
    "unit_manager",
    "plan",
    "diagnosis_episode",
    "diagnosis_order",
    "performer",
    "agenda",
    *CLINICAL_FIELDS,
    "performed_has_time",
]


def patient_journey(nhc: str, mode: str | None = None) -> dict[str, Any]:
    key = (nhc or "").strip().upper()
    if not NHC_RE.match(key):
        raise PatientsError(422, "Código de paciente no válido.")
    store = _store(mode)
    cur = store.cursor()
    head = cur.execute(
        "SELECT n_activities, n_dated, n_episodes, n_types, first_at, last_at, duration_days, "
        "main_diagnosis, main_type, diag_codes FROM pat WHERE nhc = ?",
        [key],
    ).fetchone()
    if head is None:
        raise PatientsError(404, "No hay ningún paciente con ese código.")
    rows = cur.execute(
        f"SELECT {', '.join(_ACTIVITY_FIELDS)} FROM act WHERE nhc = ? "
        "ORDER BY performed_at ASC NULLS LAST, ordered_at ASC NULLS LAST, seq ASC LIMIT ?",
        [key, MAX_ACTIVITIES + 1],
    ).fetchall()
    truncated = len(rows) > MAX_ACTIVITIES
    rows = rows[:MAX_ACTIVITIES]

    timeline: list[dict[str, Any]] = []
    undated: list[dict[str, Any]] = []
    previous: datetime | None = None
    previous_known = False
    start: datetime | None = None
    for r in rows:
        item = dict(zip(_ACTIVITY_FIELDS, r, strict=True))
        performed: datetime | None = item["performed_at"]
        ordered: datetime | None = item["ordered_at"]
        out = {k: v for k, v in item.items() if k not in TIMESTAMPS and k != "seq"}
        time_known = bool(out.pop("performed_has_time"))
        out["time_known"] = time_known and performed is not None
        out["row"] = int(item["seq"])
        out["performed_at"] = _iso(performed)
        out["ordered_at"] = _iso(ordered)
        out["wait_seconds"] = (
            (performed - ordered).total_seconds() if performed and ordered else None
        )
        if performed is None:
            out.update(gap_seconds=None, gap_exact=None, since_start_seconds=None, index=None)
            undated.append(out)
            continue
        start = start or performed
        out["index"] = len(timeline)
        out["gap_seconds"] = None if previous is None else (performed - previous).total_seconds()
        # Con alguna de las dos prestaciones sin hora, el intervalo solo es fiable a nivel de día.
        out["gap_exact"] = None if previous is None else (time_known and previous_known)
        out["since_start_seconds"] = (performed - start).total_seconds()
        previous = performed
        previous_known = time_known
        timeline.append(out)

    episodes = cur.execute(
        "SELECT episode, count(*), min(performed_at), max(performed_at), mode(diagnosis_episode) "
        "FROM act WHERE nhc = ? GROUP BY episode ORDER BY min(performed_at) NULLS LAST, episode",
        [key],
    ).fetchall()
    by_type = cur.execute(
        "SELECT type, count(*) FROM act WHERE nhc = ? GROUP BY 1 ORDER BY 2 DESC, 1", [key]
    ).fetchall()
    by_service = cur.execute(
        "SELECT service, count(*) FROM act WHERE nhc = ? AND service IS NOT NULL "
        "GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10",
        [key],
    ).fetchall()
    by_status = cur.execute(
        "SELECT status, count(*) FROM act WHERE nhc = ? AND status IS NOT NULL "
        "GROUP BY 1 ORDER BY 2 DESC",
        [key],
    ).fetchall()
    gaps = [a["gap_seconds"] for a in timeline if a["gap_seconds"] is not None]
    gaps_sorted = sorted(gaps)
    median_gap = None
    if gaps_sorted:
        mid = len(gaps_sorted) // 2
        median_gap = (
            gaps_sorted[mid]
            if len(gaps_sorted) % 2
            else (gaps_sorted[mid - 1] + gaps_sorted[mid]) / 2
        )
    return {
        "synthetic": store.synthetic,
        "source": store.label,
        "nhc": key,
        "summary": {
            "n_activities": int(head[0]),
            "n_dated": int(head[1]),
            "n_undated": int(head[0]) - int(head[1]),
            "n_episodes": int(head[2]),
            "n_types": int(head[3]),
            "first_at": _iso(head[4]),
            "last_at": _iso(head[5]),
            "duration_days": _round(head[6], 1),
            "main_diagnosis": head[7],
            "main_type": head[8],
            "diagnosis_codes": [
                {"code": c, "label": store.diagnosis_labels.get(c)} for c in sorted(head[9] or [])
            ],
            "median_gap_seconds": median_gap,
            "max_gap_seconds": max(gaps) if gaps else None,
            "by_type": [{"value": v, "count": int(n)} for v, n in by_type],
            "by_service": [{"value": v, "count": int(n)} for v, n in by_service],
            "by_status": [{"value": v, "count": int(n)} for v, n in by_status],
            "episodes": [
                {
                    "episode": e[0],
                    "activities": int(e[1]),
                    "first_at": _iso(e[2]),
                    "last_at": _iso(e[3]),
                    "diagnosis": e[4],
                }
                for e in episodes
            ],
        },
        "truncated": truncated,
        "activities": timeline,
        "undated": undated,
    }
