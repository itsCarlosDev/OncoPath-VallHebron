"""Explorador de pacientes y recorrido asistencial sobre el fixture sintético de prestaciones."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi", reason="extra 'api' no instalado")

from fastapi.testclient import TestClient  # noqa: E402

from apps.api import app  # noqa: E402
from hackcore.patients import comparison as comparison_module  # noqa: E402
from hackcore.patients import journeys  # noqa: E402

client = TestClient(app)
SAMPLE = {"mode": "sample"}
# NHC sintéticos del fixture (sha256 de «sintetic-A»…): no corresponden a nadie.
A = "5C8BC443D5C60DC1A34D561B4995AE56A99ECB06238EE36E4D3FD48F39C335D5"
B = "4044A5BDE8B0E0FCA2FAF54A5C03D010E712C388799628749A49A01C85517070"
C = "D724A5DFD9B74EC6741DF3F2B4A81D672D5DDBCE45BD9409D1107E579FA9B50D"


def get(url, **params):
    return client.get(url, params={**SAMPLE, **params})


def test_facets_report_real_values_from_the_file():
    body = get("/api/patients/facets").json()
    assert body["synthetic"] is True
    assert body["totals"]["patients"] == 4 and body["totals"]["activities"] == 12
    assert body["totals"]["undated_activities"] == 1
    assert {t["value"] for t in body["types"]} == {
        "ADMINIST.", "LABORATOR", "PROVES", "RADIOLOG.", "PROCED IQ", "INFERMERI"
    }  # fmt: skip
    codes = {d["code"]: d for d in body["diagnoses"]}
    assert codes["C18"]["group"] is True and codes["C18"]["patients"] == 3
    assert codes["C18.7"]["label"] == "Neoplasia maligna, colon sigmoide"
    assert body["quality"]["rows_repaired"] == 0


def test_list_paginates_sorts_and_filters_on_the_server():
    body = get("/api/patients", sort="n_activities", sort_dir="desc", limit=2).json()
    assert body["total"] == 4 and len(body["patients"]) == 2
    assert [p["nhc"] for p in body["patients"]] == [A, C]
    page2 = get("/api/patients", sort="n_activities", sort_dir="desc", limit=2, offset=2).json()
    assert [p["n_activities"] for p in page2["patients"]] == [2, 1]

    assert get("/api/patients", search="5c8b").json()["total"] == 1  # sin distinguir mayúsculas
    assert get("/api/patients", activity_type="PROCED IQ").json()["patients"][0]["nhc"] == B
    assert get("/api/patients", service="Servei B").json()["total"] == 2
    assert get("/api/patients", diagnosis="C18").json()["total"] == 3
    assert get("/api/patients", diagnosis="C18.9").json()["total"] == 1
    assert get("/api/patients", diagnosis="C20").json()["patients"][0]["nhc"] == C
    ranged = get("/api/patients", date_from="2025-01-01", date_to="2025-03-01").json()
    assert [p["nhc"] for p in ranged["patients"]] == [C]
    assert get("/api/patients", min_activities=3).json()["total"] == 2


def test_list_rejects_invalid_input_without_sql():
    assert get("/api/patients", search="x'; DROP TABLE act;--").status_code == 422
    assert get("/api/patients", sort="nhc; DROP").status_code == 422
    assert get("/api/patients", limit=1000).status_code == 422
    assert get("/api/patients", diagnosis="cancer").status_code == 422
    assert get("/api/patients", date_from="2025-02-01", date_to="2025-01-01").status_code == 422


def test_journey_is_chronological_with_intervals_and_ties():
    body = get(f"/api/patients/{A.lower()}").json()
    s = body["summary"]
    assert body["nhc"] == A
    assert s["n_activities"] == 6 and s["n_undated"] == 1 and s["n_episodes"] == 2
    acts = body["activities"]
    assert [a["performed_at"] for a in acts] == sorted(a["performed_at"] for a in acts)
    assert [a["description"] for a in acts] == [
        "Primera visita", "Analitica sintetica", "Marcador sintetic",
        "Prova endoscopica sintetica", "Visita successiva",
    ]  # fmt: skip
    assert acts[0]["gap_seconds"] is None
    assert acts[1]["gap_seconds"] == (5 * 24 + 22) * 3600 + 45 * 60  # 02/01 09:30 -> 08/01 08:15
    assert acts[2]["gap_seconds"] == 0  # misma hora: empate resuelto por orden de fila
    assert acts[-1]["since_start_seconds"] == 17 * 86400 + 30 * 60
    assert acts[0]["wait_seconds"] == 30 * 60
    assert acts[3]["ordered_at"] is None and acts[3]["wait_seconds"] is None
    assert acts[0]["code"] == "AD001" and acts[0]["type"] == "ADMINIST."  # tal cual del fichero
    assert [u["description"] for u in body["undated"]] == ["Imatge sintetica"]
    assert s["first_at"] == "2024-01-02T09:30:00" and s["last_at"] == "2024-01-19T10:00:00"
    assert s["duration_days"] == 17.0
    assert body["truncated"] is False


def test_journey_unknown_or_invalid_patient():
    assert get("/api/patients/" + "0" * 64).status_code == 404
    assert get("/api/patients/not-hex").status_code == 422


def test_custom_source_and_broken_records_are_repaired(tmp_path, monkeypatch):
    src = journeys.SAMPLE_FILE.read_text(encoding="utf-8").splitlines()
    head, first = src[0], src[1]
    cut = first.index("Primera") + 4  # salto de línea sin comillas dentro de un campo
    broken = "\r\n".join([head, first[:cut], first[cut:], *src[2:]]) + "\r\n"
    path = tmp_path / "prest.csv"
    path.write_text(broken, encoding="utf-8", newline="")
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", str(path))
    journeys.clear_cache()
    try:
        body = client.get("/api/patients/facets").json()
        assert body["synthetic"] is False
        assert body["totals"]["activities"] == 12 and body["totals"]["patients"] == 4
        assert body["quality"]["rows_repaired"] == 1
        acts = client.get(f"/api/patients/{A}").json()["activities"]
        assert acts[0]["description"] == "Primera visita"
    finally:
        journeys.clear_cache()


def test_rows_without_a_valid_patient_code_are_excluded(tmp_path, monkeypatch):
    # Trozo de registro partido y relleno con «;»: su NHC es texto, no un código.
    src = journeys.SAMPLE_FILE.read_text(encoding="utf-8").rstrip("\r\n")
    fragment = "ia maligna, colon ascendent" + ";" * 19
    path = tmp_path / "prest.csv"
    path.write_text(src + "\r\n" + fragment + "\r\n", encoding="utf-8", newline="")
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", str(path))
    journeys.clear_cache()
    try:
        body = client.get("/api/patients/facets").json()
        assert body["totals"]["patients"] == 4 and body["totals"]["activities"] == 12
        assert body["quality"]["rows_invalid_patient"] == 1
    finally:
        journeys.clear_cache()


def test_missing_source_is_a_clear_error(tmp_path, monkeypatch):
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", str(tmp_path / "no.csv"))
    response = client.get("/api/patients/facets")
    assert response.status_code == 404
    assert str(tmp_path) not in response.json()["detail"]


def test_comparison_uses_the_journey_engine_and_stays_conservative():
    body = get(f"/api/patients/{A}/comparison").json()
    assert body["synthetic"] is True and body["nhc"] == A
    comparison = body["comparison"]
    assert comparison["contract"] == "journey-comparison.v1"
    assert comparison["scenario"] == {"value": None, "source": "not_established"}
    # el fixture sintético no contiene la vía real: nunca se concluye "no registrada" con poca base
    assert all(a["status"] != "unrecorded_activity" for a in comparison["activities"]) or (
        comparison["comparison_status"] == "compared"
    )
    assert get(f"/api/patients/{A}/comparison", scenario=3).json()["comparison"]["scenario"] == {
        "value": 3,
        "source": "user_supplied",
    }


def test_comparison_rejects_bad_input_and_unknown_patients():
    assert get("/api/patients/ZZZ/comparison").status_code == 422
    assert get(f"/api/patients/{A}/comparison", scenario=9).status_code == 422
    assert get("/api/patients/" + "0" * 64 + "/comparison").status_code == 404


def test_comparison_without_local_reference_graph_is_a_clear_404(tmp_path, monkeypatch):
    path = tmp_path / "prest.csv"
    path.write_text(journeys.SAMPLE_FILE.read_text(encoding="utf-8"), encoding="utf-8")
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", str(path))
    monkeypatch.delenv("HACK_REFERENCE_GRAPH", raising=False)
    journeys.clear_cache()
    comparison_module.clear_cache()
    try:
        response = client.get(f"/api/patients/{A}/comparison")
        assert response.status_code == 404 and "HACK_REFERENCE_GRAPH" in response.json()["detail"]
    finally:
        journeys.clear_cache()


def test_time_of_day_is_only_shown_when_the_source_has_it(tmp_path, monkeypatch):
    head = (
        "NHC;EPISODI;NUM_PRESTACIO;DATA_HORA_ORDRE_CLINICA;DATA_HORA_PRESTACIO;"
        "TIPUS_PRESTACIO;DESCR_PRESTACIO"
    )
    rows = [
        "AB12;E1;N1;;2025-03-01;PROVES;Prova",  # solo fecha
        "AB12;E1;N2;;2025-03-05 10:30:00.000;PROVES;Prova",  # con hora
        "AB12;E1;N3;;2025-03-06 08:00:00.000;PROVES;Prova",
        "AB12;E1;N4;;;PROVES;Prova",  # sin fecha
    ]
    path = tmp_path / "t.csv"
    path.write_text("\n".join([head, *rows]) + "\n", encoding="utf-8")
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", str(path))
    journeys.clear_cache()
    try:
        body = client.get("/api/patients/AB12").json()
        a = body["activities"]
        assert [x["time_known"] for x in a] == [False, True, True]
        assert [x["gap_exact"] for x in a] == [None, False, True]  # el 1.º intervalo no es exacto
        assert body["undated"][0]["time_known"] is False and body["undated"][0]["gap_exact"] is None
        assert a[0]["performed_at"].startswith("2025-03-01")  # la fecha se conserva
    finally:
        journeys.clear_cache()
