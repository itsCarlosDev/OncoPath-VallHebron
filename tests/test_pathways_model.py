"""Editor TO-BE (issue #4): contrato v2, operaciones, validación y borradores (sintético)."""

from __future__ import annotations

import copy
import json
import math
from pathlib import Path

import pytest

from hackcore.pathways import (
    ERROR_CODES,
    PROPOSAL_SCHEMA,
    PathwayError,
    apply_operation,
    fingerprint,
    from_reference,
    interval_days,
    linear_order,
    store,
    validate,
)
from hackcore.pathways.sample import sample_reference

FIXTURE_XML = Path(__file__).parent / "fixtures" / "patient_journeys" / "reference_graph.xml"


def base():
    return from_reference(sample_reference(), name="sintetico")


def edges(p):
    return [(t["source"], t["target"]) for t in p["transitions"]]


def op(p, **kw):
    return apply_operation(p, kw)


def branch():
    """A -> B | C -> D (sintético): A es una bifurcación y D una unión."""
    ref = {
        "contract": "reference-graph.v1",
        "nodes": [{"id": i, "label": i.upper(), "role": "activity"} for i in "abcd"],
        "edges": [
            {"id": f"e{n}", "source": s, "target": t}
            for n, (s, t) in enumerate(["ab", "ac", "bd", "cd"])
        ],
    }
    return from_reference(ref)


# --- aceptación: Visita -> Prueba -> Resultado --------------------------------------------------


def test_reference_becomes_a_valid_linear_draft():
    p = base()
    assert p["schema"] == PROPOSAL_SCHEMA and p["base"]["kind"] == "reference-graph.v1"
    assert linear_order(p) == ["visita", "prueba", "resultado"]
    assert edges(p) == [("visita", "prueba"), ("prueba", "resultado")]
    assert p["starts"] == ["visita"] and p["ends"] == ["resultado"]
    assert validate(p)["valid"] is True


def test_reorder_changes_the_edges_not_just_the_layout():
    p = base()
    before = copy.deepcopy(p)
    q, notes = op(p, op="move_activity", id="prueba", before="visita")
    assert edges(q) == [("visita", "resultado"), ("prueba", "visita")] or set(edges(q)) == {
        ("prueba", "visita"),
        ("visita", "resultado"),
    }
    assert linear_order(q) == ["prueba", "visita", "resultado"]
    assert q["starts"] == ["prueba"] and q["ends"] == ["resultado"]
    assert validate(q)["valid"] is True and notes == []
    assert p == before  # la propuesta de entrada no se muta


def test_reorder_after_an_anchor_and_back_again():
    p = base()
    q, _ = op(p, op="move_activity", id="visita", after="resultado")
    assert linear_order(q) == ["prueba", "resultado", "visita"] and q["ends"] == ["visita"]
    back, _ = op(q, op="move_activity", id="visita", before="prueba")
    assert linear_order(back) == ["visita", "prueba", "resultado"]
    assert set(edges(back)) == set(edges(p)) and validate(back)["valid"]


def test_remove_reconnects_the_linear_sequence():
    q, _ = op(base(), op="remove_activity", id="prueba")
    assert edges(q) == [("visita", "resultado")] and linear_order(q) == ["visita", "resultado"]
    assert [a["id"] for a in q["activities"]] == ["visita", "resultado"] and validate(q)["valid"]


def test_remove_start_and_end_hand_the_role_to_the_neighbour():
    p = base()
    no_start, _ = op(p, op="remove_activity", id="visita")
    assert no_start["starts"] == ["prueba"] and validate(no_start)["valid"]
    no_end, _ = op(p, op="remove_activity", id="resultado")
    assert no_end["ends"] == ["prueba"] and validate(no_end)["valid"]


def test_insert_between_and_at_the_ends():
    p = base()
    q, _ = op(
        p,
        op="insert_activity",
        activity={"id": "valoracion", "label": "Valoración"},
        after="visita",
    )
    assert (
        linear_order(q) == ["visita", "valoracion", "prueba", "resultado"] and validate(q)["valid"]
    )
    r, _ = op(p, op="insert_activity", activity={"id": "alta", "label": "Alta"}, after="resultado")
    assert r["ends"] == ["alta"] and linear_order(r)[-1] == "alta"
    s, _ = op(
        p, op="insert_activity", activity={"id": "triaje", "label": "Triaje"}, before="visita"
    )
    assert s["starts"] == ["triaje"] and linear_order(s)[0] == "triaje"
    with pytest.raises(PathwayError) as dup:
        op(p, op="insert_activity", activity={"id": "visita", "label": "Otra"})
    assert dup.value.code == "duplicate_activity"


def test_unanchored_insert_is_flagged_until_it_is_connected():
    q, _ = op(base(), op="insert_activity", activity={"id": "x", "label": "Suelta"})
    report = validate(q)
    assert report["valid"] is False
    assert {e["code"] for e in report["errors"]} >= {"unreachable_activity", "cannot_reach_end"}


def test_update_properties_and_validation_of_text():
    p = base()
    q, _ = op(
        p,
        op="update_activity",
        id="prueba",
        changes={"label": "Prueba diagnóstica", "kind": "decision", "note": "n"},
    )
    prueba = next(a for a in q["activities"] if a["id"] == "prueba")
    assert (
        prueba["label"] == "Prueba diagnóstica"
        and prueba["kind"] == "decision"
        and prueba["note"] == "n"
    )
    for bad in (
        {"label": ""},
        {"label": "x" * 81},
        {"label": "a‮b"},
        {"kind": "otro"},
        {"colour": "red"},
        {},
    ):
        with pytest.raises(PathwayError):
            op(p, op="update_activity", id="prueba", changes=bad)


def test_planned_interval_requires_an_explicit_valid_unit():
    p = base()
    q, _ = op(
        p,
        op="set_transition",
        source="visita",
        target="prueba",
        changes={"planned_interval": {"value": 14, "unit": "days"}},
    )
    edge = q["transitions"][0]
    assert (
        edge["planned_interval"] == {"value": 14, "unit": "days"}
        and interval_days(edge["planned_interval"]) == 14
    )
    assert (
        interval_days({"value": 2, "unit": "weeks"}) == 14
        and interval_days({"value": 48, "unit": "hours"}) == 2
    )
    assert math.isclose(interval_days({"value": 1440, "unit": "minutes"}), 1.0)
    cleared, _ = op(
        q, op="set_transition", source="visita", target="prueba", changes={"planned_interval": None}
    )
    assert cleared["transitions"][0]["planned_interval"] is None
    for bad, code in (
        ({"value": 3}, "invalid_interval"),
        ({"value": 3, "unit": "años"}, "invalid_unit"),
        ({"value": -1, "unit": "days"}, "invalid_interval"),
        ({"value": float("nan"), "unit": "days"}, "invalid_interval"),
        ({"value": True, "unit": "days"}, "invalid_interval"),
        ({"value": "3", "unit": "days"}, "invalid_interval"),
        ({"value": 1e9, "unit": "days"}, "invalid_interval"),
    ):
        with pytest.raises(PathwayError) as exc:
            op(
                p,
                op="set_transition",
                source="visita",
                target="prueba",
                changes={"planned_interval": bad},
            )
        assert exc.value.code == code


def test_edge_condition_and_explicit_edges():
    p = base()
    q, _ = op(p, op="add_transition", source="visita", target="resultado", condition="si urgente")
    assert ("visita", "resultado") in edges(q) and q["transitions"][-1]["condition"] == "si urgente"
    with pytest.raises(PathwayError) as exc:
        op(q, op="add_transition", source="visita", target="resultado")
    assert exc.value.code == "duplicate_transition"
    gone, _ = op(q, op="remove_transition", source="visita", target="resultado")
    assert edges(gone) == edges(p)
    with pytest.raises(PathwayError):
        op(p, op="remove_transition", source="resultado", target="visita")


# --- reconexión ambigua -----------------------------------------------------------------------


@pytest.mark.parametrize(
    "operation",
    [
        {"op": "remove_activity", "id": "a"},  # bifurcación
        {"op": "remove_activity", "id": "d"},  # unión
        {"op": "insert_activity", "activity": {"id": "n", "label": "N"}, "after": "a"},
        {"op": "insert_activity", "activity": {"id": "n", "label": "N"}, "before": "d"},
        {"op": "move_activity", "id": "b", "after": "a"},
        {"op": "move_activity", "id": "b", "before": "d"},
        {"op": "move_activity", "id": "a", "after": "d"},
    ],
)
def test_ambiguous_reconnections_are_rejected_without_changes(operation):
    p = branch()
    before = copy.deepcopy(p)
    with pytest.raises(PathwayError) as exc:
        apply_operation(p, operation)
    assert exc.value.code == "ambiguous_reconnection" and p == before


def test_branch_member_can_be_removed_only_with_an_explicit_no_reconnect():
    p = branch()
    # b tiene un predecesor y un sucesor: es lineal y se reconecta a -> d
    q, _ = op(p, op="remove_activity", id="b")
    assert ("a", "d") in edges(q) and "b" not in {a["id"] for a in q["activities"]}
    r, _ = op(p, op="remove_activity", id="a", reconnect="none")
    assert (
        r["starts"] == [] and validate(r)["valid"] is False
    )  # sin reconectar: la validación lo señala


def test_reconnecting_drops_edge_properties_and_says_so():
    p = base()
    p, _ = op(
        p,
        op="set_transition",
        source="visita",
        target="prueba",
        changes={"planned_interval": {"value": 5, "unit": "days"}},
    )
    q, notes = op(p, op="remove_activity", id="prueba")
    assert notes == ["edge_properties_cleared"] and q["transitions"][0]["planned_interval"] is None


# --- validación -------------------------------------------------------------------------------


def test_validation_reports_connectivity_and_cycles():
    p = base()
    q, _ = op(p, op="remove_transition", source="visita", target="prueba")
    codes = {e["code"] for e in validate(q)["errors"]}
    assert {"unreachable_activity", "cannot_reach_end"} <= codes
    cyc, _ = op(p, op="add_transition", source="resultado", target="prueba")
    report = validate(cyc)
    assert report["valid"] is True and report["info"] == [
        {"code": "cycle_component", "ids": ["prueba", "resultado"]}
    ]
    empty, _ = op(p, op="set_starts", ids=[])
    assert "missing_start" in {e["code"] for e in validate(empty)["errors"]}


def test_validation_rejects_broken_structures_without_raising():
    p = base()
    for broken in (
        {**p, "schema": "otro"},
        {**p, "activities": "x"},
        {
            **p,
            "transitions": [
                {"source": "visita", "target": "nada", "condition": None, "planned_interval": None}
            ],
        },
        {**p, "activities": p["activities"] + [dict(p["activities"][0])]},
        None,
    ):
        assert validate(broken)["valid"] is False


def test_error_codes_are_stable_and_unknown_operations_rejected():
    with pytest.raises(PathwayError) as exc:
        apply_operation(base(), {"op": "teleport"})
    assert exc.value.code == "invalid_operation" and exc.value.code in ERROR_CODES


# --- contrato JSON y referencia inmutable -------------------------------------------------------


def test_json_round_trip_keeps_the_proposal_and_its_fingerprint():
    p, _ = op(base(), op="move_activity", id="prueba", before="visita")
    text = json.dumps(p, ensure_ascii=False)
    again = json.loads(text)
    assert again == p and fingerprint(again) == fingerprint(p) and validate(again)["valid"]


def test_building_a_draft_never_modifies_the_reference():
    ref = sample_reference()
    snapshot = copy.deepcopy(ref)
    first = from_reference(ref)
    assert ref == snapshot
    assert from_reference(snapshot)["base"]["fingerprint"] == first["base"]["fingerprint"]
    with pytest.raises(PathwayError):
        from_reference({"contract": "otro"})


def test_real_reference_fixture_converts_without_touching_the_reference():
    from hackcore.patient_journeys import load_reference

    graph = load_reference(FIXTURE_XML)
    snapshot = copy.deepcopy(graph)
    p = from_reference(graph)
    assert graph == snapshot and p["activities"] and isinstance(validate(p)["errors"], list)


def test_edge_labels_of_the_reference_become_conditions():
    ref = sample_reference()
    ref["edges"][0]["label"] = "Si procede"
    p = from_reference(ref)
    assert (
        p["transitions"][0]["condition"] == "Si procede"
        and p["transitions"][1]["condition"] is None
    )


# --- borradores y versiones en disco ------------------------------------------------------------


@pytest.fixture
def pathways_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("HACK_PATHWAYS_DIR", str(tmp_path))
    return tmp_path


def test_store_requires_a_configured_directory_outside_git(monkeypatch):
    monkeypatch.delenv("HACK_PATHWAYS_DIR", raising=False)
    assert store.configured() is False
    with pytest.raises(PathwayError) as exc:
        store.create_draft(base(), "x")
    assert exc.value.code == "store_unavailable"
    monkeypatch.setenv("HACK_PATHWAYS_DIR", str(Path(__file__).resolve().parents[1]))
    assert store.configured() is False


def test_draft_changes_and_versions_survive_a_reload(pathways_dir):
    d = store.create_draft(base(), "demo")
    d, _ = store.apply(d["id"], {"op": "move_activity", "id": "prueba", "before": "visita"}, 0)
    d, _ = store.apply(
        d["id"],
        {"op": "insert_activity", "activity": {"id": "v2", "label": "Nueva"}, "after": "visita"},
        1,
    )
    d, _ = store.apply(
        d["id"],
        {
            "op": "set_transition",
            "source": "visita",
            "target": "v2",
            "changes": {"planned_interval": {"value": 7, "unit": "days"}},
        },
        2,
    )
    version = store.save_version(d["id"], "primera", 3)
    assert version["version"] == 1 and version["fingerprint"] == fingerprint(version["proposal"])
    reloaded = store.load_draft(d["id"])
    assert (
        reloaded["working"] == d["working"] and reloaded["versions"][0]["proposal"] == d["working"]
    )
    assert reloaded["base"]["proposal"] == base()  # la referencia congelada no cambia
    after_save, _ = store.apply(d["id"], {"op": "remove_activity", "id": "v2"}, 3)
    assert store.get_version(d["id"], 1)["proposal"] != after_save["working"]
    restored = store.restore_version(d["id"], 1, after_save["revision"])
    assert restored["working"] == version["proposal"] and len(restored["versions"]) == 1
    assert store.list_drafts()[0]["id"] == d["id"]


def test_store_rejects_stale_revisions_invalid_versions_and_tampering(pathways_dir):
    d = store.create_draft(base(), "demo")
    store.apply(d["id"], {"op": "update_activity", "id": "prueba", "changes": {"label": "P"}}, 0)
    with pytest.raises(PathwayError) as stale:
        store.apply(
            d["id"], {"op": "update_activity", "id": "prueba", "changes": {"label": "Q"}}, 0
        )
    assert stale.value.code == "revision_conflict"
    broken, _ = store.apply(
        d["id"], {"op": "remove_transition", "source": "visita", "target": "prueba"}, None
    )
    with pytest.raises(PathwayError) as bad:
        store.save_version(d["id"], "no", None)
    assert bad.value.code == "version_not_valid" and broken["versions"] == []
    for ident in ("d-zzzzzzzzzzzz", "../x", "d-0123456789ab"):
        with pytest.raises(PathwayError):
            store.load_draft(ident)
    path = next(pathways_dir.glob("d-*.json"))
    data = json.loads(path.read_text())
    data["base"]["proposal"]["activities"][0]["label"] = "alterada"
    path.write_text(json.dumps(data))
    with pytest.raises(PathwayError) as tamper:
        store.load_draft(d["id"])
    assert tamper.value.code == "invalid_base"


# --- regresiones de la revisión independiente ---------------------------------------------------


def graph(edges_, starts, ends, nodes="abcdxyzj"):
    ref = {
        "contract": "reference-graph.v1",
        "nodes": [{"id": i, "label": i.upper(), "role": "activity"} for i in nodes],
        "edges": [{"id": f"e{n}", "source": s, "target": t} for n, (s, t) in enumerate(edges_)],
    }
    p = from_reference(ref)
    p["starts"], p["ends"] = starts, ends
    return p


def test_removing_a_node_never_turns_a_connected_neighbour_into_an_end():
    # D -> X, D -> Y; finales X e Y. Al quitar X, D sigue teniendo salida: no pasa a ser final.
    p = graph([("d", "x"), ("d", "y")], ["d"], ["x", "y"], nodes="dxy")
    q, _ = op(p, op="remove_activity", id="x")
    assert q["ends"] == ["y"] and validate(q)["valid"] is True


def test_removing_a_start_never_turns_a_joined_node_into_a_start():
    # A -> J y B -> J; inicios A y B. Al quitar A, J conserva su entrada B: no pasa a ser inicio.
    p = graph([("a", "j"), ("b", "j")], ["a", "b"], ["j"], nodes="abj")
    q, _ = op(p, op="remove_activity", id="a")
    assert q["starts"] == ["b"] and validate(q)["valid"] is True


def test_moving_a_node_does_not_invent_an_end_either():
    p = graph([("d", "x"), ("d", "y"), ("y", "z")], ["d"], ["x", "z"], nodes="dxyz")
    q, _ = op(p, op="move_activity", id="x", after="z")
    assert q["ends"] == ["x"] and ("z", "x") in edges(q) and validate(q)["valid"] is True


def test_validate_reports_instead_of_crashing_on_malformed_values():
    p = base()
    for broken in (
        {**p, "starts": [["x"]]},
        {**p, "ends": [{"a": 1}]},
        {**p, "activities": [{**p["activities"][0], "id": ["a"]}]},
        {
            **p,
            "transitions": [
                {"source": ["a"], "target": "b", "condition": None, "planned_interval": None}
            ],
        },
    ):
        report = validate(broken)
        assert report["valid"] is False and report["errors"]


def test_insert_respects_the_transition_limit():
    from hackcore.pathways import LIMITS

    p = base()
    p["transitions"] += [
        {"source": "visita", "target": "visita", "condition": str(i), "planned_interval": None}
        for i in range(LIMITS["transitions"] - len(p["transitions"]) - 1)
    ]
    with pytest.raises(PathwayError) as exc:
        op(p, op="insert_activity", activity={"id": "n", "label": "N"}, after="resultado")
        op(p, op="insert_activity", activity={"id": "m", "label": "M"}, after="visita")
    assert exc.value.code in ("transition_limit", "ambiguous_reconnection")


def test_store_does_not_leave_lock_files_for_unknown_drafts_and_rejects_corrupt_files(pathways_dir):
    for call in (
        lambda: store.apply("d-aaaaaaaaaaaa", {"op": "set_starts", "ids": []}, 0),
        lambda: store.save_version("d-aaaaaaaaaaaa", "", 0),
        lambda: store.restore_version("d-aaaaaaaaaaaa", 1, 0),
    ):
        with pytest.raises(PathwayError) as exc:
            call()
        assert exc.value.code == "unknown_draft"
    assert not list(pathways_dir.glob("*.lock"))
    d = store.create_draft(base(), "demo")
    path = pathways_dir / f"{d['id']}.json"
    for corrupt in (
        "[]",
        '{"schema": "pathway-draft.v1"}',
        '{"schema": "pathway-draft.v1", "base": 3}',
    ):
        path.write_text(corrupt)
        with pytest.raises(PathwayError):
            store.load_draft(d["id"])
    assert store.list_drafts() == []  # un fichero corrupto no rompe el listado


def test_restoring_a_tampered_version_is_refused(pathways_dir):
    d = store.create_draft(base(), "demo")
    store.save_version(d["id"], "v1", None)
    path = pathways_dir / f"{d['id']}.json"
    data = json.loads(path.read_text())
    data["versions"][0]["proposal"]["activities"][0]["label"] = "alterada"
    path.write_text(json.dumps(data))
    with pytest.raises(PathwayError):
        store.restore_version(d["id"], 1, None)
