"""Editor TO-BE (issue #4): API de borradores, operaciones, versiones y solo lectura del AS-IS."""

from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path

import pytest

pytest.importorskip("fastapi", reason="extra 'api' no instalado")

from fastapi.testclient import TestClient  # noqa: E402

from apps.api import app  # noqa: E402
from hackcore.pathways import (
    fingerprint,  # noqa: E402
    store,  # noqa: E402
)
from hackcore.pathways.sample import sample_reference  # noqa: E402

client = TestClient(app)
BASE = "/api/pathways"
FIXTURES = Path(__file__).parent / "fixtures"
PATIENTS = FIXTURES / "patients" / "prestacions_sintetic.csv"


@pytest.fixture(autouse=True)
def pathways_dir(tmp_path, monkeypatch):
    work = tmp_path / "pathways"
    work.mkdir()
    monkeypatch.setenv("HACK_PATHWAYS_DIR", str(work))
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.delenv("HACK_PATIENTS_SOURCE", raising=False)
    monkeypatch.delenv("HACK_REFERENCE_GRAPH", raising=False)
    return work


def post_op(draft, revision, **operation):
    return client.post(
        f"{BASE}/drafts/{draft}/operations",
        json={"operation": operation, "expected_revision": revision},
    )


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def edges(view):
    return [(t["source"], t["target"]) for t in view["working"]["transitions"]]


def test_unconfigured_store_is_reported_and_blocks_drafts(monkeypatch):
    monkeypatch.delenv("HACK_PATHWAYS_DIR")
    assert client.get(f"{BASE}/status").json()["configured"] is False
    assert client.post(f"{BASE}/drafts", json={}).status_code == 404


def test_full_acceptance_flow_with_save_and_reload(pathways_dir):
    patients_before = sha(PATIENTS)
    reference_before = client.get(f"{BASE}/reference").json()
    assert reference_before["fingerprint"] == fingerprint(reference_before["proposal"])

    created = client.post(f"{BASE}/drafts", json={"source": "sample-linear", "name": "Demo"})
    assert created.status_code == 201
    view = created.json()
    draft, rev = view["draft"]["id"], view["draft"]["revision"]
    assert view["order"] == ["visita", "prueba", "resultado"] and view["validation"]["valid"]
    assert view["base"] == view["working"] == reference_before["proposal"]

    # Visita -> Prueba -> Resultado  =>  Prueba -> Visita -> Resultado (cambian las aristas)
    r = post_op(draft, rev, op="move_activity", id="prueba", before="visita")
    assert r.status_code == 200
    view = r.json()
    rev = view["draft"]["revision"]
    assert view["order"] == ["prueba", "visita", "resultado"] and view["working"]["starts"] == [
        "prueba"
    ]
    assert set(edges(view)) == {("prueba", "visita"), ("visita", "resultado")}

    # Eliminar Prueba => Visita -> Resultado
    view = post_op(draft, rev, op="remove_activity", id="prueba").json()
    rev = view["draft"]["revision"]
    assert view["order"] == ["visita", "resultado"] and edges(view) == [("visita", "resultado")]

    # Insertar una prestación y modificar otra
    view = post_op(
        draft,
        rev,
        op="insert_activity",
        activity={"id": "valoracion", "label": "Valoración"},
        after="visita",
    ).json()
    rev = view["draft"]["revision"]
    assert view["order"] == ["visita", "valoracion", "resultado"]
    view = post_op(
        draft, rev, op="update_activity", id="resultado", changes={"label": "Resultado informado"}
    ).json()
    rev = view["draft"]["revision"]
    # Cambiar un intervalo objetivo en días, con unidad explícita
    view = post_op(
        draft,
        rev,
        op="set_transition",
        source="visita",
        target="valoracion",
        changes={"planned_interval": {"value": 10, "unit": "days"}},
    ).json()
    rev = view["draft"]["revision"]
    edge = next(t for t in view["working"]["transitions"] if t["source"] == "visita")
    assert edge["planned_interval"] == {"value": 10, "unit": "days"}

    # Una reconexión ambigua se rechaza y no cambia nada
    view = post_op(draft, rev, op="add_transition", source="visita", target="resultado").json()
    rev = view["draft"]["revision"]
    ambiguous = post_op(
        draft, rev, op="insert_activity", activity={"id": "x", "label": "X"}, after="visita"
    )
    assert (
        ambiguous.status_code == 422
        and ambiguous.json()["detail"]["code"] == "ambiguous_reconnection"
    )
    assert client.get(f"{BASE}/drafts/{draft}").json()["draft"]["revision"] == rev
    view = post_op(draft, rev, op="remove_transition", source="visita", target="resultado").json()
    rev = view["draft"]["revision"]

    # Guardar y recargar conservando los cambios
    saved = client.post(
        f"{BASE}/drafts/{draft}/versions", json={"note": "v1", "expected_revision": rev}
    )
    assert saved.status_code == 201 and saved.json()["version"] == 1
    working_before = view["working"]
    reloaded = client.get(f"{BASE}/drafts/{draft}").json()
    assert reloaded["working"] == working_before and reloaded["versions"][0]["note"] == "v1"
    stored = client.get(f"{BASE}/drafts/{draft}/versions/1").json()
    assert stored["proposal"] == working_before and stored["fingerprint"] == fingerprint(
        working_before
    )
    # recarga "en frío": se lee del disco, no de memoria
    assert store.load_draft(draft)["working"] == working_before

    # Restaurar la versión tras seguir editando
    rev = client.get(f"{BASE}/drafts/{draft}").json()["draft"]["revision"]
    post_op(draft, rev, op="remove_activity", id="valoracion")
    rev = client.get(f"{BASE}/drafts/{draft}").json()["draft"]["revision"]
    restored = client.post(
        f"{BASE}/drafts/{draft}/restore", json={"version": 1, "expected_revision": rev}
    ).json()
    assert restored["working"] == working_before

    # AS-IS (registros de pacientes) y referencia original no cambian
    assert sha(PATIENTS) == patients_before
    assert client.get(f"{BASE}/reference").json() == reference_before
    assert client.get(f"{BASE}/drafts/{draft}").json()["base"] == reference_before["proposal"]
    assert sample_reference() == sample_reference()  # el origen sintético es estable


def test_errors_are_coded_and_concurrency_is_optimistic():
    view = client.post(f"{BASE}/drafts", json={}).json()
    draft = view["draft"]["id"]
    assert (
        post_op(draft, 0, op="update_activity", id="prueba", changes={"label": "P"}).status_code
        == 200
    )
    stale = post_op(draft, 0, op="update_activity", id="prueba", changes={"label": "Q"})
    assert stale.status_code == 409 and stale.json()["detail"]["code"] == "revision_conflict"
    unit = post_op(
        draft,
        1,
        op="set_transition",
        source="visita",
        target="prueba",
        changes={"planned_interval": {"value": 3, "unit": "años"}},
    )
    assert unit.status_code == 422 and unit.json()["detail"]["code"] == "invalid_unit"
    assert post_op(draft, 1, op="teleport").json()["detail"]["code"] == "invalid_operation"
    assert client.get(f"{BASE}/drafts/d-000000000000").status_code == 404
    assert client.get(f"{BASE}/drafts/xx").status_code == 422
    assert (
        client.post(
            f"{BASE}/drafts/{draft}/operations", json={"operation": {}, "extra": 1}
        ).status_code
        == 422
    )
    broken = post_op(draft, 1, op="remove_transition", source="visita", target="prueba").json()
    assert broken["validation"]["valid"] is False
    assert (
        client.post(f"{BASE}/drafts/{draft}/versions", json={"note": "x"}).status_code == 422
    )  # revisión obligatoria
    refused = client.post(
        f"{BASE}/drafts/{draft}/versions", json={"note": "no", "expected_revision": 2}
    )
    assert refused.status_code == 422 and refused.json()["detail"]["code"] == "version_not_valid"
    assert client.get(f"{BASE}/drafts/{draft}/versions/3").status_code == 404


def test_asis_is_read_only_and_reports_observed_counts_without_inventing(monkeypatch):
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", str(PATIENTS))
    monkeypatch.setenv(
        "HACK_REFERENCE_GRAPH", str(FIXTURES / "patient_journeys" / "reference_graph.xml")
    )
    before = sha(PATIENTS)
    body = client.get(f"{BASE}/asis", params={"source": "reference"}).json()
    assert body["schema"] == "asis-observed.v1" and body["min_cell"] == 5
    assert all(n["patients_observed"] is None or n["patients_observed"] >= 5 for n in body["nodes"])
    assert body["patients_total"] >= body["patients_compared"] >= 0
    assert sha(PATIENTS) == before


def test_drafts_from_the_local_reference_graph_keep_it_read_only(monkeypatch):
    graph = FIXTURES / "patient_journeys" / "reference_graph.xml"
    monkeypatch.setenv("HACK_REFERENCE_GRAPH", str(graph))
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", str(PATIENTS))
    before = sha(graph)
    view = client.post(f"{BASE}/drafts", json={"source": "reference"})
    assert view.status_code == 201 and view.json()["working"]["activities"]
    assert sha(graph) == before
    listed = client.get(f"{BASE}/drafts").json()
    assert len(listed) == 1 and json.dumps(listed)


def test_python_and_typescript_contracts_agree():
    ts = (Path(__file__).resolve().parents[1] / "web/src/lib/pathwaysApi.ts").read_text()
    from hackcore.pathways import ACTIVITY_KINDS, ERROR_CODES, PROPOSAL_SCHEMA, UNITS

    assert f"'{PROPOSAL_SCHEMA}'" in ts
    for name, values in (("UNITS", UNITS), ("ACTIVITY_KINDS", ACTIVITY_KINDS)):
        block = ts.split(f"export const {name}")[1].split("]")[0]
        assert [v for v in values if f"'{v}'" not in block] == [], name
    messages = ts.split("export const ERROR_TEXT")[1].split("} as const")[0]
    assert [c for c in ERROR_CODES if f"{c}:" not in messages] == []
    assert copy.deepcopy(ERROR_CODES)


# --- diagnóstico de la creación de borradores (VH-UX-FINAL) --------------------------------------


def code_of(response) -> str:
    return response.json()["detail"]["code"]


def test_missing_store_is_not_confused_with_a_missing_reference(monkeypatch):
    monkeypatch.delenv("HACK_PATHWAYS_DIR")
    for response in (
        client.post(f"{BASE}/drafts", json={"source": "sample-linear"}),
        client.post(f"{BASE}/drafts/from-observed", json={"source": "demo", "steps": ["A", "B"]}),
    ):
        assert response.status_code == 404 and code_of(response) == "store_unavailable"
    assert client.get(f"{BASE}/status").json()["configured"] is False


def test_missing_reference_with_a_working_store(monkeypatch):
    # Una fuente no sintética exige HACK_REFERENCE_GRAPH; el almacén sí está configurado.
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", str(PATIENTS))
    status = client.get(f"{BASE}/status").json()
    assert status["configured"] is True and status["reference_available"] is False
    response = client.post(f"{BASE}/drafts", json={"source": "reference"})
    assert response.status_code == 404 and code_of(response) == "reference_unavailable"
    assert client.get(f"{BASE}/drafts").json() == []
    assert client.post(f"{BASE}/drafts", json={"source": "sample-linear"}).status_code == 201


def test_status_reports_the_synthetic_reference_as_available():
    status = client.get(f"{BASE}/status").json()
    assert status["configured"] is True and status["reference_available"] is True


def test_a_malformed_reference_file_does_not_break_the_editor(monkeypatch, tmp_path):
    broken = tmp_path / "roto.xml"
    broken.write_text("<mxfile><diagram>", encoding="utf-8")
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", str(PATIENTS))
    monkeypatch.setenv("HACK_REFERENCE_GRAPH", str(broken))
    status = client.get(f"{BASE}/status")
    assert status.status_code == 200 and status.json()["reference_available"] is False
    response = client.post(f"{BASE}/drafts", json={"source": "reference"})
    assert response.status_code == 404 and code_of(response) == "reference_unavailable"
    assert client.post(f"{BASE}/drafts", json={"source": "sample-linear"}).status_code == 201


def test_status_never_fails_because_of_the_reference_probe(monkeypatch):
    # Una carpeta de importación dentro de un repositorio lanza un error que no es de la referencia.
    monkeypatch.setenv("HACK_INGESTION_DIR", str(FIXTURES))
    status = client.get(f"{BASE}/status")
    assert status.status_code == 200
    assert status.json()["configured"] is True and status.json()["reference_available"] is False
    assert client.get(f"{BASE}/drafts").status_code == 200


def test_status_reports_whether_the_private_explorer_is_configured(monkeypatch):
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setattr("hackcore.pathways.explorer_page.load_dotenv", lambda *a, **k: None)
    monkeypatch.delenv("HACK_PATHWAY_EXPLORER_HTML", raising=False)
    assert client.get("/api/pathways/status").json()["explorer_configured"] is False
    monkeypatch.setenv("HACK_PATHWAY_EXPLORER_HTML", "explorador.html")
    assert client.get("/api/pathways/status").json()["explorer_configured"] is True
