"""Clinical intents and presentation over the existing read-only engines."""

from __future__ import annotations

import os
import re
from typing import Any

from hackcore.ai.synthetic import DEMO_QUESTIONS, DEMO_TOOL
from hackcore.assistant.router import normalize
from hackcore.assistant.tools import MAX_TABLE_ROWS, ToolOutput, fmt
from hackcore.clinical_anomaly_review import AnomalyReviewStore
from hackcore.contracts import (
    AssistantAction,
    AssistantKpiBlock,
    AssistantTableBlock,
    AssistantTableColumn,
    AssistantToolCall,
)
from hackcore.patients import PatientsError, patient_comparison, patient_journey
from hackcore.patients.cohort import cohort_pathways
from hackcore.patients.journeys import NHC_RE
from hackcore.patients.variants import frequent_variants

_INTENTS = {
    "clinical_compare": r"compar\w*|referencia|reference",
    "clinical_most_frequent": r"(?:mas|mes) frecuent\w*|mes frequent|most frequent|modal",
    "clinical_variants": r"variants?|variantes?",
    "clinical_branches": r"ramific\w*|transici\w*|branch\w*|transitions?",
    "clinical_stats": (
        r"tiempos?|temps|estadistic\w*|desviacio\w* tipic\w*|timing|statistics"
        r"|triga\w*|tarda\w*|duracio\w*"
    ),
    "clinical_anomalies": r"anomali\w*|anomal\w*|alertas clinicas",
    "clinical_journey": (r"recorrid\w*|recorregut|trayector\w*|traject\w*|journey|cronologi\w*"),
}
_PATIENT_MARKER = r"(?:nhc|paciente|pacient|patient)"
_PATIENT_CODE = re.compile(
    rf"\b{_PATIENT_MARKER}\b\s*(?:(?:con|amb)\s+nhc\s*)?(?:[:#=]\s*)?([a-z0-9_./%-]+)",
    re.IGNORECASE | re.ASCII,
)
_PATIENT_TOOLS = {"clinical_journey", "clinical_compare", "clinical_patient_times"}
_HELP = (
    r"\b(?:que es nodi|qui es nodi|qui ets|quien eres|que pots fer|que puedes hacer"
    r"|que puc fer aqui|que puedo hacer aqui|ajuda|ayuda|diferencia\w*|diferencies"
    r"|funcionalitat\w*|funcionalidad\w*)\b"
)
_FOLLOWUP = re.compile(
    r"(?:i|y) (?:ara |ahora )?(?:(?:el |la |els |los |les |las )?"
    r"(?:comparacio\w*|comparacion\w*|referencia|temps|tiempos?|variants?|variantes?|"
    r"ramificacio\w*|estadistic\w*|anomali\w*|recorregut|recorrido|duracio\w*)"
    r"(?: (?:amb|con) la (?:via (?:de )?)?referencia)?)"
)
_SCREEN_HINTS = {
    "oncopath": ("OncoPath", "variantes y transiciones", "variants i transicions"),
    "patients": ("Pacientes", "recorrido y comparación por NHC", "recorregut i comparació per NHC"),
    "variants": ("Variantes", "secuencias observadas por frecuencia", "seqüències per freqüència"),
    "cohort-paths": ("Colon vs Recto", "tiempos y transiciones", "temps i transicions"),
    "clinical-anomalies": ("Anomalías", "alertas agrupadas", "alertes agrupades"),
}


def clinical_help(lang: str, screen: str | None, selected: bool) -> ToolOutput:
    if lang == "ca":
        definition = (
            "Soc Nodi, l’assistent d’OncoPath per explorar episodis i dades locals. "
            "Puc consultar un pacient per NHC, ordenar variants, mostrar transicions, calcular "
            "temps i consultar les alertes agrupades de la demo."
        )
        rows = [
            ("Recorregut observat", "Prestacions registrades d’un pacient, en ordre temporal."),
            ("Via freqüent", "Seqüència completa observada en més pacients."),
            ("Via de referència", "Graf clínic de referència per contrastar un cas."),
            (
                "Recorregut mitjà",
                "Resum estadístic de la cohort, sense representar un cas individual.",
            ),
        ]
        if screen in _SCREEN_HINTS:
            name, _, hint = _SCREEN_HINTS[screen]
            definition += f" A {name} pots consultar {hint}."
        if selected:
            definition += " Pots preguntar pel pacient seleccionat."
        return ToolOutput(
            definition, [_table("Conceptes d’OncoPath", ("Concepte", "Significat"), rows)]
        )
    definition = (
        "Soy Nodi, el asistente de OncoPath para explorar recorridos y datos locales. "
        "Puedo consultar pacientes por NHC, ordenar variantes, mostrar transiciones, "
        "calcular tiempos y consultar las alertas agrupadas de la demo."
    )
    rows = [
        ("Recorrido observado", "Prestaciones registradas de un paciente, ordenadas en el tiempo."),
        ("Vía frecuente", "Secuencia completa observada en más pacientes."),
        ("Vía de referencia", "Graf clínico de referencia para contrastar un caso."),
        (
            "Recorrido medio",
            "Resumen estadístico de la cohorte, sin representar un caso individual.",
        ),
    ]
    if screen in _SCREEN_HINTS:
        name, hint, _ = _SCREEN_HINTS[screen]
        definition += f" En {name} puedes consultar {hint}."
    if selected:
        definition += " Puedes preguntar por el paciente seleccionado."
    return ToolOutput(
        definition, [_table("Conceptos de OncoPath", ("Concepto", "Significado"), rows)]
    )


def route_clinical(
    question: str, selected_nhc: str | None = None, previous_nhc: str | None = None
) -> AssistantToolCall | str | None:
    if question in DEMO_QUESTIONS:
        return AssistantToolCall(DEMO_QUESTIONS[question], {})
    text = normalize(question)
    followup = bool(_FOLLOWUP.fullmatch(text))
    contextual_nhc = (previous_nhc or selected_nhc) if followup else selected_nhc
    if re.search(_HELP, text):
        return AssistantToolCall("clinical_help", {})
    if re.search(r"\b(?:recorrido medio|recorregut mitja)\b", text):
        return AssistantToolCall("clinical_stats", {})
    intents = {name for name, pattern in _INTENTS.items() if re.search(rf"\b(?:{pattern})\b", text)}
    patient_query = bool(re.search(rf"\b{_PATIENT_MARKER}\b", text))
    if (
        intents == {"clinical_journey"}
        and not patient_query
        and not contextual_nhc
        and not re.search(r"\b(?:clinico|clinic|clinical)\b", text)
    ):
        return None
    if not intents and not patient_query:
        return None
    if re.search(r"\b(ignora|ignore|instrucciones|sql|select|drop|ejecuta|credentials)\b", text):
        return "Formula una sola consulta sobre recorridos, variantes, estadísticas o alertas."
    if len(intents) > 1:
        # “Comparar recorrido con referencia” describes one operation.
        if "clinical_compare" in intents or "clinical_most_frequent" in intents:
            intents.discard("clinical_journey")
        if intents <= {"clinical_variants", "clinical_branches"}:
            intents = {"clinical_branches"}
        if patient_query and "clinical_stats" in intents:
            intents.discard("clinical_journey")
    if len(intents) > 1:
        return "¿Qué quieres consultar primero? Indica una sola operación."
    name = next(iter(intents), "clinical_journey")
    if name == "clinical_stats" and (patient_query or (followup and contextual_nhc)):
        name = "clinical_patient_times"
    if name not in _PATIENT_TOOLS:
        if patient_query:
            return "¿Quieres consultar un paciente por NHC o una estadística de la cohorte?"
        return AssistantToolCall(name, {})
    codes = _PATIENT_CODE.findall(question)
    if len(codes) > 1:
        return "Indica un único NHC para esta consulta."
    if not codes or codes[0].lower() in {
        "nhc",
        "seleccionado",
        "seleccionat",
        "actual",
        "con",
        "amb",
    }:
        if contextual_nhc:
            return AssistantToolCall(name, {"nhc": contextual_nhc})
        return "Indica un NHC para consultar el recorrido o compararlo con la vía de referencia."
    if not NHC_RE.fullmatch(codes[0].upper()):
        return "Indica un único NHC válido, de 1 a 128 caracteres hexadecimales."
    code = codes[0].upper()
    after_code = re.split(rf"\b{re.escape(code)}\b", question, maxsplit=1, flags=re.IGNORECASE)[-1]
    if re.match(r"\s*(?:[,;/]|y\b|i\b|o\b|and\b)\s*[a-f0-9]{1,128}\b", after_code, re.IGNORECASE):
        return "Indica un único NHC para esta consulta."
    return AssistantToolCall(name, {"nhc": code})


def _table(caption: str, headers: tuple[str, ...], rows: list[tuple], truncated=False):
    columns = [AssistantTableColumn(str(i), header) for i, header in enumerate(headers)]
    shown = rows[:MAX_TABLE_ROWS]
    return AssistantTableBlock(
        "table",
        caption,
        columns,
        [{c.key: _cell(value) for c, value in zip(columns, row, strict=True)} for row in shown],
        truncated or len(rows) > len(shown),
    )


def _cell(value: Any) -> str:
    if value is None:
        return "n/d"
    return (fmt(value) if isinstance(value, float) else str(value))[:500]


def _result(data, engine, message, action, *blocks, empty=False):
    kind = "sintética" if data["synthetic"] else "local"
    return ToolOutput(
        message,
        list(blocks),
        [action],
        empty=empty,
        source=f"{engine} · fuente {kind} ({data['source']})",
    )


def _patient(call: AssistantToolCall, mode: str | None) -> ToolOutput:
    nhc = call.params["nhc"]
    action = AssistantAction("navigate", "patients", "Abrir recorrido del paciente", nhc)
    if call.name == "clinical_compare":
        data = patient_comparison(nhc, mode)
        comparison = data["comparison"]
        labels = {
            "observed_activity": "Actividades observadas",
            "unrecorded_activity": "Actividades sin registro",
            "insufficient_information": "Evidencia insuficiente",
            "possible_deviation": "Posibles discrepancias de orden",
            "additional_activity": "Actividades adicionales",
        }
        message = (
            "Comparación con el tronco común de la vía de referencia. "
            if comparison["comparison_status"] == "compared"
            else "El motor indica evidencia insuficiente para la comparación. "
        )
        return _result(
            data,
            "Motor de vía de referencia",
            message + comparison["limitations"][-1],
            action,
            _table(
                "Resultado de la comparación",
                ("Estado", "Recuento"),
                [(label, comparison["counts"][key]) for key, label in labels.items()],
            ),
        )
    data = patient_journey(nhc, mode)
    summary = data["summary"]
    if call.name == "clinical_patient_times":
        return _result(
            data,
            "Recorrido de pacientes · DuckDB",
            "Intervalos del recorrido observado.",
            action,
            _table(
                "Tiempos del paciente",
                ("Medida", "Valor"),
                [
                    ("Duración (días)", summary["duration_days"]),
                    ("Intervalo mediano (segundos)", summary["median_gap_seconds"]),
                    ("Intervalo máximo (segundos)", summary["max_gap_seconds"]),
                ],
            ),
        )
    events = data["activities"] + data["undated"]
    return _result(
        data,
        "Recorrido de pacientes · DuckDB",
        f"El recorrido tiene {summary['n_activities']} prestaciones registradas, "
        f"{summary['n_undated']} sin fecha.",
        action,
        AssistantKpiBlock(
            "kpi", "Duración observada (días)", _cell(summary["duration_days"]), None
        ),
        _table(
            "Prestaciones observadas",
            ("Fecha", "Prestación"),
            [
                (
                    item["performed_at"]
                    if item["time_known"]
                    else (item["performed_at"] or "")[:10] or None,
                    item["description"] or item["type"],
                )
                for item in events
            ],
            data["truncated"],
        ),
    )


def _variants(name: str, mode: str | None) -> ToolOutput:
    data = frequent_variants(mode, top=1 if name == DEMO_TOOL else 10)
    denominator = data["denominator"]["patients"]
    variants = data["variants"]
    action = AssistantAction("navigate", "variants", "Abrir variantes frecuentes")
    if not variants:
        return _result(
            data,
            "Variantes · DuckDB",
            "No hay secuencias con fecha y etiqueta.",
            action,
            empty=True,
        )
    first = variants[0]
    message = (
        f"La secuencia con mayor frecuencia aparece en {first['patients']} de "
        f"{denominator} pacientes con prestaciones fechadas y etiquetadas."
        if name == DEMO_TOOL
        else f"Hay {data['variants_total']} variantes entre {denominator} pacientes "
        "con prestaciones fechadas y etiquetadas."
    )
    return _result(
        data,
        "Variantes · DuckDB",
        message,
        action,
        _table(
            "Secuencias por tipo de prestación",
            ("Posición", "Secuencia", "Pacientes", "%"),
            [
                (
                    v["rank"],
                    " → ".join(v["steps"]) + (" …" if v["truncated"] else ""),
                    v["patients"],
                    100 * v["pct"],
                )
                for v in variants
            ],
            name != DEMO_TOOL and len(variants) < data["variants_total"],
        ),
    )


def _cohort(name: str, mode: str | None) -> ToolOutput:
    data = cohort_pathways(mode=mode)
    action = AssistantAction("navigate", "cohort-paths", "Abrir estadísticas y transiciones")
    total = data["total"]["patients"]
    if name == "clinical_branches":
        transitions = data["transitions"]["total"]
        message = f"Transiciones más frecuentes entre tipos de prestación en {total} pacientes."
        table = _table(
            "Transiciones observadas",
            ("Origen", "Destino", "Pacientes", "Ocurrencias"),
            [(row["from"], row["to"], row["patients"], row["count"]) for row in transitions],
        )
    else:
        metrics = [m for m in data["summary"] if m["unit"] == "días" and m["total"]["n"]]
        message = f"Estadísticas de tiempos de la cohorte de {total} pacientes."
        table = _table(
            "Tiempos observados (días)",
            ("Métrica", "N", "Media", "Mediana", "DE"),
            [
                (
                    m["label"],
                    m["total"]["n"],
                    m["total"]["mean"],
                    m["total"]["median"],
                    m["total"]["sd"],
                )
                for m in metrics
            ],
        )
    if not table.rows:
        return _result(
            data, "Cohorte · DuckDB", "No hay observaciones para esta consulta.", action, empty=True
        )
    return _result(data, "Cohorte · DuckDB", message, action, table)


def _anomalies(enabled: bool) -> ToolOutput:
    if not enabled:
        return ToolOutput(
            "Activa la demo de anomalías clínicas para consultar sus alertas agrupadas.",
            empty=True,
            uses_dataset=False,
        )
    _, summary, alerts = AnomalyReviewStore(
        os.environ.get("ANOMALY_REVIEW_STORE", "")
    ).list_alerts()
    return _result(
        {"synthetic": True, "source": "demo"},
        "Motor de anomalías clínicas",
        f"El motor devuelve {summary.alerts_generated} alertas agrupadas en la demo sintética.",
        AssistantAction("navigate", "clinical-anomalies", "Abrir alertas agrupadas"),
        _table(
            "Alertas agrupadas",
            ("Servicio", "Prestación", "Prioridad", "Revisión"),
            [
                (a.requester_service, a.requested_prestation, a.priority, a.review_status)
                for a in alerts[:MAX_TABLE_ROWS]
            ],
            len(alerts) > MAX_TABLE_ROWS,
        ),
        empty=not alerts,
    )


def run_clinical(call: AssistantToolCall, mode: str | None, anomaly_demo: bool) -> ToolOutput:
    try:
        if call.name in _PATIENT_TOOLS:
            return _patient(call, mode)
        if call.name in {DEMO_TOOL, "clinical_variants"}:
            return _variants(call.name, mode)
        if call.name in {"clinical_stats", "clinical_branches"}:
            return _cohort(call.name, mode)
        if call.name == "clinical_anomalies":
            return _anomalies(anomaly_demo)
        raise ValueError("Herramienta clínica desconocida.")
    except PatientsError as exc:
        if exc.status == 404:
            return ToolOutput(exc.message, empty=True, uses_dataset=False)
        raise
