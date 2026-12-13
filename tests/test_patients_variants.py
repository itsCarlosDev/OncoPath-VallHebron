"""Variantes frecuentes (requisito P0 de #3): cuentas, porcentajes, denominador y días conocidos."""

from __future__ import annotations

from pathlib import Path

import pytest

from hackcore.patients import journeys
from hackcore.patients.journeys import PatientsError
from hackcore.patients.variants import frequent_variants

FIXTURE = Path(__file__).parent / "fixtures" / "patients" / "variants_sintetic.csv"


@pytest.fixture(autouse=True)
def source(monkeypatch):
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", str(FIXTURE))
    journeys.clear_cache()
    yield
    journeys.clear_cache()


def by_steps(result):
    return {tuple(v["steps"]): v for v in result["variants"]}


def test_counts_percentages_and_denominator_match_the_fixture():
    r = frequent_variants()
    # 12 pacientes en el fichero; el 11 solo tiene una prestación sin fecha -> fuera del denominador
    assert r["denominator"]["patients"] == 11 and r["denominator"]["patients_in_source"] == 12
    assert r["denominator"]["excluded"] == 1 and r["variants_total"] == 3
    v = by_steps(r)
    ap, apl, pap = (
        v[("ADMINIST.", "PROVES")],
        v[("ADMINIST.", "PROVES", "LABORATOR")],
        v[("PROVES", "ADMINIST.", "PROVES")],
    )
    assert [ap["patients"], apl["patients"], pap["patients"]] == [5, 4, 2]
    assert (
        ap["pct"] == pytest.approx(5 / 11)
        and apl["pct"] == pytest.approx(4 / 11)
        and pap["pct"] == pytest.approx(2 / 11)
    )
    assert [x["rank"] for x in r["variants"]] == [1, 2, 3]
    assert r["coverage"] == {"patients": 11, "pct": 1.0, "shown": 3}


def test_days_between_consecutive_services_are_computed_per_transition():
    v = by_steps(frequent_variants())
    first, second = v[("ADMINIST.", "PROVES", "LABORATOR")]["gaps_days"]
    # gaps conocidos 2, 4, 6 y 8 días entre visita y prueba; 1 día entre prueba y analítica
    assert first == {
        "n": 4,
        "mean": 5.0,
        "median": 5.0,
        "q1": 3.5,
        "q3": 6.5,
        "min": 2.0,
        "max": 8.0,
    }
    assert second["n"] == 4 and second["median"] == 1.0 and second["min"] == second["max"] == 1.0
    assert v[("PROVES", "ADMINIST.", "PROVES")]["gaps_days"][0]["median"] == 2.0


def test_simultaneous_services_are_flagged_and_not_dropped():
    v = by_steps(frequent_variants())
    ap = v[("ADMINIST.", "PROVES")]
    assert (
        ap["with_simultaneous"] == 1
    )  # el paciente 12 tiene ambas prestaciones en el mismo instante
    assert ap["gaps_days"][0]["min"] == 0.0 and ap["gaps_days"][0]["n"] == 5


def test_repeats_are_collapsed_by_default_but_never_lost():
    collapsed = by_steps(frequent_variants(collapse=True))
    raw = by_steps(frequent_variants(collapse=False))
    assert collapsed[("ADMINIST.", "PROVES")]["patients"] == 5  # incluye al paciente 10
    assert raw[("ADMINIST.", "PROVES")]["patients"] == 4
    assert raw[("ADMINIST.", "ADMINIST.", "PROVES")]["patients"] == 1
    assert (
        sum(v["patients"] for v in raw.values())
        == sum(v["patients"] for v in collapsed.values())
        == 11
    )
    assert frequent_variants(collapse=False)["collapse_repeats"] is False


def test_group_denominators_and_description_level():
    colon = frequent_variants(group="colon")
    assert colon["denominator"]["patients"] == 4 and colon["variants"][0]["patients"] == 4
    assert colon["variants"][0]["pct"] == 1.0 and colon["group"]["label"].startswith("Colon")
    recte = frequent_variants(group="recte")
    assert (
        recte["denominator"]["patients"] == 3
        and recte["variants"][0]["gaps_days"][0]["median"] == 10.0
    )
    desc = frequent_variants(level="description")
    assert desc["level"] == "description" and ["Visita", "Colonoscopia"] in [
        v["steps"] for v in desc["variants"]
    ]


def test_ties_are_ordered_deterministically_and_top_limits_the_list():
    raw = frequent_variants(collapse=False)
    first_two = [tuple(v["steps"]) for v in raw["variants"][:2]]
    assert first_two == [
        ("ADMINIST.", "PROVES"),
        ("ADMINIST.", "PROVES", "LABORATOR"),
    ]  # empate a 4
    top1 = frequent_variants(collapse=False, top=1)
    assert len(top1["variants"]) == 1 and top1["coverage"]["patients"] == 4
    assert top1["coverage"]["pct"] == pytest.approx(4 / 11) and top1["variants_total"] == 4


def test_examples_are_codes_present_in_the_source_and_parameters_are_validated():
    r = frequent_variants()
    codes = {c for v in r["variants"] for c in v["examples"]}
    assert codes and all(c in FIXTURE.read_text() for c in codes)
    for bad in ({"level": "otro"}, {"group": "x"}, {"top": 0}, {"top": 51}):
        with pytest.raises(PatientsError):
            frequent_variants(**bad)


def test_it_is_not_the_mean_pathway():
    method = frequent_variants()["method"]["not_mean_pathway"]
    assert "recorrido medio" in method


def test_api_endpoint_returns_the_same_result():
    pytest.importorskip("fastapi")
    from fastapi.testclient import TestClient

    from apps.api import app

    client = TestClient(app)
    body = client.get("/api/patients/variants", params={"top": 2, "group": "colon"}).json()
    assert body["denominator"]["patients"] == 4 and len(body["variants"]) == 1
    assert client.get("/api/patients/variants", params={"top": 99}).status_code == 422
    assert client.get("/api/patients/variants", params={"level": "x"}).status_code == 422
