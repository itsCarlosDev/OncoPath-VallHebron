"""Audit persistence and rule suppression using synthetic data and tmp_path."""

import importlib
import json
import os
import stat
from concurrent.futures import ThreadPoolExecutor

import pytest

pytest.importorskip("fastapi", reason="extra 'api' no instalado")

from fastapi.testclient import TestClient  # noqa: E402

from apps import api  # noqa: E402
from hackcore import clinical_anomaly_review  # noqa: E402

BASE = "/api/admin/clinical-anomalies"


@pytest.fixture
def store(monkeypatch, tmp_path):
    path = tmp_path / "reviews.json"
    monkeypatch.setenv("ANOMALY_DEMO_MODE", "1")
    monkeypatch.setenv("ANOMALY_REVIEW_STORE", str(path))
    return path


def _review_input(client):
    alert = client.get(BASE).json()["alerts"][0]
    return alert, {
        "alert_id": alert["alert_id"],
        "scope": "alert_group",
        "reviewer": "demo",
    }


def _post(client, path, payload):
    response = client.post(BASE + path, json=payload)
    assert response.status_code == 200, response.text
    assert response.json()["synthetic"] is True
    return response.json()


def test_review_audit_survives_app_recreation_and_keeps_repeated_decisions(store):
    client = TestClient(api.app)
    alert, review = _review_input(client)
    events = [
        _post(client, "/reviews", {**review, "status": status})
        for status in ("needs_context", "confirmed_anomaly", "validated", "validated", "pending")
    ]
    assert [e["previous_status"] for e in events] == [
        "pending",
        "needs_context",
        "confirmed_anomaly",
        "validated",
        "validated",
    ]
    assert len({e["event_id"] for e in events}) == 5
    assert client.get(BASE + "/rules").json()["rules"] == []
    assert client.get(BASE).json()["alerts"][0] == alert
    assert json.loads(store.read_text(encoding="utf-8"))["reviews"] == events

    restarted = TestClient(importlib.reload(api).app)
    assert (
        restarted.get(BASE + "/reviews", params={"alert_id": alert["alert_id"]}).json()["events"]
        == events
    )
    assert restarted.get(BASE).json()["alerts"][0] == alert
    if os.name == "posix":
        assert stat.S_IMODE(store.stat().st_mode) == 0o600
        assert stat.S_IMODE(store.with_suffix(".json.lock").stat().st_mode) == 0o600


def test_only_current_validated_general_rule_suppresses_matching_alert(store):
    client = TestClient(api.app)
    alert, review = _review_input(client)
    _post(client, "/reviews", {**review, "status": "validated"})
    visible = client.get(BASE, params={"status": "validated"}).json()["alerts"]
    assert [item["alert_id"] for item in visible] == [alert["alert_id"]]
    assert client.get(BASE + "/rules").json()["rules"] == []
    rule = {
        "requester_service": alert["requester_service"].upper(),
        "requested_prestation": alert["requested_prestation"],
        "reviewer": "demo",
        "reason": "Excepción sintética",
        "constraints": ["Texto de contexto"],
    }
    first = _post(client, "/rules", {**rule, "status": "requires_review"})
    assert client.get(BASE).json()["total"] == 3
    approved = _post(client, "/rules", {**rule, "status": "validated"})
    assert approved["rule_id"] == first["rule_id"]
    restarted = TestClient(importlib.reload(api).app)
    assert restarted.get(BASE + "/rules").json()["rules"] == [approved]
    listing = restarted.get(BASE).json()
    assert listing["total"] == listing["summary"]["alerts_generated"] == 2
    assert listing["summary"]["affected_requests"] == 21
    combination = restarted.get(
        BASE + "/combinations",
        params={"service": rule["requester_service"], "prestation": rule["requested_prestation"]},
    ).json()["combinations"][0]
    assert combination["has_alert"] is False
    assert combination["count"] == 1
    assert (
        restarted.get(BASE + "/reviews", params={"alert_id": alert["alert_id"]}).json()["events"][
            0
        ]["status"]
        == "validated"
    )
    restricted = _post(restarted, "/rules", {**rule, "status": "restricted"})
    assert restarted.get(BASE, params={"status": "validated"}).json()["total"] == 1
    context = _post(restarted, "/rules", {**rule, "status": "needs_context"})
    assert restarted.get(BASE, params={"status": "validated"}).json()["total"] == 1
    assert json.loads(store.read_text(encoding="utf-8"))["rules"] == [
        first,
        approved,
        restricted,
        context,
    ]


def test_concurrent_reviews_preserve_all_events(store):
    client = TestClient(api.app)
    alert, review = _review_input(client)

    def write(index):
        status = "validated" if index % 2 else "needs_context"
        return _post(TestClient(api.app), "/reviews", {**review, "status": status})

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(write, range(12)))
    events = client.get(BASE + "/reviews", params={"alert_id": alert["alert_id"]}).json()["events"]
    assert len(events) == 12
    assert {e["event_id"] for e in events} == {e["event_id"] for e in results}
    assert [e["previous_status"] for e in events] == ["pending"] + [
        e["status"] for e in events[:-1]
    ]


def test_failed_replace_keeps_committed_events_and_cleans_temporary_file(store, monkeypatch):
    client = TestClient(api.app)
    _, review = _review_input(client)
    _post(client, "/reviews", {**review, "status": "validated"})
    original = store.read_bytes()
    original_files = set(store.parent.iterdir())

    def fail_replace(*args):
        raise OSError(f"private failure: {store}")

    with monkeypatch.context() as patch:
        patch.setattr(clinical_anomaly_review.os, "replace", fail_replace)
        response = client.post(BASE + "/reviews", json={**review, "status": "pending"})
    assert response.status_code == 500
    assert response.json() == {"detail": "Almacén de revisión no disponible."}
    assert store.read_bytes() == original
    assert set(store.parent.iterdir()) == original_files
    assert client.get(BASE, params={"status": "validated"}).json()["total"] == 1


def test_corrupt_store_or_unsafe_path_fails_without_echo(store, monkeypatch):
    client = TestClient(api.app)
    marker = "PRIVATE-STORE-MARKER"
    store.write_text(marker)
    assert client.get(BASE + "/rules").status_code == 500
    assert marker not in client.get(BASE).text
    repo = store.parent / "repo"
    repo.mkdir()
    (repo / ".git").touch()
    for path in ("relative.json", str(repo / "reviews.json"), str(store.with_suffix(".txt"))):
        monkeypatch.setenv("ANOMALY_REVIEW_STORE", path)
        response = client.get(BASE)
        assert response.status_code == 500
        assert path not in response.text
    assert store.read_text(encoding="utf-8") == marker
