import re
from dataclasses import fields
from pathlib import Path

import pytest

pytest.importorskip("fastapi", reason="extra 'api' no instalado")

from fastapi.testclient import TestClient  # noqa: E402

from apps.api import app  # noqa: E402
from hackcore.contracts import (  # noqa: E402
    AssistantAction,
    AssistantError,
    AssistantKpiBlock,
    AssistantResponse,
    AssistantStatus,
    AssistantTableBlock,
    AssistantTableColumn,
    AssistantToolCall,
    ClinicalAnomalyAlert,
    ClinicalAnomalyCombination,
    ClinicalAnomalyCombinations,
    ClinicalAnomalyDemo,
    ClinicalAnomalyList,
    ClinicalAnomalyReviewEvent,
    ClinicalAnomalyReviewInput,
    ClinicalAnomalyReviews,
    ClinicalAnomalyRule,
    ClinicalAnomalyRuleInput,
    ClinicalAnomalyRules,
    ClinicalAnomalyStatus,
    ClinicalAnomalySummary,
    ClinicalAnomalyThresholds,
    ColumnProfile,
    DatasetColumn,
    DatasetInfo,
    DatasetList,
    DatasetProfile,
    DatasetRows,
    DatasetSummary,
    GeoNode,
    GeoNodes,
    GeoSkipped,
    GeoSuggestion,
    GroupStat,
    SttStatusResult,
    SttTranscriptEvent,
    SummaryResult,
)

client = TestClient(app)


def test_health():
    assert client.get("/api/health").json() == {"status": "ok"}


def test_summary_matches_core_contract():
    response = client.get("/api/summary", params={"mode": "sample"})
    assert response.status_code == 200
    body = response.json()
    assert body["row_count"] == 5
    assert {g["group"] for g in body["groups"]} == {"north", "south", "center"}


def test_full_mode_without_data_root_is_400(monkeypatch):
    monkeypatch.delenv("HACK_DATA_ROOT", raising=False)
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    response = client.get("/api/summary", params={"mode": "full"})
    assert response.status_code == 400
    assert "HACK_DATA_ROOT" in response.json()["detail"]


def test_summary_exact_body_for_sample():
    response = client.get("/api/summary", params={"mode": "sample"})
    assert response.json() == {
        "mode": "sample",
        "source": "items.csv",
        "row_count": 5,
        "groups": [
            {"group": "center", "count": 1, "total": 25.0, "mean": 25.0},
            {"group": "north", "count": 2, "total": 77.0, "mean": 38.5},
            {"group": "south", "count": 2, "total": 30.0, "mean": 15.0},
        ],
    }


def test_invalid_mode_is_400_with_readable_detail():
    response = client.get("/api/summary", params={"mode": "huge"})
    assert response.status_code == 400
    assert "no válido" in response.json()["detail"]


def _ts_interface_fields(source: str, name: str) -> set[str]:
    match = re.search(rf"export interface {name}(?: extends ([\w, ]+))? \{{(.*?)\}}", source, re.S)
    parents, body = match.groups()
    names = set(re.findall(r"^\s*(\w+)\??\s*:", body, re.M))
    if parents:
        for parent in parents.split(", "):
            names.update(_ts_interface_fields(source, parent))
    return names


def test_assistant_route_ids_match_between_python_and_ts():
    from hackcore.contracts import ASSISTANT_ROUTE_IDS, ASSISTANT_VERSION

    path = Path(__file__).parents[1] / "web" / "src" / "lib" / "contracts.ts"
    ts = path.read_text(encoding="utf-8")
    ids = re.search(r"ASSISTANT_ROUTE_IDS: readonly string\[\] = \[(.*?)\]", ts).group(1)
    assert tuple(re.findall(r"'(\w+)'", ids)) == ASSISTANT_ROUTE_IDS
    assert f"ASSISTANT_VERSION = {ASSISTANT_VERSION}" in ts


def test_ts_contract_mirrors_python_dataclasses():
    """El typecheck no valida la red: al menos los nombres de campos deben coincidir."""
    ts = (Path(__file__).parents[1] / "web" / "src" / "lib" / "contracts.ts").read_text(
        encoding="utf-8"
    )
    for cls in (
        GroupStat,
        SummaryResult,
        SttStatusResult,
        SttTranscriptEvent,
        AssistantToolCall,
        AssistantKpiBlock,
        AssistantTableColumn,
        AssistantTableBlock,
        AssistantAction,
        AssistantError,
        AssistantResponse,
        AssistantStatus,
        DatasetSummary,
        DatasetList,
        DatasetColumn,
        DatasetInfo,
        ColumnProfile,
        DatasetProfile,
        DatasetRows,
        GeoSuggestion,
        GeoNode,
        GeoSkipped,
        GeoNodes,
        ClinicalAnomalyAlert,
        ClinicalAnomalyCombination,
        ClinicalAnomalyCombinations,
        ClinicalAnomalyDemo,
        ClinicalAnomalyList,
        ClinicalAnomalyReviewEvent,
        ClinicalAnomalyReviewInput,
        ClinicalAnomalyReviews,
        ClinicalAnomalyRule,
        ClinicalAnomalyRuleInput,
        ClinicalAnomalyRules,
        ClinicalAnomalyStatus,
        ClinicalAnomalySummary,
        ClinicalAnomalyThresholds,
    ):
        assert _ts_interface_fields(ts, cls.__name__) == {f.name for f in fields(cls)}
