"""Recorrido medio Colon vs Recto: estadística propia (contra valores de scipy) y endpoint."""

from __future__ import annotations

import math
from statistics import NormalDist

import pytest

from hackcore.patients import stats

# Muestras deterministas: cuantiles exactos (no dependen del generador aleatorio de numpy).
A = [NormalDist(10, 2).inv_cdf((i + 0.5) / 80) for i in range(80)]
B = [NormalDist(11, 2.5).inv_cdf((i + 0.5) / 70) for i in range(70)]
X = [round(math.exp(NormalDist(2, 1).inv_cdf((i + 0.5) / 60))) for i in range(60)]
Y = [round(math.exp(NormalDist(2.4, 1).inv_cdf((i + 0.5) / 45))) for i in range(45)]
XC = [math.exp(NormalDist(2, 1).inv_cdf((i + 0.5) / 60)) for i in range(60)]

# Referencias calculadas con scipy 1.18.1 (normaltest, ttest_ind(equal_var=False),
# mannwhitneyu(method="asymptotic"), fisher_exact, chi2_contingency).
REL = 1e-9


def test_normality_matches_dagostino_pearson():
    assert stats.normality(A)["p"] == pytest.approx(0.9973835569086156, rel=REL)
    k = stats.normality(XC)
    assert k["statistic"] == pytest.approx(59.16395178593334, rel=REL)
    assert k["p"] == pytest.approx(1.421382963976731e-13, rel=1e-6)
    assert k["normal"] is False
    assert stats.normality(A[:10])["normal"] is None  # n < 20: no comprobable


def test_parametric_branch_uses_welch():
    out = stats.compare(A, B)
    assert out["method"] == "welch_t" and out["parametric"] is True
    assert out["statistic"] == pytest.approx(-2.6843417432454078, rel=REL)
    assert out["df"] == pytest.approx(131.83101474136947, rel=REL)
    assert out["p"] == pytest.approx(0.008200215496381672, rel=1e-7)
    assert out["diff"]["ci_low"] == pytest.approx(-1.7369114992650014, rel=1e-7)
    assert out["diff"]["ci_high"] == pytest.approx(-0.26308850073500223, rel=1e-7)


def test_nonparametric_branch_uses_mann_whitney_with_ties():
    out = stats.compare(X, Y)
    assert out["method"] == "mann_whitney_u" and out["parametric"] is False
    assert out["statistic"] == 1052.0
    assert out["p"] == pytest.approx(0.05377752505073023, rel=1e-7)
    assert out["diff"]["name"] == "diferencia de medianas"
    assert out["diff"]["ci_low"] <= out["diff"]["value"] <= out["diff"]["ci_high"]
    assert stats.compare(X, Y)["diff"] == out["diff"]  # bootstrap con semilla fija


def test_proportions_and_holm():
    assert stats.compare_proportions(2, 10, 7, 10)["method"] == "fisher_exact"
    assert stats.compare_proportions(2, 10, 7, 10)["p"] == pytest.approx(0.06977851869492736)
    chi = stats.compare_proportions(300, 2000, 150, 750)
    assert chi["method"] == "chi2_yates"
    assert chi["p"] == pytest.approx(0.001943889630240352, rel=1e-7)
    tests = [{"p": p} for p in (0.01, 0.04, 0.03, 0.2, 0.001)]
    stats.holm(tests)
    assert [t["p_holm"] for t in tests] == pytest.approx([0.04, 0.09, 0.09, 0.2, 0.005])


pytest.importorskip("fastapi", reason="extra 'api' no instalado")

from fastapi.testclient import TestClient  # noqa: E402

from apps.api import app  # noqa: E402


def test_cohort_endpoint_groups_and_paths_on_synthetic_fixture():
    body = TestClient(app).get("/api/patients/cohort/pathways", params={"mode": "sample"}).json()
    assert body["synthetic"] is True
    sizes = {g["key"]: g["patients"] for g in body["groups"]}
    assert sizes == {"colon": 3, "recte": 1}  # A, B, D con C18; C con C20
    assert body["excluded"] == {
        "mixto": 0,
        "otro": 0,
        "inicio_no_observado": 0,
        "inicio_no_confirmado": 0,
    }
    assert body["total"]["patients"] == 4
    steps = {s["step"]: s for s in body["levels"]["type"]["steps"]}
    admin = steps["ADMINIST."]
    assert admin["colon"]["reached"] == 2 and admin["recte"]["reached"] == 1
    assert admin["colon"]["time"]["median"] == pytest.approx(0.0)  # día 0 en A y B
    assert admin["recte"]["time"]["median"] == pytest.approx(19.0)  # C: 10/02 09:00 -> 01/03 09:00
    assert admin["time_test"]["method"] is None  # < 2 observaciones en Recto: no se prueba
    assert all(m["central"] == "median" for m in body["summary"])  # n < 20: no paramétrica
    lab = steps["LABORATOR"]
    assert lab["colon"]["reached"] == 2 and lab["recte"]["reached"] == 0
    assert body["first_steps"]["recte"][0]["value"] == "RADIOLOG."


def _row(nhc: str, n: int, at: str, typ: str, desc: str, diag: str) -> str:
    cells = [
        nhc,
        nhc[:8] + "E1",
        f"{nhc[:8]}{n:04d}",
        at,
        at,
        typ,
        f"X{n}",
        desc,
        "Informada",
        "U1",
        "Unitat",
        "U2",
        "Unitat 2",
        "S1",
        "Servei",
        "GENERAL",
        diag,
        diag,
        "P1",
        "A1",
    ]
    return ";".join(cells)


def test_confirmed_cohort_requires_the_four_criteria(tmp_path, monkeypatch):
    from hackcore.patients import journeys

    colon, recte = "C18.2: Neoplasia maligna, colon ascendent", "C20: Neoplasia maligna de recte"
    full, partial, rect = "AA" * 32, "BB" * 32, "CC" * 32
    rows = [
        _row(full, 1, "2024-02-01 09:00:00.000", "ADMINIST.", "Primera visita", colon),
        _row(full, 2, "2024-02-05 09:00:00.000", "RADIOLOG.", "TC d'abdomen amb contrast", colon),
        _row(full, 3, "2024-02-11 09:00:00.000", "PROVES", "Colonoscòpia", colon),
        _row(full, 4, "2024-03-02 09:00:00.000", "PROCED IQ", "Procediment", colon),
        _row(partial, 1, "2024-02-01 09:00:00.000", "ADMINIST.", "Primera visita", colon),
        _row(partial, 2, "2024-02-05 09:00:00.000", "RADIOLOG.", "TC de tòrax amb contrast", colon),
        _row(rect, 1, "2024-04-01 09:00:00.000", "ADMINIST.", "Primera visita telefònica", recte),
        _row(rect, 2, "2024-04-03 09:00:00.000", "PROVES", "Colonoscòpia", recte),
        _row(rect, 3, "2024-04-10 09:00:00.000", "RADIOLOG.", "TC colonoscòpia", recte),
        _row(rect, 4, "2024-05-10 09:00:00.000", "PRÒTESIS", "Pròtesi", recte),
    ]
    header = journeys.SAMPLE_FILE.read_text(encoding="utf-8").splitlines()[0]
    path = tmp_path / "prest.csv"
    path.write_text("\n".join([header, *rows]) + "\n", encoding="utf-8")
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", str(path))
    journeys.clear_cache()
    try:
        client = TestClient(app)
        body = client.get("/api/patients/cohort/pathways", params={"cohort": "confirmed"}).json()
        assert {g["key"]: g["patients"] for g in body["groups"]} == {"colon": 1, "recte": 1}
        assert body["total"]["patients"] == 2
        assert body["excluded"]["inicio_no_confirmado"] == 1  # le faltan colonoscopia y tto.
        funnel = body["criteria"]["funnel"]
        assert funnel["colon"] == {
            "first_visit": 2,
            "colonoscopy": 1,
            "tc": 2,
            "treatment": 1,
            "all": 1,
            "base": 2,
        }
        steps = {s["step"]: s for s in body["levels"]["milestone"]["steps"]}
        assert steps["Primera visita"]["total"]["reached"] == 2
        assert steps["TC (cualquiera)"]["colon"]["time"]["median"] == pytest.approx(4.0)
        assert steps["Colonoscòpia"]["recte"]["time"]["median"] == pytest.approx(2.0)
        treat = steps["TENOINV / PROCED IQ / PRÒTESIS (cualquiera)"]
        assert treat["colon"]["time"]["median"] == pytest.approx(30.0)
        assert treat["recte"]["time"]["median"] == pytest.approx(39.0)
        assert treat["total"]["time"]["median"] == pytest.approx(34.5)
        everyone = client.get("/api/patients/cohort/pathways", params={"cohort": "all"}).json()
        assert everyone["total"]["patients"] == 3
        assert (
            client.get("/api/patients/cohort/pathways", params={"cohort": "x"}).status_code == 422
        )
    finally:
        journeys.clear_cache()


def test_proportion_difference_ci_stays_inside_the_valid_range():
    # Regresión: el IC de Wald daba un límite inferior < -1 (-1,006) con 1/6 frente a 6/8.
    out = stats.compare_proportions(1, 6, 6, 8)
    assert out["diff"] == pytest.approx(1 / 6 - 6 / 8)
    assert -1.0 <= out["ci_low"] < out["diff"] < out["ci_high"] <= 1.0
    # Newcombe: Wilson 1/6 = [0,0300; 0,5635], 6/8 = [0,4086; 0,9285] -> [-0,808; -0,060] (a mano).
    assert out["ci_low"] == pytest.approx(-0.808, abs=2e-3)
    assert out["ci_high"] == pytest.approx(-0.060, abs=2e-3)


@pytest.mark.parametrize(
    "k1,n1,k2,n2",
    [
        (0, 5, 5, 5),
        (5, 5, 0, 5),
        (0, 1, 1, 1),
        (1, 1, 0, 1),
        (0, 10, 0, 10),
        (10, 10, 10, 10),
        (1, 6, 6, 8),
        (3, 7, 3, 7),
        (0, 2, 2, 2),
    ],
)
def test_proportion_ci_is_always_within_bounds_and_contains_the_estimate(k1, n1, k2, n2):
    out = stats.compare_proportions(k1, n1, k2, n2)
    assert -1.0 <= out["ci_low"] <= out["diff"] <= out["ci_high"] <= 1.0


def test_proportions_reject_impossible_counts_and_empty_groups():
    with pytest.raises(ValueError):
        stats.compare_proportions(7, 6, 1, 8)
    assert stats.compare_proportions(1, 0, 1, 5)["ci_low"] is None
