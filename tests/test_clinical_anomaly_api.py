"""HTTP contract tests against the in-memory synthetic anomaly fixture."""

import pytest

pytest.importorskip("fastapi", reason="extra 'api' no instalado")

from fastapi.testclient import TestClient  # noqa: E402

from apps.api import app  # noqa: E402

BASE = "/api/admin/clinical-anomalies"
DEMO = {"contract_version": 1, "mode": "synthetic_demo", "synthetic": True}


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setenv("ANOMALY_DEMO_MODE", "1")
    monkeypatch.setenv("ANOMALY_REVIEW_STORE", str(tmp_path / "reviews.json"))
    return TestClient(app)


def test_demo_requires_explicit_enablement(client, monkeypatch):
    assert client.get(BASE + "/status").json() == {
        "enabled": True,
        "mode": "synthetic_demo",
        "synthetic": True,
    }
    monkeypatch.setenv("ANOMALY_DEMO_MODE", "true")
    assert client.get(BASE + "/status").json() == {
        "enabled": False,
        "mode": "disabled",
        "synthetic": False,
    }
    for path in ("", "/combinations", "/rules", "/reviews"):
        assert client.get(BASE + path).status_code == 404
    for path in ("/reviews", "/rules"):
        assert client.post(BASE + path, content=b"!" * 20_000).status_code == 404


def test_grouped_alerts_summary_filters_and_pages(client):
    response = client.get(BASE)
    assert response.status_code == 200
    body = response.json()
    assert all(body[key] == value for key, value in DEMO.items())
    assert body["thresholds"] == {"min_n": 20, "share_threshold": 0.05}
    assert body["summary"] == {
        "combinations_analyzed": 5,
        "alerts_generated": 3,
        "affected_requests": 22,
    }
    high, medium, quality = body["alerts"]
    assert [alert["priority"] for alert in body["alerts"]] == ["high", "medium", "low"]
    assert high["prestation_base"] == 50
    assert medium["affected_count"] == 1
    assert medium["prestation_base"] == 25
    assert medium["service_share"] == 0.04
    assert sum(medium["realizer_context"].values()) == 1
    assert quality["alert_type"] == "quality_incident"
    assert quality["requester_service"] is None
    assert quality["service_share"] is None
    page = client.get(
        BASE, params={"service": " servicio sintético b ", "offset": 1, "limit": 1}
    ).json()
    assert page["total"] == 2
    assert page["alerts"] == [medium]
    assert page["summary"] == body["summary"]
    response = client.get(
        BASE,
        params={"status": "pending", "priority": "medium", "prestation": "Prueba sintética X"},
    )
    assert response.json()["alerts"] == [medium]
    assert client.get(BASE, params={"status": "validated"}).json()["total"] == 0


def test_combinations_include_no_alert_and_insufficient_evidence(client):
    body = client.get(BASE + "/combinations").json()
    assert all(body[key] == value for key, value in DEMO.items())
    assert body["total"] == 5
    assert sum(pair["has_alert"] for pair in body["combinations"]) == 2
    assert body["combinations"][0]["service_share_in_prestation"] == 0.96
    response = client.get(BASE + "/combinations", params={"evidence_sufficient": "false"})
    assert response.json()["total"] == 1
    insufficient = response.json()["combinations"][0]
    assert insufficient["count"] == insufficient["prestation_base"] == 2
    assert insufficient["joint_frequency"] == pytest.approx(2 / 97)
    assert insufficient["evidence_sufficient"] is insufficient["has_alert"] is False
    assert insufficient["realizer_context"] is None


@pytest.mark.parametrize(
    "suffix",
    [
        "?priority=PRIVATE",
        "?status=PRIVATE",
        "?offset=-1",
        "?offset=100001",
        "?limit=0",
        "?limit=101",
        "?service=%20",
        "?dataset=PRIVATE",
        "/combinations?evidence_sufficient=yes",
        "/reviews?alert_id=PRIVATE",
    ],
)
def test_invalid_queries_are_generic(client, suffix):
    response = client.get(BASE + suffix)
    assert response.status_code == 422
    assert response.json() == {"detail": "Petición no válida."}


def test_strict_bodies_and_unknown_targets(client):
    alert_id = client.get(BASE).json()["alerts"][0]["alert_id"]
    review = {"alert_id": alert_id, "scope": "alert_group", "status": "pending", "reviewer": "demo"}
    rule = {
        "requester_service": "Servicio sintético B",
        "requested_prestation": "Prueba sintética Y",
        "status": "validated",
        "reviewer": "demo",
        "reason": "Caso sintético",
        "constraints": [],
    }
    for path, payload in (
        ("/reviews", {**review, "note": "x" * 501}),
        ("/reviews", {**review, "reviewer": " "}),
        ("/reviews", {**review, "status": True}),
        ("/reviews", {**review, "scope": "PRIVATE"}),
        ("/reviews", {**review, "file": "PRIVATE"}),
        ("/rules", {**rule, "constraints": ["demo"] * 9}),
        ("/rules", {**rule, "constraints": [1]}),
        ("/rules", {**rule, "reason": " "}),
        ("/rules", {**rule, "dataset": "PRIVATE"}),
    ):
        response = client.post(BASE + path, json=payload)
        assert response.status_code == 422
        assert response.json() == {"detail": "Petición no válida."}
    for content in (b'{"PRIVATE":', b"\xffPRIVATE"):
        response = client.post(
            BASE + "/reviews", content=content, headers={"content-type": "application/json"}
        )
        assert response.status_code == 422
        assert response.json() == {"detail": "Petición no válida."}
    unknown = "sha256:" + "0" * 64
    assert client.get(BASE + "/reviews", params={"alert_id": unknown}).status_code == 404
    assert client.post(BASE + "/reviews", json={**review, "alert_id": unknown}).status_code == 404
    assert client.post(BASE + "/rules", json={**rule, "requester_service": "X"}).status_code == 404
    assert client.post(BASE + "/rules", content=b"x" * 20_000).status_code == 413
