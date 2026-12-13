"""Adaptadores de entrada: filas de CSV -> eventos ``journey-event.v1``.

Esquemas verificados sobre los ficheros reales (solo cabeceras y agregados):

* Prestaciones: ``NHC;EPISODI;NUM_PRESTACIO;DATA_HORA_ORDRE_CLINICA;DATA_HORA_PRESTACIO;...``
  (UTF-8, separador ``;``). ``NUM_PRESTACIO`` es único por fila.
* CMBD: ``HISTORIA;EPISODI;SEXE;T_ACT;C_INGRES;SER_ALTA;D_INGRES;D_ALTA;UCI``
  (latin-1, separador ``;``). Sin identificador de fila; fechas a nivel de día.
* Salida del motor de limpieza (opcional): las mismas columnas de prestaciones más
  ``QC_*``. Se consume sin repetir su lógica: ver ``docs/PATIENT_JOURNEYS.md``.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any

from .csv_reader import ReadReport, SchemaError, read_delimited  # noqa: F401
from .model import make_event, parse_time

PRESTACIONS_ENCODING = "utf-8-sig"
CMBD_ENCODING = "latin-1"
PRESTACIONS_REQUIRED = ("NHC", "EPISODI", "NUM_PRESTACIO", "DATA_HORA_PRESTACIO")
CMBD_REQUIRED = ("HISTORIA", "EPISODI", "D_INGRES", "D_ALTA")
GROUPING_COLUMNS = {"N_REGISTROS", "DURACION_MIN"}
CLINICAL_FIELDS = {
    "ingressat": "INGRESSAT",
    "uci": "UCI",
    "relacion_ccr": "RELACION_CCR",
    "n_registros": "N_REGISTROS",
    "duracion_min": "DURACION_MIN",
}

# Tabla explícita y revisable: valor de TIPUS_PRESTACIO -> categoría. Lo desconocido es "other".
CATEGORY_BY_TIPUS = {
    "LABORATOR": "laboratory",
    "RADIOLOG.": "imaging",
    "MED. NUCL": "imaging",
    "INJECCIO": "imaging",
    "ANAT PATO": "pathology",
    "TAP": "pathology",
    "PATMOL": "pathology",
    "PROVES": "diagnostic_test",
    "PROCED IQ": "surgical_procedure",
    "INFERMERI": "nursing",
}
_VISIT = re.compile(r"^(visita|primera visita|consulta)\b", re.IGNORECASE)
_URGENCIES = re.compile(r"^atenci\S* a urg", re.IGNORECASE)

_ATTRIBUTE_FIELDS = {
    "tipus_prestacio": "TIPUS_PRESTACIO",
    "codi_prestacio": "CODI_PRESTACIO",
    "ut_gestora": "DESCR_UT_GESTORA",
    "servei_solicitant": "DESCR_SERVEI_SOLICITANT",
    "diag_oncologic_episodi": "DIAG_ONCOLOGIC_EPISODI",
    "diag_oncologic_ordre": "DIAG_ONCOLOGIC_ORDRE_CLINICA",
    "realitzador": "REALITZADOR_PRESTACIO",
    "agenda": "AGENDA",
    **CLINICAL_FIELDS,
}
_QC_FIELDS = {
    "source_record": "QC_SOURCE_RECORD",
    "source_sha256": "QC_SOURCE_SHA256",
    "decision": "QC_DECISION",
    "rule_id": "QC_RULE_ID",
    "reason": "QC_REASON",
    "service_usable": "QC_SERVICE_USABLE",
    "date_state": "QC_ESTADO_FECHA",
    "time_precision": "QC_PRECISION_HORA",
    "temporal_group": "QC_GRUPO_TEMPORAL_PACIENTE",
    "alert_id": "QC_ALERTA_ID",
}


def read_prestacions(
    path: str | Path, report: ReadReport | None = None
) -> Iterator[tuple[int, dict[str, str]]]:
    required = tuple(field for field in PRESTACIONS_REQUIRED if field != "NUM_PRESTACIO")
    for number, row in read_delimited(
        path, encoding=PRESTACIONS_ENCODING, required=required, report=report
    ):
        if "NUM_PRESTACIO" not in row and not GROUPING_COLUMNS <= row.keys():
            raise SchemaError("Falta NUM_PRESTACIO en la fuente de prestaciones crudas.")
        yield number, row


def read_cmbd(
    path: str | Path, report: ReadReport | None = None
) -> Iterator[tuple[int, dict[str, str]]]:
    return read_delimited(path, encoding=CMBD_ENCODING, required=CMBD_REQUIRED, report=report)


def _clean(value: str | None) -> str | None:
    value = (value or "").strip()
    return value or None


def categorize(tipus: str | None, label: str | None) -> str:
    if tipus == "TENOINV" and label and label.lower().startswith("quimioter"):
        return "chemotherapy"
    if tipus == "ADMINIST.":
        if label and _VISIT.match(label):
            return "visit"
        if label and re.match(r"^avaluaci\S* comit", label, re.IGNORECASE):
            return "committee"
        if label and _URGENCIES.match(label):
            return "emergency"
        return "administrative"
    return CATEGORY_BY_TIPUS.get(tipus or "", "other")


def signature(row: dict[str, str]) -> str:
    """Huella de todos los campos de origen salvo el identificador de fila y las columnas QC."""
    parts = [
        f"{k}={v}"
        for k, v in sorted((str(k), v) for k, v in row.items())
        if k != "NUM_PRESTACIO" and not k.startswith("QC_")
    ]
    return hashlib.sha256("\x1f".join(parts).encode()).hexdigest()[:16]


def prestacio_events(rows: Iterable[tuple[int, dict[str, str]]]) -> Iterator[dict[str, Any]]:
    """Una fila -> evento ``service`` (+ evento ``request`` si hay fecha de orden clínica)."""
    seen_records: set[str] = set()
    for number, row in rows:
        patient = _clean(row.get("NHC"))
        episode = _clean(row.get("EPISODI"))
        record = _clean(row.get("NUM_PRESTACIO")) or f"row{number}"
        duplicate_record = record in seen_records
        if duplicate_record:
            # Una prestación repetida es un evento legítimo: se conserva con id único.
            record = f"{record}#r{number}"
        seen_records.add(record)
        label = _clean(row.get("DESCR_PRESTACIO"))
        tipus = _clean(row.get("TIPUS_PRESTACIO"))
        category = categorize(tipus, label)
        attributes = {k: _clean(row.get(col)) for k, col in _ATTRIBUTE_FIELDS.items() if col in row}
        cleaning = {k: _clean(row.get(col)) for k, col in _QC_FIELDS.items() if col in row}
        normalized = _clean(row.get("QC_FECHA_HORA_NORMALIZADA"))
        service_raw = normalized or row.get("DATA_HORA_PRESTACIO")
        service_time = parse_time(service_raw)
        service = make_event(
            dataset="prestacions",
            record_key=record,
            row_number=number,
            field="DATA_HORA_PRESTACIO",
            kind="service",
            time=service_time,
            patient_key=patient,
            episode_key=episode,
            label=label,
            category=category,
            status=_clean(row.get("ESTAT_PRESTACIO")),
            attributes=attributes,
            cleaning=cleaning,
            flags=["duplicate_record_id"] if duplicate_record else None,
        )
        service["_sig"] = signature(row)
        yield service
        order_raw = _clean(row.get("DATA_HORA_ORDRE_CLINICA"))
        if order_raw is None:
            continue
        order_time = parse_time(order_raw)
        flags = []
        if (
            order_time["start"]
            and service_time["start"]
            and order_time["start"] > service_time["end"]
        ):
            flags.append("request_after_service")
        yield make_event(
            dataset="prestacions",
            record_key=record,
            row_number=number,
            field="DATA_HORA_ORDRE_CLINICA",
            kind="request",
            time=order_time,
            patient_key=patient,
            episode_key=episode,
            label=label,
            category=category,
            status=_clean(row.get("ESTAT_PRESTACIO")),
            attributes=attributes,
            cleaning=cleaning,
            related=service["event_id"],
            flags=flags,
        )


def cmbd_events(
    rows: Iterable[tuple[int, dict[str, str]]], link: dict[str, Any] | None = None
) -> Iterator[dict[str, Any]]:
    """Una fila CMBD -> ``admission`` y ``discharge`` a nivel de día.

    ``link`` (producido por el motor) indica ``patient_key`` y ``basis`` por número de fila;
    una fila sin vínculo seguro produce eventos con ``patient_key=None``.
    """
    for number, row in rows:
        decision = (link or {}).get(number, {})
        patient = decision.get("patient_key")
        basis = decision.get("basis", "unlinked")
        episode = _clean(row.get("EPISODI"))
        attributes = {
            "historia_cmbd": _clean(row.get("HISTORIA")),
            "t_act": _clean(row.get("T_ACT")),
            "c_ingres": _clean(row.get("C_INGRES")),
            "ser_alta": _clean(row.get("SER_ALTA")),
            "uci": _clean(row.get("UCI")),
            "sexe": _clean(row.get("SEXE")),
        }
        key = f"r{number}"
        admission = make_event(
            dataset="cmbd",
            record_key=key,
            row_number=number,
            field="D_INGRES",
            kind="admission",
            time=parse_time(row.get("D_INGRES"), day_level=True),
            patient_key=patient,
            episode_key=episode,
            label="Ingreso hospitalario",
            category="hospitalization",
            link_basis=basis,
            attributes=attributes,
        )
        yield admission
        yield make_event(
            dataset="cmbd",
            record_key=key,
            row_number=number,
            field="D_ALTA",
            kind="discharge",
            time=parse_time(row.get("D_ALTA"), day_level=True),
            patient_key=patient,
            episode_key=episode,
            label="Alta hospitalaria",
            category="hospitalization",
            link_basis=basis,
            attributes=attributes,
            related=admission["event_id"],
        )
