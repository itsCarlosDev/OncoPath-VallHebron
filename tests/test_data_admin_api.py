"""Administración de datos y fuente procesada común, de extremo a extremo con datos sintéticos."""

from __future__ import annotations

import io
from pathlib import Path

import pytest

pytest.importorskip("fastapi", reason="extra 'api' no instalado")
openpyxl = pytest.importorskip("openpyxl", reason="extra 'excel' no instalado")

from fastapi.testclient import TestClient  # noqa: E402
from openpyxl.styles import PatternFill  # noqa: E402

from apps.api import app  # noqa: E402
from hackcore.patients import comparison as comparison_module  # noqa: E402
from hackcore.patients import journeys  # noqa: E402

client = TestClient(app)
SAMPLE = Path(__file__).parent / "fixtures" / "patients" / "prestacions_sintetic.csv"
BASE = "/api/admin/ingestion"
HEAD = ("NHC", "DESCR_PRESTACIO", "DESCR_UT_GESTORA", "DESCR_SERVEI_SOLICITANT")


@pytest.fixture(autouse=True)
def workdir(tmp_path, monkeypatch):
    work = tmp_path / "work"
    work.mkdir()
    monkeypatch.setenv("HACK_INGESTION_DIR", str(work))
    monkeypatch.delenv("HACK_PATIENTS_SOURCE", raising=False)
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    journeys.clear_cache()
    comparison_module.clear_cache()
    yield work
    journeys.clear_cache()
    comparison_module.clear_cache()


def _csv_groups():
    import csv

    with SAMPLE.open(encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.DictReader(fh, delimiter=";"))
    return sorted(
        {(r["DESCR_PRESTACIO"], r["DESCR_UT_GESTORA"], r["DESCR_SERVEI_SOLICITANT"]) for r in rows}
    )


def _excel(colors) -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(list(HEAD))
    for (desc, ut, srv), color in zip(_csv_groups(), colors, strict=False):
        ws.append(["x", desc, ut, srv])
        if color:
            ws.cell(row=ws.max_row, column=2).fill = PatternFill("solid", fgColor=color)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


GREEN, RED, YELLOW = "FF00B050", "FFFF0000", "FFFFFF00"


def _confirm(record):
    return client.post(
        f"{BASE}/imports/{record['import_id']}/confirm",
        json={"preview_token": record["preview_token"]},
    )


def test_unconfigured_is_reported_not_crashing(monkeypatch):
    monkeypatch.delenv("HACK_INGESTION_DIR")
    assert client.get(f"{BASE}/status").json() == {
        "configured": False,
        "imports": [],
        "rules": None,
    }
    assert client.get(f"{BASE}/rules").status_code == 404


def test_full_flow_excel_preview_edit_confirm_import_and_shared_source():
    groups = _csv_groups()
    assert len(groups) >= 3
    colors = [GREEN, RED, YELLOW] + [GREEN] * (len(groups) - 3)
    up = client.post(f"{BASE}/excel?name=rev.xlsx", content=_excel(colors)).json()
    assert up["rows_by_color"]["ROJO"] == 1 and up["rows_by_color"]["AMARILLO"] == 1
    assert up["rules_by_decision"]["exclude"] == 1 and up["rules_by_decision"]["review"] == 1
    sha = up["sha256"]
    red = next(g for g in up["groups"] if g["decision"] == "exclude")
    assert (
        client.put(
            f"{BASE}/excel/{sha}/decision", json={"key": red["key"], "decision": "keep"}
        ).json()["edited"]
        == 1
    )
    assert (
        client.put(
            f"{BASE}/excel/{sha}/decision", json={"key": '["zz"]', "decision": "keep"}
        ).status_code
        == 422
    )
    assert (
        client.put(
            f"{BASE}/excel/{sha}/decision", json={"key": red["key"], "decision": "x"}
        ).status_code
        == 422
    )
    version = client.post(f"{BASE}/excel/{sha}/confirm", json={"note": "sintético"}).json()
    assert (
        version["version"] == 1 and version["rules_by_decision"]["exclude"] == 0
    )  # editada a keep
    # excluye de verdad otra combinación (segunda versión) y vuelve a confirmar
    up2 = client.post(f"{BASE}/excel", content=_excel([RED] + [GREEN] * (len(groups) - 1))).json()
    first_group = next(g for g in up2["groups"] if g["decision"] == "exclude")
    assert (
        client.put(
            f"{BASE}/excel/{up2['sha256']}/decision",
            json={"key": first_group["key"], "decision": "exclude"},
        ).status_code
        == 200
    )
    assert client.post(f"{BASE}/excel/{up2['sha256']}/confirm", json={}).json()["version"] == 2

    data = SAMPLE.read_bytes()
    staged = client.post(f"{BASE}/csv", content=data).json()
    assert staged["duplicate"] is False and staged["import"]["rule_version"] == 2
    again = client.post(f"{BASE}/csv", content=data).json()
    assert again["duplicate"] is True and again["import"] == staged["import"]
    first_label = groups[0][0]
    excluded_rows = staged["import"]["counts"].get("exclude", 0)
    assert excluded_rows > 0

    confirmed = _confirm(staged["import"]).json()
    assert confirmed["status"] == "confirmed"
    assert _confirm(staged["import"]).json()["status"] == "confirmed"
    assert client.get(f"{BASE}/status").json()["active_view"] is True

    # explorador, recorrido y comparador consumen la MISMA fuente procesada (sin lo excluido)
    facets = client.get("/api/patients/facets").json()
    assert facets["source"] == "processed" and facets["synthetic"] is False
    assert facets["quality"]["rows_excluded_by_decision"] == excluded_rows
    assert facets["quality"]["rows_invalid_patient"] == 0  # lo excluido no cuenta como inválido
    total_rows = sum(staged["import"]["counts"].values())
    assert facets["totals"]["activities"] == total_rows - excluded_rows
    cohort = client.get("/api/patients/cohort/pathways")
    assert cohort.status_code == 200
    body = cohort.json()
    # el análisis de cohortes usa la misma fuente procesada y respeta las exclusiones QC
    assert body["source"] == "processed"
    assert body["quality"]["rows_excluded_by_decision"] == excluded_rows
    members = body["total"]["patients"]
    assert members + sum(body["excluded"].values()) <= facets["totals"]["patients"]
    assert body["groups"][0]["patients"] + body["groups"][1]["patients"] == members
    assert client.get("/api/patients/cohort/pathways").json() == body  # caché: mismo resultado
    patient = client.get("/api/patients").json()["patients"][0]["nhc"]
    journey = client.get(f"/api/patients/{patient}").json()
    assert all(a["description"] != first_label for a in journey["activities"])
    comparison = client.get(f"/api/patients/{patient}/comparison")
    assert comparison.status_code in (200, 404)  # 404 solo si no hay grafo local configurado
    assert Path(SAMPLE).read_bytes() == data  # el original sintético no cambia


def test_rules_listing_search_and_restage_after_new_rules():
    groups = _csv_groups()
    client.post(f"{BASE}/excel", content=_excel([GREEN] * len(groups)))
    sha = client.post(f"{BASE}/excel", content=_excel([GREEN] * len(groups))).json()["sha256"]
    client.post(f"{BASE}/excel/{sha}/confirm", json={})
    overview = client.get(f"{BASE}/rules", params={"search": groups[0][0].casefold()}).json()
    assert overview["latest"]["version"] == 1 and overview["groups"]
    staged = client.post(f"{BASE}/csv", content=SAMPLE.read_bytes()).json()["import"]
    up = client.post(f"{BASE}/excel", content=_excel([RED] + [GREEN] * (len(groups) - 1))).json()
    client.post(f"{BASE}/excel/{up['sha256']}/confirm", json={})
    assert client.get(f"{BASE}/imports").json()[0]["stale"] is True
    assert _confirm(staged).status_code == 422
    restaged = client.post(f"{BASE}/imports/{staged['import_id']}/restage").json()
    assert restaged["rule_version"] == 2 and restaged["stale"] is False
    assert _confirm(staged).status_code == 422
    assert _confirm(restaged).status_code == 200


def test_bad_input_is_rejected_without_traces(workdir):
    assert client.post(f"{BASE}/excel", content=b"").status_code == 422
    assert client.post(f"{BASE}/excel", content=b"no es un excel").status_code == 422
    assert client.get(f"{BASE}/excel/{'a' * 20}").status_code == 422
    assert client.get(f"{BASE}/excel/zz").status_code == 422
    assert client.post(f"{BASE}/imports/{'b' * 20}/confirm").status_code == 422


def test_grouped_versions_and_common_source(workdir, monkeypatch):
    import csv

    from hackcore.data.ingestion.service import active_view

    header, first, *_ = SAMPLE.read_text(encoding="utf-8-sig").splitlines()
    grouped = header + ";INGRESSAT;UCI;RELACION_CCR;N_REGISTROS;DURACION_MIN"
    clinical = ";SI;NO;CCR;4;15"
    number_index = header.split(";").index("NUM_PRESTACIO")
    second_fields = first.split(";")
    second_fields[0] = "BEEF"
    second_fields[number_index] = "NEW_ACTIVITY"
    second = ";".join(second_fields)
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", str(SAMPLE))
    monkeypatch.setenv("HACK_REFERENCE_GRAPH", str(comparison_module.SAMPLE_GRAPH.resolve()))

    def stage(mode, *rows, head=grouped):
        response = client.post(
            f"{BASE}/csv",
            params={"mode": mode},
            content=("\n".join([head, *rows]) + "\n").encode(),
        )
        assert response.status_code == 200, response.text
        return response.json()

    initial = stage("replace", first + clinical)["import"]
    assert initial["preview"]["grouped"]
    assert active_view() is None
    assert _confirm(initial).json()["active"]
    previous = active_view()
    snapshot = previous.read_bytes()
    assert stage("append", first + clinical)["duplicate"]

    supplement = stage("append", first + clinical, second + clinical, second + clinical)["import"]
    assert supplement["preview"]["overlaps"] == 1
    assert supplement["preview"]["result_rows"] == 3
    assert _confirm(supplement).status_code == 200
    assert not _confirm(initial).json()["active"]
    assert previous.read_bytes() == snapshot
    assert client.get("/api/patients/facets").json()["totals"]["activities"] == 3
    journey = client.get("/api/patients/BEEF").json()
    assert journey["source"] == "processed"
    assert len(journey["activities"]) == 2
    assert journey["activities"][0]["n_registros"] == "4"
    assert journey["activities"][0]["ingressat"] == "SI"
    assert journey["activities"][0]["uci"] == "NO"
    assert journey["activities"][0]["relacion_ccr"] == "CCR"
    compared = client.get("/api/patients/BEEF/comparison")
    assert compared.status_code == 200
    assert compared.json()["source"] == "processed"
    assert len(compared.json()["timeline"]) == 2
    for endpoint in ("variants", "cohort/pathways"):
        response = client.get(f"/api/patients/{endpoint}")
        assert response.status_code == 200
        assert response.json()["source"] == "processed"

    corrected = first + ";NO;NO;CCR;4;15"
    blocked = stage("append", corrected)["import"]
    assert blocked["preview"]["conflicts"] == 1 and _confirm(blocked).status_code == 422
    correction = stage("correct", corrected)["import"]
    assert correction["preview"]["conflict_rows"][0]["changed_columns"] == ["INGRESSAT"]
    previous_version = active_view()
    assert _confirm(correction).status_code == 200
    assert previous_version.is_file()
    assert len(list((workdir / "csv").glob("*.csv"))) == 3
    with active_view().open(encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle, delimiter=";"))
    assert len(rows) == 3 and rows[-1]["INGRESSAT"] == "NO"
    assert rows[-1]["QC_SOURCE_SHA256"] == correction["sha256"]
    assert rows[0]["QC_SOURCE_SHA256"] == supplement["sha256"]

    mixed = stage("append", first, head=header)["import"]
    assert mixed["preview"]["errors"] and _confirm(mixed).status_code == 422

    membership_header = grouped + ";NUM_PRESTACIO_UNIFICADAS"
    baseline = stage("replace", first + clinical + ";MEMBER", head=membership_header)["import"]
    assert _confirm(baseline).status_code == 200
    fields = first.split(";")
    fields[number_index] = "NEW_REPRESENTATIVE"
    partial = stage("append", ";".join(fields) + clinical + ";MEMBER", head=membership_header)[
        "import"
    ]
    assert partial["preview"]["conflicts"] == 1
    assert _confirm(partial).status_code == 422

    fields[number_index] = "SHARED_NEW"
    second_new = ";".join(fields) + clinical
    fields[number_index] = "ANOTHER_NEW"
    third_new = ";".join(fields) + clinical
    for rows in (
        [second_new + ";ONE_NEW", second_new.replace(";SI;NO;CCR;", ";NO;NO;CCR;") + ";ONE_NEW"],
        [second_new + ";ONE_NEW", second_new + ";ONE_NEW", second_new + ";ONE_NEW|TWO_NEW"],
        [second_new + ";ONE_NEW", third_new + ";ONE_NEW"],
    ):
        internal = stage("append", *rows, head=membership_header)["import"]
        assert internal["preview"]["conflicts"] == 0
        assert internal["preview"]["internal_conflicts"] == 1
        assert _confirm(internal).status_code == 422


def test_csv_rejects_unclosed_quoted_fields():
    header, first, second, *_ = SAMPLE.read_text(encoding="utf-8-sig").splitlines()
    broken = first.rsplit(";", 1)[0] + ';"texto sin cierre'
    data = f"{header}\n{broken}\n{second}\n".encode()
    assert client.post(f"{BASE}/csv", content=data).status_code == 422
    assert client.get(f"{BASE}/imports").json() == []
