"""Audit storage and synthetic review service for the clinical anomaly demo."""

from __future__ import annotations

import hashlib
import json
import os
import stat
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass, fields
from datetime import UTC, datetime
from functools import cache
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Literal, get_args
from uuid import uuid4

from hackcore.clinical_anomalies import (
    AnomalyAlert,
    AnomalyDetectionResult,
    CombinationSummary,
    SuppressionRule,
    _normalize_value,
    detect_anomalies,
)
from hackcore.contracts import (
    ClinicalAnomalyAlert,
    ClinicalAnomalyCombination,
    ClinicalAnomalyPriority,
    ClinicalAnomalyReviewEvent,
    ClinicalAnomalyReviewInput,
    ClinicalAnomalyReviewStatus,
    ClinicalAnomalyRule,
    ClinicalAnomalyRuleInput,
    ClinicalAnomalyRuleStatus,
    ClinicalAnomalySummary,
    ClinicalAnomalyThresholds,
)


class UnknownDemoTarget(LookupError):
    """The alert or pair does not occur in the synthetic fixture."""


@dataclass
class _AnomalyAudit:
    version: Literal[1]
    reviews: list[ClinicalAnomalyReviewEvent]
    rules: list[ClinicalAnomalyRule]

    def review_states(self) -> dict[str, ClinicalAnomalyReviewStatus]:
        return {event.alert_id: event.status for event in self.reviews}

    def current_rules(self) -> dict[str, ClinicalAnomalyRule]:
        return {event.rule_id: event for event in self.rules}


class AnomalyReviewStore:
    def __init__(self, location: str):
        path = Path(location)
        if not path.is_absolute() or path.is_symlink():
            raise ValueError("Invalid audit store")
        path = path.resolve()
        if path.suffix.lower() != ".json" or any(
            (parent / ".git").exists() for parent in path.parents
        ):
            raise ValueError("Invalid audit store")
        if not path.parent.is_dir():
            raise ValueError("Invalid audit directory")
        self.path = path

    def _read(self) -> _AnomalyAudit:
        try:
            if not stat.S_ISREG(self.path.lstat().st_mode):
                raise ValueError("Invalid audit file")
            raw = self.path.read_bytes()
        except FileNotFoundError:
            return _AnomalyAudit(version=1, reviews=[], rules=[])
        return _decode_audit(raw)

    @contextmanager
    def _update(self) -> Iterator[_AnomalyAudit]:
        # El lock tiene un nombre estable porque el JSON se sustituye en cada escritura.
        lock = self.path.with_suffix(".json.lock")
        flags = os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0)
        fd = os.open(lock, flags, 0o600)
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise ValueError("Invalid audit lock")
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(fd, msvcrt.LK_LOCK, 1)
            else:
                import fcntl

                fcntl.flock(fd, fcntl.LOCK_EX)
            audit = self._read()
            yield audit
            self._write(audit)
        finally:
            os.close(fd)

    def _write(self, audit: _AnomalyAudit) -> None:
        temp_path = None
        try:
            with NamedTemporaryFile(
                mode="w", encoding="utf-8", dir=self.path.parent, delete=False
            ) as temp:
                temp_path = Path(temp.name)
                json.dump(asdict(audit), temp, ensure_ascii=False, separators=(",", ":"))
                temp.flush()
                os.fsync(temp.fileno())
            os.replace(temp_path, self.path)
            temp_path = None
        finally:
            if temp_path is not None:
                temp_path.unlink(missing_ok=True)

    def list_alerts(
        self,
    ) -> tuple[ClinicalAnomalyThresholds, ClinicalAnomalySummary, list[ClinicalAnomalyAlert]]:
        audit = self._read()
        result = _anomaly_result(audit)
        thresholds = ClinicalAnomalyThresholds(**result.config)
        by_pair = {(c.service_label, c.prestation_label): c for c in result.combinations}
        states = audit.review_states()
        alerts = [
            _anomaly_alert(
                alert,
                by_pair[(alert.service_label, alert.prestation_label)]
                if alert.alert_type == "unusual_pattern"
                else None,
                thresholds,
                states,
            )
            for alert in result.alerts
        ]
        rank = {"high": 0, "medium": 1, "low": 2}
        alerts.sort(key=lambda alert: (rank[alert.priority], alert.alert_id))
        summary = ClinicalAnomalySummary(
            combinations_analyzed=len(result.combinations),
            alerts_generated=len(alerts),
            affected_requests=sum(alert.affected_count for alert in alerts),
        )
        return thresholds, summary, alerts

    def list_combinations(self) -> list[ClinicalAnomalyCombination]:
        result = _anomaly_result(self._read())
        active = {
            (alert.service_label, alert.prestation_label)
            for alert in result.alerts
            if alert.alert_type == "unusual_pattern"
        }
        combinations = sorted(
            result.combinations, key=lambda c: (c.service_label, c.prestation_label)
        )
        return [
            _anomaly_combination(c, (c.service_label, c.prestation_label) in active)
            for c in combinations
        ]

    def review_history(self, alert_id: str) -> list[ClinicalAnomalyReviewEvent]:
        _require_alert(alert_id)
        return [event for event in self._read().reviews if event.alert_id == alert_id]

    def review(self, decision: ClinicalAnomalyReviewInput) -> ClinicalAnomalyReviewEvent:
        _require_alert(decision.alert_id)
        with self._update() as audit:
            event = ClinicalAnomalyReviewEvent(
                **asdict(decision),
                event_id=str(uuid4()),
                created_at=datetime.now(UTC).isoformat(),
                previous_status=audit.review_states().get(decision.alert_id, "pending"),
            )
            audit.reviews.append(event)
        return event

    def list_rules(self) -> list[ClinicalAnomalyRule]:
        rules = self._read().current_rules()
        return [rules[key] for key in sorted(rules)]

    def set_rule(self, decision: ClinicalAnomalyRuleInput) -> ClinicalAnomalyRule:
        pair = _anomaly_pair(decision.requester_service, decision.requested_prestation)
        combination = next(
            (
                c
                for c in _anomaly_baseline().combinations
                if _anomaly_pair(c.service_label, c.prestation_label) == pair
            ),
            None,
        )
        if combination is None:
            raise UnknownDemoTarget
        service, prestation = combination.service_label, combination.prestation_label
        with self._update() as audit:
            event = ClinicalAnomalyRule(
                requester_service=service,
                requested_prestation=prestation,
                status=decision.status,
                reviewer=decision.reviewer,
                reason=decision.reason,
                constraints=decision.constraints,
                rule_id=_anomaly_id("rule", service, prestation),
                event_id=str(uuid4()),
                created_at=datetime.now(UTC).isoformat(),
            )
            audit.rules.append(event)
        return event


def _decode_audit(raw: bytes) -> _AnomalyAudit:
    data = json.loads(raw)
    if (
        not isinstance(data, dict)
        or data.keys() != {"version", "reviews", "rules"}
        or type(data["version"]) is not int
        or data["version"] != 1
        or not isinstance(data["reviews"], list)
        or not isinstance(data["rules"], list)
    ):
        raise ValueError("Invalid audit format")

    reviews = [_decode_event(row, ClinicalAnomalyReviewEvent) for row in data["reviews"]]
    rules = [_decode_event(row, ClinicalAnomalyRule) for row in data["rules"]]
    return _AnomalyAudit(version=1, reviews=reviews, rules=rules)


def _decode_event[T: (ClinicalAnomalyReviewEvent, ClinicalAnomalyRule)](
    row: object, event_type: type[T]
) -> T:
    if (
        not isinstance(row, dict)
        or row.keys() != {field.name for field in fields(event_type)}
        or row["mode"] != "synthetic_demo"
        or row["synthetic"] is not True
        or type(row["contract_version"]) is not int
        or row["contract_version"] != 1
    ):
        raise ValueError("Invalid audit event")

    for key, value in row.items():
        if key in {"synthetic", "contract_version"} or (key == "note" and value is None):
            continue
        texts = value if key == "constraints" else [value]
        if not isinstance(texts, list) or not all(isinstance(item, str) for item in texts):
            raise ValueError("Invalid audit field")
        # A JSON string can contain escaped lone surrogates that cannot be served as UTF-8.
        for item in texts:
            item.encode("utf-8")
    if event_type is ClinicalAnomalyReviewEvent:
        states = get_args(ClinicalAnomalyReviewStatus)
        if (
            row["scope"] != "alert_group"
            or row["status"] not in states
            or row["previous_status"] not in states
        ):
            raise ValueError("Invalid review event")
    elif row["status"] not in get_args(ClinicalAnomalyRuleStatus):
        raise ValueError("Invalid rule event")
    return event_type(**row)


def _anomaly_detection(
    rules: list[SuppressionRule] | None = None,
) -> AnomalyDetectionResult:
    rows = [
        {
            "DESCR_SERVEI_SOLICITANT": service,
            "DESCR_PRESTACIO": prestation,
            "REALITZADOR_PRESTACIO": "Unidad sintética",
        }
        for service, prestation, count in (
            ("Servicio sintético A", "Prueba sintética X", 24),
            ("Servicio sintético B", "Prueba sintética X", 1),
            ("Servicio sintético A", "Prueba sintética Y", 49),
            ("Servicio sintético B", "Prueba sintética Y", 1),
            ("Servicio sintético B", "Prueba sintética Z", 2),
            (None, "Prueba sintética Q", 20),
        )
        for _ in range(count)
    ]
    return detect_anomalies(rows, suppression_rules=rules)


@cache
def _anomaly_baseline() -> AnomalyDetectionResult:
    return _anomaly_detection()


def _anomaly_pair(service: str | None, prestation: str | None) -> tuple[str | None, str | None]:
    return _normalize_value(service), _normalize_value(prestation)


def _anomaly_id(kind: str, service: str | None, prestation: str | None) -> str:
    key = json.dumps((kind, *_anomaly_pair(service, prestation)), ensure_ascii=False)
    return "sha256:" + hashlib.sha256(key.encode("utf-8")).hexdigest()


def _alert_id(alert: AnomalyAlert) -> str:
    return _anomaly_id(alert.alert_type, alert.service_label, alert.prestation_label)


def _require_alert(alert_id: str) -> None:
    if not any(_alert_id(alert) == alert_id for alert in _anomaly_baseline().alerts):
        raise UnknownDemoTarget


def _anomaly_result(audit: _AnomalyAudit) -> AnomalyDetectionResult:
    rules = [
        SuppressionRule(
            rule_id=rule.rule_id,
            alert_pattern={
                "alert_type": "unusual_pattern",
                "service_label": rule.requester_service,
                "prestation_label": rule.requested_prestation,
            },
            reason=rule.reason,
            reviewed_by=rule.reviewer,
            reviewed_at=rule.created_at,
        )
        for rule in audit.current_rules().values()
        if rule.status == "validated"
    ]
    return _anomaly_detection(rules) if rules else _anomaly_baseline()


def _anomaly_alert(
    alert: AnomalyAlert,
    combination: CombinationSummary | None,
    thresholds: ClinicalAnomalyThresholds,
    states: dict[str, ClinicalAnomalyReviewStatus],
) -> ClinicalAnomalyAlert:
    priority: ClinicalAnomalyPriority = "low"
    alert_type: Literal["unusual_pattern", "quality_incident"] = "quality_incident"
    reason = alert.description
    if combination is not None:
        alert_type = "unusual_pattern"
        share = combination.service_share_in_prestation
        base = combination.prestation_base
        priority = (
            "high"
            if base >= 2 * thresholds.min_n and share <= thresholds.share_threshold / 2
            else "medium"
        )
        reason = (
            f"Cuota {share:.1%} frente al umbral de {thresholds.share_threshold:.1%}. "
            f"Base de prestación de {base}."
        )
    alert_id = _alert_id(alert)
    return ClinicalAnomalyAlert(
        alert_id=alert_id,
        alert_type=alert_type,
        requester_service=alert.service_label,
        requested_prestation=alert.prestation_label,
        realizer_context=combination.realizer_context if combination else None,
        affected_count=alert.count,
        count_suppressed=False,
        prestation_base=combination.prestation_base if combination else None,
        service_share=combination.service_share_in_prestation if combination else None,
        evidence_sufficient=combination.is_sufficient_base if combination else False,
        priority=priority,
        reason=reason,
        review_status=states.get(alert_id, "pending"),
    )


def _anomaly_combination(
    combination: CombinationSummary, has_alert: bool
) -> ClinicalAnomalyCombination:
    return ClinicalAnomalyCombination(
        requester_service=combination.service_label,
        requested_prestation=combination.prestation_label,
        count=combination.count,
        joint_frequency=combination.joint_frequency,
        prestation_base=combination.prestation_base,
        service_share_in_prestation=combination.service_share_in_prestation,
        evidence_sufficient=combination.is_sufficient_base,
        has_alert=has_alert,
        realizer_context=combination.realizer_context,
    )
