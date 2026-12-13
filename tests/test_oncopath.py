from types import SimpleNamespace

import duckdb

from hackcore.oncopath.engine import explore, macro_catalog
from hackcore.pathways.model import new_transition
from hackcore.pathways.observed import observed_sequence, simulate


def test_catalog_is_navigation_only_with_six_reference_macros():
    catalog = macro_catalog()
    assert len(catalog["macros"]) == 6
    assert "no source activity is clinically classified" in catalog["classification"]


def test_explore_sample_returns_observed_transitions_and_denominator():
    data = explore("sample", group="all")
    assert data["synthetic"] is True
    assert data["denominator"]["patients"] > 0
    assert data["denominator"]["complete"] is True
    assert data["coverage"]["pct_of_cohort"] is not None
    assert data["next_steps"]
    assert all(item["patients"] > 0 for item in data["next_steps"])
    findings = data["long_intervals"]["items"]
    assert findings
    medians = [item["days"]["median"] for item in findings]
    assert medians == sorted(medians, reverse=True)
    assert all(
        item["cohort_pct"] == item["patients_measured"] / item["denominator"] for item in findings
    )


def test_prefix_selection_narrows_next_steps():
    initial = explore("sample", group="all")
    first = initial["next_steps"][0]["label"]
    narrowed = explore("sample", group="all", path=[first])
    assert narrowed["selected_path"] == [first]
    assert narrowed["denominator"]["patients"] <= initial["denominator"]["patients"]
    assert narrowed["prefix"]["complete"] is True


def test_parallel_simulation_waits_for_longest_branch():
    sequence = observed_sequence(["A", "B", "C", "D"], "fixture")
    a, b, c, d = [node["id"] for node in sequence["activities"]]
    sequence["transitions"] = [
        new_transition(source, target, planned_interval={"value": days, "unit": "days"})
        for source, target, days in [(a, b, 3), (a, c, 5), (b, d, 4), (c, d, 1)]
    ]
    assert simulate(sequence)["days"] == 7


def test_cohort_total_is_independent_of_display_limit(monkeypatch):
    with duckdb.connect() as db:
        db.execute("CREATE TABLE pat AS SELECT i::VARCHAR AS nhc FROM range(52) r(i)")
        db.execute("""
            CREATE TABLE act AS
            SELECT nhc, label AS type, label AS description, seq,
                   TIMESTAMP '2025-06-01' + seq * INTERVAL '1 day' AS performed_at
            FROM pat, LATERAL (VALUES (1, 'A'), (2, 'A'), (3, 'Fin ' || nhc)) a(seq, label)
            WHERE nhc <> '51'
        """)
        fake_store = SimpleNamespace(cursor=db.cursor, cache={}, synthetic=True, label="Fixture")
        monkeypatch.setattr("hackcore.patients.variants._store", lambda mode: fake_store)
        data = explore("sample", top=50)
        assert data["denominator"]["cohort_patients"] == 51
        assert data["coverage"]["patients"] == 50
        assert data["coverage"]["pct_of_cohort"] == 50 / 51
        assert data["coverage"]["variants_total"] == 51
        assert all(len(row["steps"]) == 2 for row in data["variants"])
        assert "examples" not in data["variants"][0]
        uncollapsed = explore("sample", top=1, collapse=False)
        assert uncollapsed["denominator"]["cohort_patients"] == 51
        assert uncollapsed["repeated_steps"] == [
            {"variant_rank": 1, "patients": 1, "labels": ["A"], "truncated": False},
        ]
        assert data["prefix"] == {"complete": False, "patients": 50, "scope": "displayed_variants"}
        assert data["denominator"]["complete"] is True
        assert data["next_steps"][0]["patients"] == 50
        narrowed = explore("sample", path=["A"], top=50)
        assert narrowed["denominator"]["complete"] is False
        assert narrowed["denominator"]["cohort_patients"] == 51
        assert narrowed["prefix"] == data["prefix"]
        assert len(narrowed["next_steps"]) == 50
        assert all(step["pct_of_returned_prefix"] == 1 / 50 for step in narrowed["next_steps"])


def test_bottlenecks_uses_all_patients_and_separates_wait_and_gap(tmp_path, monkeypatch):
    import csv
    import json
    from datetime import date

    from hackcore.oncopath import bottlenecks
    from hackcore.patients.journeys import Source, _load

    path = tmp_path / "events.csv"
    rows = []
    for i in range(60):
        patient = f"{i + 1:X}"
        diagnosis = "C18: Colon" if i < 59 else "C20: Recto"
        rows.extend(
            [
                [
                    patient,
                    "2025-06-02 08:00",
                    "2025-06-02 09:00",
                    "PROVES",
                    "Inicio",
                    "A",
                    diagnosis,
                    "0",
                    "0",
                    "Realitzada",
                ],
                [
                    patient,
                    "2025-06-03 08:00",
                    "2025-06-03 12:00",
                    "PROVES",
                    "Control",
                    "B",
                    diagnosis,
                    "Sí",
                    "0",
                    "Realitzada",
                ],
                [
                    patient,
                    "2025-06-04 12:00",
                    "2025-06-04 11:00",
                    "PROVES",
                    "Control",
                    "B",
                    diagnosis,
                    "Sí",
                    "0",
                    "Realitzada",
                ],
                [
                    patient,
                    "2025-06-04",
                    "2025-06-04",
                    "PROVES",
                    "Sin hora",
                    "B",
                    diagnosis,
                    "0",
                    "0",
                    "Realitzada",
                ],
                [
                    patient,
                    "2025-06-05 08:00",
                    "2025-06-05 09:00",
                    "PROVES",
                    "Anulada",
                    "B",
                    diagnosis,
                    "0",
                    "0",
                    "Anul·lada",
                ],
            ]
        )
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, delimiter=";")
        writer.writerow(
            [
                "NHC",
                "DATA_HORA_ORDRE_CLINICA",
                "DATA_HORA_PRESTACIO",
                "TIPUS_PRESTACIO",
                "DESCR_PRESTACIO",
                "DESCR_SERVEI_SOLICITANT",
                "DIAG_ONCOLOGIC_EPISODI",
                "INGRESSAT",
                "UCI",
                "ESTAT_PRESTACIO",
            ]
        )
        writer.writerows(rows)
    store = _load(Source(path, True, "Synthetic"))
    monkeypatch.setattr(bottlenecks, "_store", lambda mode: store)
    monkeypatch.setattr(bottlenecks, "_reference_edges", lambda mode: {("Control", "Inicio")})
    thresholds = tmp_path / "thresholds.json"
    thresholds.write_text(
        json.dumps(
            [
                {
                    "metric": "wait",
                    "label": "Control",
                    "service": "B",
                    "max_hours": 2,
                    "authority": "Synthetic policy",
                },
            ]
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv(bottlenecks.THRESHOLDS_ENV, str(thresholds))

    selected = bottlenecks.analyze("sample", group="colon", admission="yes", icu="no")
    wait = next(row for row in selected["rankings"]["wait"] if row["label"] == "Control")
    gap = next(row for row in selected["rankings"]["gap"] if row["previous"] == "Inicio")
    assert (wait["patients"], wait["valid"], wait["negative"], wait["iqr"]) == (59, 59, 59, 0)
    assert (wait["p90"], wait["prolonged_patients"], wait["excess_hours"]) == (4, 59, 118)
    assert (gap["median"], gap["patients"], gap["reference_deviation"]) == (27, 59, True)
    assert gap["excess_hours"] is None
    assert wait["repeat_patients"] == 59
    assert selected["cohort"]["activities"] == 118
    earlier = bottlenecks.analyze(
        "sample", group="recte", start=date(2025, 6, 3), end=date(2025, 6, 3)
    )
    assert earlier["cohort"]["patients"] == 1
    assert earlier["rankings"]["gap"][0]["median"] == 27
    full = bottlenecks.analyze("sample")
    assert full["cohort"]["patients"] == 60
    assert (
        next(row for row in full["rankings"]["wait"] if row["label"] == "Sin hora")["imprecise"]
        == 60
    )


def test_insights_prioritizes_frequent_burden_over_one_outlier():
    from hackcore.oncopath.insights import Observation, detect

    def measure(label, i, hours):
        return Observation(str(i), ("wait", label, None, "S"), "colon", hours)

    frequent = [measure("Control", i, 40) for i in range(40)]
    isolated = [measure("Controles", i, 0 if i < 39 else 50_000) for i in range(40)]
    finding = detect(frequent + isolated, [])["findings"][0]
    assert finding["label"] == "Control"
    assert finding["median"] == 40
    assert finding["historical"] is None and finding["excess_hours"] is None
    assert finding["stable_without_highest_patient"]
    assert finding["remains_in_top_after_sensitivity"]


def test_insights_separates_recent_change_and_case_mix():
    from hackcore.oncopath.insights import Observation, _detect

    key = ("wait", "Tratamiento", None, "S")

    def sample(prefix, colon, recte, change):
        return [
            Observation(f"{prefix}-{segment}-{i}", key, segment, hours + change)
            for segment, count, hours in (("colon", colon, 10), ("recte", recte, 90))
            for i in range(count)
        ]

    old = sample("old", 100, 25, 0)
    stable = _detect(key, sample("new", 25, 100, 0), old)
    assert {item["kind"] for item in stable} == {"load", "association"}
    assert next(item for item in stable if item["kind"] == "load")["historically_observed"]
    worse = _detect(key, sample("new", 25, 100, 10), old)
    result = next(item for item in worse if item["kind"] == "deterioration")
    assert result["affected"] == 125
    assert result["excess_hours"] == 1_250
    assert _detect(key, sample("new", 4, 4, 10), old) == []
    heterogeneous = _detect(key, sample("old", 100, 25, 10), old)
    assert all(item["kind"] != "deterioration" for item in heterogeneous)


def test_insights_retains_quality_and_reports_repetition_as_a_pattern():
    from hackcore.oncopath.insights import Observation, _detect

    key = ("wait", "Revisión programada", None, None)
    current = [
        Observation(str(i), key, "colon", 2, repeated=True, pre_treatment=True) for i in range(30)
    ] + [
        Observation("P", key, "colon", None, exclusion="invalid"),
        Observation("Q", key, "colon", None, exclusion="precision"),
    ]
    findings = {item["kind"]: item for item in _detect(key, current, [])}
    assert findings["pattern"]["repeated_patients"] == 30
    assert findings["pre_treatment"]["observed_hours"] == 60
    assert findings["load"]["excluded_by_reason"] == {"invalid": 1, "precision": 1}
    assert set(findings) == {"pattern", "pre_treatment", "load"}


def test_insights_excludes_parallel_and_uncertain_episode_edges(tmp_path, monkeypatch):
    import csv
    from datetime import date

    import pytest

    pytest.importorskip("hackcore.oncopath.bottlenecks")
    from hackcore.oncopath import insights_source
    from hackcore.patients.journeys import Source, _load

    source = tmp_path / "synthetic-events.csv"
    with source.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, delimiter=";")
        writer.writerow(
            [
                "NHC",
                "EPISODI",
                "DATA_HORA_ORDRE_CLINICA",
                "DATA_HORA_PRESTACIO",
                "TIPUS_PRESTACIO",
                "DESCR_PRESTACIO",
                "DIAG_ONCOLOGIC_EPISODI",
            ]
        )
        for patient, episodes in (
            ("A1", ("E1", "E1", "E1", "E1")),
            ("A2", ("E2", "E3", "E3", "E3")),
        ):
            for index, (at, label) in enumerate(
                (("09:00", "A"), ("09:00", "B"), ("13:00", "C"), ("17:00", "D"))
            ):
                writer.writerow(
                    [
                        patient,
                        episodes[index],
                        "2025-06-01 07:00",
                        "2025-06-01 " + at,
                        "PROVES",
                        label,
                        "C18: Colon",
                    ]
                )
    store = _load(Source(source, True, "synthetic"))
    monkeypatch.setattr(insights_source, "_store", lambda mode: store)
    _, rows, _, quality = insights_source.load_periods(
        "sample", "all", date(2025, 6, 1), date(2025, 6, 2), date(2025, 5, 30), date(2025, 5, 31)
    )
    valid_gaps = [row for row in rows if row.key[0] == "gap" and row.hours is not None]
    assert len(valid_gaps) == 1 and valid_gaps[0].hours == 4
    assert quality["current"]["excluded_by_reason"] == {"simultaneous": 2, "episode": 3}


def test_insights_staging_filter_and_phases_use_shared_clinical_evidence(tmp_path, monkeypatch):
    import csv
    from datetime import date

    from hackcore.oncopath import insights_source
    from hackcore.patients.journeys import Source, _load

    source = tmp_path / "synthetic-phases.csv"
    with source.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, delimiter=";")
        writer.writerow(
            [
                "NHC",
                "EPISODI",
                "DATA_HORA_ORDRE_CLINICA",
                "DATA_HORA_PRESTACIO",
                "TIPUS_PRESTACIO",
                "DESCR_PRESTACIO",
                "DIAG_ONCOLOGIC_EPISODI",
            ]
        )
        for patient, day, kind, label in [
            ("A1", "2025-06-23", "RADIOLOG.", "RM rectal"),
            ("A1", "2025-07-02", "PROCED IQ", "IQ resecció rectal"),
            ("A1", "2025-07-03", "VISITES", "Control observat"),
            ("A2", "2025-07-01", "VISITES", "Control observat"),
        ]:
            writer.writerow(
                [
                    patient,
                    "E" + patient,
                    day + " 08:00",
                    day + " 09:00",
                    kind,
                    label,
                    "C20: Recto",
                ]
            )
    store = _load(Source(source, True, "synthetic"))
    monkeypatch.setattr(insights_source, "_store", lambda mode: store)
    _, current, _, quality = insights_source.load_periods(
        "sample",
        "recte",
        date(2025, 6, 20),
        date(2025, 7, 4),
        date(2025, 6, 5),
        date(2025, 6, 19),
        staging=True,
        until_june=True,
        modalities=("rm_rect",),
    )
    phase_by_label = {row.key[1]: row.phase for row in current if row.key[0] == "wait"}
    assert phase_by_label == {
        "RM rectal": "staging",
        "IQ resecció rectal": "treatment",
        "Control observat": "after_first_treatment",
    }
    assert quality["current"]["patients"] == 1


def test_top_variant_tie_and_end_of_sequence_use_existing_ranking(monkeypatch):
    with duckdb.connect() as db:
        db.execute("CREATE TABLE pat AS SELECT i::VARCHAR AS nhc FROM range(4) r(i)")
        db.execute("""
            CREATE TABLE act AS
            SELECT nhc, label AS type, label AS description, seq,
                   TIMESTAMP '2025-06-01' + seq * INTERVAL '1 day' AS performed_at
            FROM pat, LATERAL (VALUES (1, 'Inicio'),
                (2, CASE WHEN nhc IN ('0', '1') THEN 'A' ELSE 'B' END)) a(seq, label)
        """)
        store = SimpleNamespace(cursor=db.cursor, cache={}, synthetic=True, label="Fixture")
        monkeypatch.setattr("hackcore.patients.variants._store", lambda mode: store)
        root = explore("sample", top=2)
        assert root["most_frequent"]["steps"] == ["Inicio", "A"]
        assert root["most_frequent"]["patients"] == 2
        assert root["most_frequent"]["pct"] == 0.5
        selected = explore("sample", path=["Inicio"], top=2)
        assert selected["next_steps"][0]["times_by_variant"][0]["days"]["median"] == 1
        terminal = explore("sample", path=["Inicio", "B"], top=2)
        assert terminal["next_steps"] == []
        assert terminal["end_of_sequence"] == {"patients": 2, "pct": 1.0}
        assert terminal["most_frequent"]["steps"] == ["Inicio", "A"]


def test_summary_leaves_unclassified_states_and_synthetic_targets_unset(monkeypatch):
    import sys
    from datetime import date, datetime
    from types import ModuleType

    from hackcore.oncopath import clinical_summary

    staging = ModuleType("hackcore.patients.staging")
    case = SimpleNamespace(
        start=SimpleNamespace(at=datetime(2025, 6, 1)),
        end=SimpleNamespace(at=datetime(2025, 6, 6)),
        day_zero=date(2025, 6, 10),
    )
    staging.MODALITIES = ("tc",)
    staging.selections = lambda store: {"SYNTHETIC": case}
    staging.filter_reason = lambda case, until_june, modalities: None
    monkeypatch.setitem(sys.modules, staging.__name__, staging)
    monkeypatch.setattr(
        clinical_summary,
        "_store",
        lambda mode: SimpleNamespace(
            synthetic=True,
            label="Fixture",
        ),
    )
    monkeypatch.setattr(
        clinical_summary,
        "frequent_variants",
        lambda mode, **kwargs: {
            "denominator": {"patients": 1},
            "variants": [
                {
                    "steps": ["Imagen", "Tratamiento"],
                    "patients": 1,
                    "pct": 1,
                    "truncated": False,
                    "n_steps": 2,
                    "examples": ["SYNTHETIC"],
                }
            ],
        },
    )
    report = clinical_summary.summary("sample")
    rows = {row["id"]: row for row in report["rows"]}
    assert rows["all"]["start_to_treatment"]["median"] == 9
    assert rows["all"]["end_to_treatment"]["median"] == 4
    assert "examples" not in rows["all"]["most_frequent"]
    assert rows["unknown"]["patients"] == 1
    assert rows["colon_resectable"]["patients"] is None
    assert rows["emergency"]["can_overlap"] and rows["emergency"]["patients"] is None
    assert report["guide_status"] == "not_configured"
    assert all(row["guide"] is None and row["deviation_days"] is None for row in rows.values())


def test_ranked_leader_recovers_one_truncated_sequence_without_patient_ids(monkeypatch):
    from hackcore.oncopath import leader

    with duckdb.connect() as db:
        db.execute("""
            CREATE TABLE act AS SELECT 'A1' AS nhc, i AS seq,
                TIMESTAMP '2025-06-01' + i * INTERVAL '1 day' AS performed_at,
                'Paso ' || i::VARCHAR AS description
            FROM range(65) r(i)
        """)
        store = SimpleNamespace(cursor=db.cursor)
        monkeypatch.setattr(leader, "_store", lambda mode: store)
        raw = {
            "variants": [
                {
                    "steps": [f"Paso {i}" for i in range(60)],
                    "n_steps": 65,
                    "patients": 1,
                    "pct": 0.1,
                    "truncated": True,
                    "examples": ["A1"],
                }
            ]
        }
        result = leader.ranked_leader(raw, "sample", level="description")
        assert result["steps"] == [f"Paso {i}" for i in range(65)]
        assert result["truncated"] is False and "examples" not in result
        raw["variants"][0]["n_steps"] = 66
        assert leader.ranked_leader(raw, "sample", level="description")["truncated"] is True
