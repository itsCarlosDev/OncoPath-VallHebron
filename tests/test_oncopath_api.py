import pytest

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient

from apps.api import app

client = TestClient(app)


def test_oncopath_catalog_and_explorer_use_sample_source():
    catalog = client.get("/api/oncopath/catalog")
    assert catalog.status_code == 200 and len(catalog.json()["macros"]) == 6
    response = client.get("/api/oncopath/explore", params={"mode": "sample"})
    assert response.status_code == 200
    body = response.json()
    assert body["synthetic"] is True and body["next_steps"]
    assert all("examples" not in variant for variant in body["variants"])


def test_observed_transfer_persists_exact_sequence_and_keeps_base(monkeypatch, tmp_path):
    monkeypatch.setenv("HACK_PATHWAYS_DIR", str(tmp_path))
    response = client.post(
        "/api/pathways/drafts/from-observed",
        json={"source": "Fixture", "steps": ["Visita", "Prueba", "Visita"]},
    )
    assert response.status_code == 201, response.text
    data = response.json()
    base = data["base"]
    assert base["base"]["kind"] == "observed-sequence.v1"
    assert [activity["label"] for activity in base["activities"]] == ["Visita", "Prueba", "Visita"]
    url = f"/api/pathways/drafts/{data['draft']['id']}"
    assert client.get(url).json()["working"] == base
    assert client.get(f"{url}/simulation").json()["proposal"]["days"] is None
    result = client.post(
        f"{url}/operations",
        json={
            "expected_revision": 0,
            "operation": {
                "op": "update_activity",
                "id": "observed-2",
                "changes": {"label": "Prueba modificada"},
            },
        },
    )
    assert result.status_code == 200
    reloaded = client.get(url).json()
    assert reloaded["base"] == base
    assert reloaded["working"]["activities"][1]["label"] == "Prueba modificada"


def test_compare_with_explicit_synthetic_reference():
    result = client.post(
        "/api/pathways/compare-observed?source=sample-linear",
        json={"source": "Fixture", "steps": ["Visita", "Otra prestación"]},
    )
    assert result.status_code == 200
    assert result.json()["matched"] == ["Visita"]
    assert result.json()["observed_only"] == ["Otra prestación"]


def test_reference_comparison_distinguishes_direction_and_repeated_steps():
    result = client.post(
        "/api/pathways/compare-observed?source=sample-linear",
        json={"source": "Fixture", "steps": ["Visita", "Prueba", "Visita", "Prueba"]},
    )
    assert result.status_code == 200
    transitions = result.json()["observed_transitions"]
    assert [edge["in_reference"] for edge in transitions] == [True, False, True]


def test_oncopath_reuses_the_staging_cohort():
    params = {"mode": "sample", "cohort": "staging", "until_june": "true"}
    actual = client.get("/api/oncopath/explore", params=params)
    expected = client.get("/api/patients/variants", params=params)
    assert actual.status_code == expected.status_code == 200
    assert actual.json()["filters"] == {
        "cohort": "staging",
        "until_june": True,
        "modalities": [],
    }
    assert (
        actual.json()["denominator"]["cohort_patients"]
        == expected.json()["denominator"]["patients"]
    )
    assert client.get("/api/oncopath/explore?mode=sample&until_june=true").status_code == 422


def test_bottlenecks_endpoint_has_no_patient_examples():
    response = client.get("/api/oncopath/bottlenecks?mode=sample&top=2")
    assert response.status_code == 200
    body = response.json()
    assert set(body["rankings"]) == {"wait", "gap"}
    assert all(len(rows) <= 2 for rows in body["rankings"].values())
    assert all(
        "nhc" not in row and "examples" not in row
        for rows in body["rankings"].values()
        for row in rows
    )
    invalid = client.get("/api/oncopath/bottlenecks?start=2025-07-01&end=2025-06-01")
    assert invalid.status_code == 422


def test_insights_rejects_partial_or_reversed_periods():
    assert client.get("/api/oncopath/insights?start=2025-01-01").status_code == 422
    assert client.get("/api/oncopath/insights?start=2025-02-01&end=2025-01-01").status_code == 422
