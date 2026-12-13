"""Detección de anomalías en solicitudes clínicas.

Detecta patrones inusuales y problemas de calidad de datos en solicitudes clínicas,
agrupados por servicio solicitante y prestación.
"""

from __future__ import annotations

import json
import math
from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass(frozen=True)
class AnomalyEvidence:
    """Evidencia que respalda una anomalía detectada."""

    metric: str  # Nombre de la métrica (ej: "missing_rate", "service_share_in_prestation")
    value: float  # Valor observado
    threshold: float | None  # Umbral configurado (None para incidentes de calidad)
    sample_size: int  # Número de registros examinados

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class SuppressionRule:
    """Regla de supresión explícita revisada."""

    rule_id: str  # Identificador único de la regla
    alert_pattern: dict[str, Any]  # Patrón de alerta a suprimir (servicio, prestación, tipo)
    reason: str  # Razón de la supresión
    reviewed_by: str  # Quien revisó y aprobó la regla
    reviewed_at: str  # Fecha de revisión (ISO 8601)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class AnomalyAlert:
    """Alerta de anomalía con evidencia y contexto agregado."""

    alert_type: str  # "quality_incident" o "unusual_pattern"
    service_label: str | None  # Etiqueta original del servicio (descripción o código)
    prestation_label: str | None  # Etiqueta original de la prestación (descripción o código)
    description: str  # Descripción legible de la anomalía
    count: int  # Número de registros afectados
    frequency: float  # Frecuencia relativa (0.0 a 1.0)
    evidence: list[AnomalyEvidence]  # Evidencia que respalda la alerta

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class CombinationSummary:
    """Resumen reproducible de una combinación servicio-prestación."""

    service_label: str  # Etiqueta original del servicio (descripción o código)
    prestation_label: str  # Etiqueta original de la prestación (descripción o código)
    count: int  # Número de registros de esta combinación
    joint_frequency: float  # Frecuencia conjunta (count / total_rows)
    prestation_base: int  # Total de registros de esta prestación
    # Proporción dentro de la prestación (count / prestation_base)
    service_share_in_prestation: float
    is_sufficient_base: bool  # prestation_base >= min_n
    has_alert: bool  # service_share < threshold y is_sufficient_base
    realizer_context: dict[str, int] | None  # Distribución de realizadores si base suficiente

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class AnomalyDetectionResult:
    """Resultado de la detección de anomalías."""

    total_rows: int  # Total de filas analizadas
    alerts: list[AnomalyAlert]  # Alertas detectadas (solo agregados, sin filas individuales)
    combinations: list[CombinationSummary]  # Resumen de TODAS las combinaciones
    suppressed_count: int  # Número de alertas suprimidas por reglas
    config: dict[str, Any]  # Configuración validada utilizada
    suppression_rules: list[SuppressionRule] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def to_json(self) -> str:
        """Serialización JSON determinista."""
        return json.dumps(self.to_dict(), ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def detect_anomalies(
    rows: list[dict[str, Any]],
    *,
    min_n: int = 20,
    share_threshold: float = 0.05,
    suppression_rules: list[SuppressionRule] | None = None,
) -> AnomalyDetectionResult:
    """Detecta anomalías en solicitudes clínicas.

    Args:
        rows: Filas de datos clínicos (diccionarios). Se preservan sin modificar.
        min_n: Tamaño mínimo de grupo para análisis estadístico (debe ser >= 1).
        share_threshold: Umbral de proporción para detectar patrones inusuales (0.0-1.0).
        suppression_rules: Reglas de supresión explícitas revisadas (opcional).

    Returns:
        Resultado con alertas agrupadas por servicio solicitante y prestación.

    Raises:
        ValueError: Si los parámetros de configuración son inválidos.

    La función clasifica automáticamente los datos faltantes/vacíos/None/NaN como incidentes
    de calidad y detecta patrones inusuales basándose en la distribución de servicios por
    prestación. REALITZADOR_PRESTACIO es contexto opcional. Los códigos son respaldo si
    las descripciones no están presentes. Las filas de entrada se preservan intactas.
    """
    # Validar configuración
    if not isinstance(min_n, int) or min_n < 1:
        raise ValueError(f"min_n debe ser un entero >= 1, recibido: {min_n}")
    if not isinstance(share_threshold, (int, float)) or not (0.0 <= share_threshold <= 1.0):
        raise ValueError(f"share_threshold debe estar en [0.0, 1.0], recibido: {share_threshold}")

    config = {"min_n": min_n, "share_threshold": share_threshold}
    suppression_rules = suppression_rules or []

    if not rows:
        return AnomalyDetectionResult(
            total_rows=0,
            alerts=[],
            combinations=[],
            suppressed_count=0,
            config=config,
            suppression_rules=suppression_rules,
        )

    alerts: list[AnomalyAlert] = []

    # Detectar datos faltantes (incidentes de calidad)
    missing_alerts = _detect_missing_data(rows, min_n)
    alerts.extend(missing_alerts)

    # Detectar patrones inusuales por distribución de servicios en cada prestación
    # y generar resumen de TODAS las combinaciones
    pattern_alerts, combinations = _detect_unusual_patterns(rows, min_n, share_threshold)
    alerts.extend(pattern_alerts)

    # Aplicar reglas de supresión
    unsuppressed_alerts, suppressed_count = _apply_suppression_rules(alerts, suppression_rules)

    return AnomalyDetectionResult(
        total_rows=len(rows),
        alerts=unsuppressed_alerts,
        combinations=combinations,
        suppressed_count=suppressed_count,
        config=config,
        suppression_rules=suppression_rules,
    )


def _normalize_value(value: Any) -> str | None:
    """Normaliza valor para agrupación sin alterar el original.

    Trata vacíos, None, NaN y strings vacíos como None (datos faltantes).
    Normaliza strings a minúsculas con espacios recortados.
    """
    if value is None:
        return None
    if isinstance(value, str):
        normalized = value.strip()
        if not normalized:
            return None
        return normalized.lower()
    if isinstance(value, float) and math.isnan(value):
        return None
    # Convertir otros tipos a string y normalizar
    str_value = str(value).strip()
    return str_value.lower() if str_value else None


def _get_field_value(row: dict[str, Any], description_field: str, code_field: str | None) -> Any:
    """Obtiene valor de campo, usando descripción primero y código como respaldo."""
    desc_value = row.get(description_field)
    if desc_value is not None and (not isinstance(desc_value, str) or desc_value.strip()):
        return desc_value
    # Respaldo con código solo si presente
    if code_field:
        return row.get(code_field)
    return None


def _is_missing(value: Any) -> bool:
    """Verifica si un valor está vacío/None/NaN."""
    if value is None:
        return True
    if isinstance(value, str) and not value.strip():
        return True
    if isinstance(value, float) and math.isnan(value):
        return True
    return False


def _get_original_label(row: dict[str, Any], desc_field: str, code_field: str | None) -> str:
    """Obtiene etiqueta original para mostrar (descripción o código como fallback)."""
    value = _get_field_value(row, desc_field, code_field)
    if value is None:
        return "(sin datos)"
    if isinstance(value, str):
        return value.strip() or "(vacío)"
    return str(value)


def _detect_missing_data(rows: list[dict[str, Any]], min_n: int) -> list[AnomalyAlert]:
    """Detecta datos faltantes y los clasifica como incidentes de calidad."""
    alerts = []
    # Campos críticos: descripción primero, código como respaldo
    critical_fields = [
        ("DESCR_SERVEI_SOLICITANT", "CODI_SERVEI_SOLICITANT", "service"),
        ("DESCR_PRESTACIO", "CODI_PRESTACIO", "prestation"),
    ]

    for desc_field, code_field, field_type in critical_fields:
        # Identificar filas con datos faltantes
        missing_indices = []
        for i, row in enumerate(rows):
            value = _get_field_value(row, desc_field, code_field)
            if _is_missing(value):
                missing_indices.append(i)

        if not missing_indices:
            continue

        # Agrupar por el otro campo para contexto
        other_desc = "DESCR_PRESTACIO" if field_type == "service" else "DESCR_SERVEI_SOLICITANT"
        other_code = "CODI_PRESTACIO" if field_type == "service" else "CODI_SERVEI_SOLICITANT"
        grouped: dict[str | None, tuple[list[int], str]] = {}  # key -> (indices, label)

        for idx in missing_indices:
            row = rows[idx]
            other_value = _get_field_value(row, other_desc, other_code)
            other_norm = _normalize_value(other_value)
            other_label = _get_original_label(row, other_desc, other_code)

            if other_norm not in grouped:
                grouped[other_norm] = ([], other_label)
            grouped[other_norm][0].append(idx)

        # Crear alertas por grupo si alcanza min_n
        for _group_key, (group_indices, group_label) in grouped.items():
            if len(group_indices) < min_n:
                continue

            count = len(group_indices)
            frequency = count / len(rows)

            service_label = None if field_type == "service" else group_label
            prestation_label = None if field_type == "prestation" else group_label

            evidence = [
                AnomalyEvidence(
                    metric="missing_count",
                    value=float(count),
                    threshold=None,
                    sample_size=len(rows),
                ),
                AnomalyEvidence(
                    metric="missing_rate",
                    value=frequency,
                    threshold=None,
                    sample_size=len(rows),
                ),
            ]

            field_label = "servicio solicitante" if field_type == "service" else "prestación"
            alerts.append(
                AnomalyAlert(
                    alert_type="quality_incident",
                    service_label=service_label,
                    prestation_label=prestation_label,
                    description=f"Datos faltantes en {field_label}: {count} registros",
                    count=count,
                    frequency=frequency,
                    evidence=evidence,
                )
            )

    return alerts


def _detect_unusual_patterns(
    rows: list[dict[str, Any]], min_n: int, share_threshold: float
) -> tuple[list[AnomalyAlert], list[CombinationSummary]]:
    """Detecta patrones inusuales por distribución de servicios en cada prestación.

    La rareza se calcula como proporción de solicitudes de una prestación específica
    que provienen de cada servicio solicitante. min_n se aplica a la base de prestación
    (denominador), no al recuento de la celda servicio-prestación.

    Retorna: (alertas, resumen_de_todas_las_combinaciones)
    """
    alerts = []

    # Recopilar datos: normalizado para agrupar, original para mostrar, contexto de realizadores
    # key = (service_norm, prestation_norm) -> (count, service_label, prestation_label, realizers)
    groups: dict[tuple[str, str], tuple[int, str, str, dict[str, int]]] = {}

    for row in rows:
        service_value = _get_field_value(row, "DESCR_SERVEI_SOLICITANT", "CODI_SERVEI_SOLICITANT")
        prestation_value = _get_field_value(row, "DESCR_PRESTACIO", "CODI_PRESTACIO")

        service_norm = _normalize_value(service_value)
        prestation_norm = _normalize_value(prestation_value)

        # Solo procesar filas con ambos campos presentes
        if service_norm is not None and prestation_norm is not None:
            service_label = _get_original_label(
                row, "DESCR_SERVEI_SOLICITANT", "CODI_SERVEI_SOLICITANT"
            )
            prestation_label = _get_original_label(row, "DESCR_PRESTACIO", "CODI_PRESTACIO")

            # Recopilar realizador como contexto
            realizer_value = row.get("REALITZADOR_PRESTACIO")
            realizer_key = _normalize_value(realizer_value) or "(sin realizador)"

            key = (service_norm, prestation_norm)
            if key not in groups:
                groups[key] = (0, service_label, prestation_label, {})

            count, svc_lbl, prest_lbl, realizers = groups[key]
            groups[key] = (count + 1, svc_lbl, prest_lbl, realizers)
            realizers[realizer_key] = realizers.get(realizer_key, 0) + 1

    if not groups:
        return alerts, []

    # Calcular bases de prestación
    prestation_bases: dict[str, int] = {}
    for (_service_norm, prestation_norm), (count, _, _, _) in groups.items():
        prestation_bases[prestation_norm] = prestation_bases.get(prestation_norm, 0) + count

    # Generar resumen de TODAS las combinaciones y detectar alertas
    combinations = []

    for (
        (_service_norm, prestation_norm),
        (count, service_label, prestation_label, realizers),
    ) in groups.items():
        prestation_base = prestation_bases[prestation_norm]
        service_share = count / prestation_base if prestation_base > 0 else 0.0
        joint_frequency = count / len(rows)
        is_sufficient_base = prestation_base >= min_n
        has_alert = is_sufficient_base and service_share < share_threshold

        # Incluir contexto de realizador solo si base suficiente
        realizer_context = dict(realizers) if is_sufficient_base else None

        combinations.append(
            CombinationSummary(
                service_label=service_label,
                prestation_label=prestation_label,
                count=count,
                joint_frequency=joint_frequency,
                prestation_base=prestation_base,
                service_share_in_prestation=service_share,
                is_sufficient_base=is_sufficient_base,
                has_alert=has_alert,
                realizer_context=realizer_context,
            )
        )

        # Generar alerta si cumple condiciones
        if has_alert:
            evidence = [
                AnomalyEvidence(
                    metric="service_share_in_prestation",
                    value=service_share,
                    threshold=share_threshold,
                    sample_size=prestation_base,
                ),
                AnomalyEvidence(
                    metric="prestation_base",
                    value=float(prestation_base),
                    threshold=float(min_n),
                    sample_size=len(rows),
                ),
                AnomalyEvidence(
                    metric="count",
                    value=float(count),
                    threshold=None,
                    sample_size=len(rows),
                ),
                AnomalyEvidence(
                    metric="global_frequency",
                    value=joint_frequency,
                    threshold=None,
                    sample_size=len(rows),
                ),
            ]

            # Añadir evidencia de contexto de realizadores si está disponible
            if realizer_context:
                total_realizers = len(realizer_context)
                evidence.append(
                    AnomalyEvidence(
                        metric="distinct_realizers",
                        value=float(total_realizers),
                        threshold=None,
                        sample_size=count,
                    )
                )

            desc = (
                f"Patrón inusual: servicio '{service_label}' para prestación '{prestation_label}' "
                f"representa {service_share:.1%} de solicitudes de esta prestación "
                f"(< {share_threshold:.1%})"
            )

            alerts.append(
                AnomalyAlert(
                    alert_type="unusual_pattern",
                    service_label=service_label,
                    prestation_label=prestation_label,
                    description=desc,
                    count=count,
                    frequency=joint_frequency,
                    evidence=evidence,
                )
            )

    return alerts, combinations


def _apply_suppression_rules(
    alerts: list[AnomalyAlert], rules: list[SuppressionRule]
) -> tuple[list[AnomalyAlert], int]:
    """Aplica reglas de supresión a las alertas.

    Retorna (alertas no suprimidas, número de alertas suprimidas).
    """
    if not rules:
        return alerts, 0

    unsuppressed = []
    suppressed_count = 0

    for alert in alerts:
        suppressed = False
        for rule in rules:
            pattern = rule.alert_pattern
            # Verificar coincidencia de patrón (usando labels normalizados para matching)
            alert_service_norm = _normalize_value(alert.service_label)
            alert_prestation_norm = _normalize_value(alert.prestation_label)
            pattern_service_norm = _normalize_value(pattern.get("service_label"))
            pattern_prestation_norm = _normalize_value(pattern.get("prestation_label"))

            if (
                pattern.get("alert_type") == alert.alert_type
                and pattern_service_norm == alert_service_norm
                and pattern_prestation_norm == alert_prestation_norm
            ):
                suppressed = True
                suppressed_count += 1
                break

        if not suppressed:
            unsuppressed.append(alert)

    return unsuppressed, suppressed_count
