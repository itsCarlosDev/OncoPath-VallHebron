"""Punto de entrada único. FastAPI, Streamlit y scripts llaman aquí; no duplican lógica."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from hackcore.analytics.summary import summarize_by_group
from hackcore.config import Settings
from hackcore.contracts import (
    DatasetInfo,
    DatasetList,
    DatasetProfile,
    DatasetRows,
    GeoNodes,
    GeoSuggestion,
    SummaryResult,
)
from hackcore.data import explorer, geo
from hackcore.data.explorer import RowFilter
from hackcore.data.sources import expand_source


def run_summary(source: str | Path | None = None, mode: str | None = None) -> SummaryResult:
    """Resume un dataset. Sin `source`: items.csv de tests/fixtures (sample) o HACK_DATA_ROOT."""
    settings = Settings.from_env(mode)
    path = Path(source) if source else settings.data_dir / "items.csv"
    if not path.is_absolute():
        path = settings.data_dir / path
    expand_source(path)  # falla con un mensaje claro si no existe o el glob no coincide
    total, groups = summarize_by_group(path)
    return SummaryResult(mode=settings.mode, source=path.name, row_count=total, groups=groups)


# --- Explorador de datasets (T-030): el id es opaco y la carpeta sale de la configuración. --------


def _dataset_root(mode: str | None) -> tuple[Path, str, bool]:
    settings = Settings.from_env(mode)
    return settings.data_dir, settings.mode, settings.mode == "sample"


def list_datasets(mode: str | None = None) -> DatasetList:
    root, name, synthetic = _dataset_root(mode)
    return explorer.list_datasets(root, mode=name, synthetic=synthetic)


def dataset_info(ds_id: str, mode: str | None = None, encoding: str | None = None) -> DatasetInfo:
    root, name, synthetic = _dataset_root(mode)
    return explorer.dataset_info(root, ds_id, mode=name, synthetic=synthetic, encoding=encoding)


def dataset_profile(
    ds_id: str, mode: str | None = None, encoding: str | None = None
) -> DatasetProfile:
    root, _, _ = _dataset_root(mode)
    return explorer.dataset_profile(root, ds_id, encoding=encoding)


def dataset_rows(
    ds_id: str,
    mode: str | None = None,
    *,
    offset: int = 0,
    limit: int = 50,
    search: str | None = None,
    sort: str | None = None,
    sort_dir: str | None = None,
    filters: list[RowFilter] | None = None,
    encoding: str | None = None,
) -> DatasetRows:
    root, _, _ = _dataset_root(mode)
    return explorer.dataset_rows(
        root, ds_id, offset=offset, limit=limit, search=search, sort=sort,
        sort_dir=sort_dir, filters=filters, encoding=encoding,
    )  # fmt: skip


# --- Nodos geográficos (T-031): mismo catálogo y garantías que el explorador. --------------------


def geo_suggest(ds_id: str, mode: str | None = None, encoding: str | None = None) -> GeoSuggestion:
    root, _, _ = _dataset_root(mode)
    return geo.suggest_geo_columns(root, ds_id, encoding=encoding)


def geo_nodes(ds_id: str, mode: str | None = None, **query: Any) -> GeoNodes:
    root, _, _ = _dataset_root(mode)
    return geo.geo_nodes(root, ds_id, **query)
