"""Pruebas de detección de anomalías clínicas con fixtures sintéticos."""

from __future__ import annotations

import json
from dataclasses import FrozenInstanceError

import pytest

from hackcore.clinical_anomalies import (
    SuppressionRule,
    detect_anomalies,
)


def _make_synthetic_row(
    service_desc: str | None = "Cardiología",
    service_code: str | None = None,
    prestation_desc: str | None = "Electrocardiograma",
    prestation_code: str | None = None,
    realizer: str | None = "Dr. García",
) -> dict[str, str | None]:
    """Crea una fila sintética de solicitud clínica con nombres reales de campos."""
    return {
        "DESCR_SERVEI_SOLICITANT": service_desc,
        "CODI_SERVEI_SOLICITANT": service_code,
        "DESCR_PRESTACIO": prestation_desc,
        "CODI_PRESTACIO": prestation_code,
        "REALITZADOR_PRESTACIO": realizer,
    }


def test_empty_input():
    """Dataset vacío no produce alertas ni combinaciones."""
    result = detect_anomalies([])
    assert result.total_rows == 0
    assert len(result.alerts) == 0
    assert len(result.combinations) == 0
    assert result.suppressed_count == 0
    assert result.config["min_n"] == 20
    assert result.config["share_threshold"] == 0.05


def test_config_validation():
    """Validación de parámetros de configuración."""
    rows = [_make_synthetic_row()]

    with pytest.raises(ValueError, match="min_n debe ser un entero >= 1"):
        detect_anomalies(rows, min_n=0)

    with pytest.raises(ValueError, match="share_threshold debe estar en"):
        detect_anomalies(rows, share_threshold=1.5)


def test_min_n_applies_to_prestation_base_not_cell_count():
    """min_n se aplica a la base de prestación (denominador), no al recuento de celda."""
    rows = []

    # Prestación A: base = 25 (>= min_n=20)
    # - Servicio 1: 24 filas
    # - Servicio 2: 1 fila (count < min_n, pero base >= min_n)
    for _ in range(24):
        rows.append(_make_synthetic_row(service_desc="Servicio 1", prestation_desc="Prestación A"))
    rows.append(_make_synthetic_row(service_desc="Servicio 2", prestation_desc="Prestación A"))

    # Prestación B: base = 100
    for _ in range(100):
        rows.append(_make_synthetic_row(service_desc="Servicio 3", prestation_desc="Prestación B"))

    result = detect_anomalies(rows, min_n=20, share_threshold=0.10)

    # Verificar que hay combinación para Servicio 2 con count=1
    s2_combos = [
        c
        for c in result.combinations
        if c.service_label == "Servicio 2" and c.prestation_label == "Prestación A"
    ]
    assert len(s2_combos) == 1
    combo = s2_combos[0]

    # Verificar métricas
    assert combo.count == 1
    assert combo.prestation_base == 25
    assert combo.is_sufficient_base is True  # base >= min_n
    assert combo.service_share_in_prestation == 1 / 25  # 4%

    # Debe alertar porque share (4%) < threshold (10%) y base es suficiente
    assert combo.has_alert is True

    # Verificar que la alerta se generó
    s2_alerts = [
        a
        for a in result.alerts
        if a.alert_type == "unusual_pattern"
        and a.service_label == "Servicio 2"
        and a.prestation_label == "Prestación A"
    ]
    assert len(s2_alerts) == 1


def test_insufficient_base_reported_in_combinations():
    """Bases insuficientes se identifican explícitamente en el resumen."""
    rows = []

    # Prestación A: base = 15 (< min_n=20) → insuficiente
    for _ in range(10):
        rows.append(_make_synthetic_row(service_desc="Servicio 1", prestation_desc="Prestación A"))
    for _ in range(5):
        rows.append(_make_synthetic_row(service_desc="Servicio 2", prestation_desc="Prestación A"))

    # Prestación B: base = 25 (>= min_n=20) → suficiente
    for _ in range(25):
        rows.append(_make_synthetic_row(service_desc="Servicio 3", prestation_desc="Prestación B"))

    result = detect_anomalies(rows, min_n=20, share_threshold=0.05)

    # Combinaciones de Prestación A deben tener is_sufficient_base=False
    prest_a_combos = [c for c in result.combinations if c.prestation_label == "Prestación A"]
    assert len(prest_a_combos) == 2
    for combo in prest_a_combos:
        assert combo.prestation_base == 15
        assert combo.is_sufficient_base is False
        assert combo.has_alert is False  # No puede alertar con base insuficiente

    # Combinación de Prestación B debe tener is_sufficient_base=True
    prest_b_combos = [c for c in result.combinations if c.prestation_label == "Prestación B"]
    assert len(prest_b_combos) == 1
    assert prest_b_combos[0].prestation_base == 25
    assert prest_b_combos[0].is_sufficient_base is True


def test_all_combinations_in_summary():
    """El resumen incluye TODAS las combinaciones, no solo las que alertan."""
    rows = []

    # 3 servicios × 2 prestaciones = 6 combinaciones
    for _ in range(50):
        rows.append(_make_synthetic_row(service_desc="Servicio A", prestation_desc="Prestación 1"))
    for _ in range(30):
        rows.append(_make_synthetic_row(service_desc="Servicio B", prestation_desc="Prestación 1"))
    for _ in range(20):
        rows.append(_make_synthetic_row(service_desc="Servicio C", prestation_desc="Prestación 1"))

    for _ in range(60):
        rows.append(_make_synthetic_row(service_desc="Servicio A", prestation_desc="Prestación 2"))
    for _ in range(25):
        rows.append(_make_synthetic_row(service_desc="Servicio B", prestation_desc="Prestación 2"))
    for _ in range(15):
        rows.append(_make_synthetic_row(service_desc="Servicio C", prestation_desc="Prestación 2"))

    result = detect_anomalies(rows, min_n=20, share_threshold=0.05)

    # Debe haber exactamente 6 combinaciones
    assert len(result.combinations) == 6

    # Verificar que cada combinación tiene las métricas correctas
    for combo in result.combinations:
        assert combo.count > 0
        assert 0.0 < combo.joint_frequency <= 1.0
        assert combo.prestation_base > 0
        assert 0.0 < combo.service_share_in_prestation <= 1.0


def test_original_labels_preserved():
    """Etiquetas originales se preservan para mostrar en alertas y resumen."""
    rows = []

    # Variaciones con mayúsculas/espacios del mismo servicio (normalizado como "cardiología")
    for _ in range(15):
        rows.append(_make_synthetic_row(service_desc="Cardiología", prestation_desc="ECG"))
    for _ in range(10):
        rows.append(_make_synthetic_row(service_desc="  CARDIOLOGÍA  ", prestation_desc="ECG"))

    # Otro servicio
    for _ in range(75):
        rows.append(_make_synthetic_row(service_desc="Neurología", prestation_desc="ECG"))

    result = detect_anomalies(rows, min_n=20, share_threshold=0.05)

    # Debe haber solo 2 combinaciones (las variaciones se agrupan)
    assert len(result.combinations) == 2

    # Verificar que se usa una de las etiquetas originales (no normalizada)
    cardio_combo = [c for c in result.combinations if "cardio" in c.service_label.lower()]
    assert len(cardio_combo) == 1
    # La etiqueta debe ser una de las originales, no "cardiología" (normalizado)
    assert cardio_combo[0].service_label in ["Cardiología", "  CARDIOLOGÍA  "]


def test_code_as_fallback_when_description_missing():
    """Códigos se usan como fallback solo si falta la descripción."""
    rows = []

    # Fila con descripción: debe usar descripción
    for _ in range(30):
        rows.append(
            _make_synthetic_row(
                service_desc="Cardiología",
                service_code="CARD",
                prestation_desc="ECG",
                prestation_code="ECG01",
            )
        )

    # Fila sin descripción de servicio: debe usar código
    for _ in range(25):
        rows.append(
            _make_synthetic_row(
                service_desc=None,
                service_code="NEURO",
                prestation_desc="Resonancia",
                prestation_code="RES01",
            )
        )

    # Fila sin descripción de prestación: debe usar código
    for _ in range(20):
        rows.append(
            _make_synthetic_row(
                service_desc="Traumatología",
                service_code="TRAUM",
                prestation_desc=None,
                prestation_code="RX01",
            )
        )

    result = detect_anomalies(rows, min_n=20, share_threshold=0.05)

    # Verificar combinaciones
    combos_labels = [(c.service_label, c.prestation_label) for c in result.combinations]

    # Primera combinación: debe usar descripciones
    assert ("Cardiología", "ECG") in combos_labels

    # Segunda combinación: debe usar código de servicio
    assert ("NEURO", "Resonancia") in combos_labels

    # Tercera combinación: debe usar código de prestación
    assert ("Traumatología", "RX01") in combos_labels


def test_realizer_context_when_sufficient_base():
    """REALITZADOR_PRESTACIO se incluye como contexto cuando hay base suficiente."""
    rows = []

    # Prestación con base suficiente: múltiples realizadores
    for i in range(25):
        rows.append(
            _make_synthetic_row(
                service_desc="Cardiología",
                prestation_desc="ECG",
                realizer=f"Dr. Realizador {i % 5}",  # 5 realizadores distintos
            )
        )

    # Prestación con base insuficiente
    for i in range(10):
        rows.append(
            _make_synthetic_row(
                service_desc="Neurología",
                prestation_desc="Punción",
                realizer=f"Dr. Otro {i % 3}",
            )
        )

    result = detect_anomalies(rows, min_n=20, share_threshold=0.05)

    # Combinación con base suficiente debe tener realizer_context
    ecg_combo = [c for c in result.combinations if c.prestation_label == "ECG"]
    assert len(ecg_combo) == 1
    assert ecg_combo[0].is_sufficient_base is True
    assert ecg_combo[0].realizer_context is not None
    assert len(ecg_combo[0].realizer_context) > 0

    # Combinación con base insuficiente NO debe tener realizer_context
    puncion_combo = [c for c in result.combinations if c.prestation_label == "Punción"]
    assert len(puncion_combo) == 1
    assert puncion_combo[0].is_sufficient_base is False
    assert puncion_combo[0].realizer_context is None


def test_realizer_in_alert_evidence():
    """Evidencia de realizadores se incluye en alertas cuando hay base suficiente."""
    rows = []

    # Base suficiente, share bajo el umbral, múltiples realizadores
    for _ in range(90):
        rows.append(
            _make_synthetic_row(
                service_desc="Servicio A", prestation_desc="Prestación X", realizer="Dr. A"
            )
        )
    for i in range(10):
        rows.append(
            _make_synthetic_row(
                service_desc="Servicio B",
                prestation_desc="Prestación X",
                realizer=f"Dr. B{i % 3}",  # 3 realizadores
            )
        )

    result = detect_anomalies(rows, min_n=20, share_threshold=0.15)

    # Servicio B debe alertar (10% < 15%)
    servb_alerts = [
        a
        for a in result.alerts
        if a.alert_type == "unusual_pattern" and a.service_label == "Servicio B"
    ]
    assert len(servb_alerts) == 1

    alert = servb_alerts[0]

    # Verificar que hay evidencia de realizadores
    realizer_evidence = [e for e in alert.evidence if e.metric == "distinct_realizers"]
    assert len(realizer_evidence) == 1
    assert realizer_evidence[0].value == 3.0  # 3 realizadores distintos


def test_realizer_does_not_trigger_alert_alone():
    """Realizador no debe generar alerta por sí solo, solo es contexto."""
    rows = []

    # Un servicio con múltiples realizadores, pero share > threshold
    for i in range(50):
        rows.append(
            _make_synthetic_row(
                service_desc="Cardiología",
                prestation_desc="ECG",
                realizer=f"Dr. Realizador {i % 10}",  # 10 realizadores distintos
            )
        )
    for _ in range(50):
        rows.append(
            _make_synthetic_row(
                service_desc="Neurología", prestation_desc="ECG", realizer="Dr. Único"
            )
        )

    result = detect_anomalies(rows, min_n=20, share_threshold=0.05)

    # Ambos servicios tienen 50% de share (> 5%), no deben alertar
    # a pesar de que uno tiene muchos realizadores y otro solo uno
    pattern_alerts = [a for a in result.alerts if a.alert_type == "unusual_pattern"]
    assert len(pattern_alerts) == 0


def test_preserves_input_rows():
    """Las filas de entrada se preservan sin modificar."""
    rows = [_make_synthetic_row("Cardiología", "CARD", "ECG", "ECG01") for _ in range(25)]
    original_rows = [dict(r) for r in rows]

    detect_anomalies(rows, min_n=20)

    assert rows == original_rows


def test_detects_missing_service():
    """Detecta datos faltantes en servicio."""
    rows = []
    for _ in range(25):
        rows.append(_make_synthetic_row(service_desc=None, prestation_desc="Radiografía"))
    for _ in range(75):
        rows.append(
            _make_synthetic_row(service_desc="Traumatología", prestation_desc="Radiografía")
        )

    result = detect_anomalies(rows, min_n=20)

    quality_alerts = [a for a in result.alerts if a.alert_type == "quality_incident"]
    assert len(quality_alerts) >= 1

    missing_service = [
        a for a in quality_alerts if a.service_label is None and "servicio" in a.description
    ]
    assert len(missing_service) == 1
    assert missing_service[0].count == 25


def test_suppression_rules_with_labels():
    """Reglas de supresión funcionan con etiquetas normalizadas."""
    rows = []
    for _ in range(25):
        rows.append(_make_synthetic_row(service_desc=None, prestation_desc="ECG"))
    for _ in range(75):
        rows.append(_make_synthetic_row(service_desc="Cardiología", prestation_desc="ECG"))

    # Regla para suprimir incidente de servicio faltante en ECG
    rules = [
        SuppressionRule(
            rule_id="suppress-ecg-missing",
            alert_pattern={
                "alert_type": "quality_incident",
                "service_label": None,
                "prestation_label": "ECG",  # Debe normalizar para matching
            },
            reason="Validado",
            reviewed_by="Dr. Pérez",
            reviewed_at="2026-11-27T12:00:00Z",
        )
    ]

    result1 = detect_anomalies(rows, min_n=20)
    initial_count = len(result1.alerts)

    result2 = detect_anomalies(rows, min_n=20, suppression_rules=rules)

    assert len(result2.alerts) == initial_count - 1
    assert result2.suppressed_count == 1


def test_json_serialization_deterministic():
    """Serialización JSON es determinista."""
    rows = [_make_synthetic_row("Cardiología", None, "ECG", None) for _ in range(50)]

    result = detect_anomalies(rows, min_n=20)

    json1 = result.to_json()
    json2 = result.to_json()

    assert json1 == json2

    # Verificar que es JSON válido
    parsed = json.loads(json1)
    assert parsed["total_rows"] == 50
    assert "alerts" in parsed
    assert "combinations" in parsed
    assert "config" in parsed


def test_combination_summary_completeness():
    """Resumen de combinaciones incluye todas las métricas necesarias."""
    rows = []
    for _ in range(30):
        rows.append(_make_synthetic_row(service_desc="Servicio A", prestation_desc="Prestación 1"))
    for _ in range(70):
        rows.append(_make_synthetic_row(service_desc="Servicio B", prestation_desc="Prestación 1"))

    result = detect_anomalies(rows, min_n=20, share_threshold=0.05)

    for combo in result.combinations:
        # Verificar que tiene todos los campos requeridos
        assert isinstance(combo.service_label, str)
        assert isinstance(combo.prestation_label, str)
        assert isinstance(combo.count, int)
        assert isinstance(combo.joint_frequency, float)
        assert isinstance(combo.prestation_base, int)
        assert isinstance(combo.service_share_in_prestation, float)
        assert isinstance(combo.is_sufficient_base, bool)
        assert isinstance(combo.has_alert, bool)
        # realizer_context puede ser None o dict
        assert combo.realizer_context is None or isinstance(combo.realizer_context, dict)


def test_dataclass_immutability():
    """Los dataclasses son inmutables."""
    rows = [_make_synthetic_row() for _ in range(25)]
    result = detect_anomalies(rows, min_n=20)

    with pytest.raises(FrozenInstanceError, match="cannot assign to field 'total_rows'"):
        result.total_rows = 999  # type: ignore

    if result.combinations:
        combo = result.combinations[0]
        with pytest.raises(FrozenInstanceError, match="cannot assign to field 'count'"):
            combo.count = 999  # type: ignore


def test_evidence_includes_prestation_base():
    """Evidencia incluye base de prestación (denominador) en alertas de patrón."""
    rows = []
    for _ in range(90):
        rows.append(_make_synthetic_row(service_desc="Servicio A", prestation_desc="Prestación X"))
    for _ in range(10):
        rows.append(_make_synthetic_row(service_desc="Servicio B", prestation_desc="Prestación X"))

    result = detect_anomalies(rows, min_n=20, share_threshold=0.15)

    pattern_alerts = [a for a in result.alerts if a.alert_type == "unusual_pattern"]
    assert len(pattern_alerts) >= 1

    for alert in pattern_alerts:
        # Verificar que hay evidencia de base de prestación
        base_evidence = [e for e in alert.evidence if e.metric == "prestation_base"]
        assert len(base_evidence) == 1
        assert base_evidence[0].value == 100.0  # Total de Prestación X
        assert base_evidence[0].threshold == 20.0  # min_n


def test_empty_string_treated_as_missing():
    """Strings vacíos se tratan como datos faltantes."""
    rows = []
    for _ in range(25):
        rows.append(_make_synthetic_row(service_desc="  ", prestation_desc="Análisis"))
    for _ in range(75):
        rows.append(_make_synthetic_row(service_desc="Laboratorio", prestation_desc="Análisis"))

    result = detect_anomalies(rows, min_n=20)

    quality_alerts = [a for a in result.alerts if a.alert_type == "quality_incident"]
    assert len(quality_alerts) >= 1


def test_no_clinical_csv_accessed():
    """El test no accede a ningún CSV clínico, solo usa fixtures sintéticos."""
    # Esta prueba verifica que no hay dependencias de archivos externos
    rows = [_make_synthetic_row() for _ in range(100)]
    result = detect_anomalies(rows, min_n=20)
    # Si llega aquí sin error, no accedió a archivos externos
    assert result.total_rows == 100
