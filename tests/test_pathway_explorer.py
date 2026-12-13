"""Explorador visual de vías servido desde una ruta privada. Fixture sintético, nunca el real."""

from __future__ import annotations

import pytest

from hackcore.pathways import explorer_page
from hackcore.pathways.explorer_page import ENV_VAR, ExplorerPageError, load_explorer_page

SYNTHETIC = b"<!doctype html><html><body><script>const RAW_PATIENTS = []</script></body></html>"


@pytest.fixture(autouse=True)
def _isolated_env(monkeypatch):
    # Sin .env del equipo: cada prueba decide si la variable existe.
    monkeypatch.setattr(explorer_page, "load_dotenv", lambda: None)
    monkeypatch.delenv(ENV_VAR, raising=False)


def test_not_configured_fails_closed():
    with pytest.raises(ExplorerPageError) as err:
        load_explorer_page()
    assert err.value.status == 404 and ENV_VAR in err.value.message


def test_configured_file_is_served(tmp_path, monkeypatch):
    page = tmp_path / "explorer.html"
    page.write_bytes(SYNTHETIC)
    monkeypatch.setenv(ENV_VAR, str(page))
    assert load_explorer_page() == SYNTHETIC


@pytest.mark.parametrize(
    ("name", "content", "status"),
    [("explorer.txt", SYNTHETIC, 400), ("vacio.html", b"", 400), ("no-existe.html", None, 404)],
)
def test_invalid_files_are_rejected_without_leaking_the_path(
    tmp_path, monkeypatch, name, content, status
):
    page = tmp_path / name
    if content is not None:
        page.write_bytes(content)
    monkeypatch.setenv(ENV_VAR, str(page))
    with pytest.raises(ExplorerPageError) as err:
        load_explorer_page()
    assert err.value.status == status
    assert str(tmp_path) not in err.value.message


def test_relative_path_resolves_from_repo_root(monkeypatch):
    monkeypatch.setenv(ENV_VAR, "data/raw/explorer.html")
    assert explorer_page.configured_path() == explorer_page.REPO_ROOT / "data/raw/explorer.html"


def test_oversized_file_is_rejected(tmp_path, monkeypatch):
    page = tmp_path / "grande.html"
    page.write_bytes(b"x" * (explorer_page.MAX_BYTES + 1))
    monkeypatch.setenv(ENV_VAR, str(page))
    with pytest.raises(ExplorerPageError) as err:
        load_explorer_page()
    assert err.value.status == 400


def test_api_serves_html_with_isolating_headers(tmp_path, monkeypatch):
    pytest.importorskip("fastapi", reason="extra 'api' no instalado")
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from apps.pathway_explorer_api import router

    app = FastAPI()
    app.include_router(router)
    client = TestClient(app)

    assert client.get("/api/pathway-explorer").status_code == 404

    page = tmp_path / "explorer.html"
    page.write_bytes(SYNTHETIC)
    monkeypatch.setenv(ENV_VAR, str(page))
    response = client.get("/api/pathway-explorer")
    assert response.status_code == 200
    assert response.content == SYNTHETIC
    assert response.headers["content-type"].startswith("text/html")
    csp = response.headers["content-security-policy"]
    assert "connect-src 'none'" in csp and "frame-ancestors 'self'" in csp
    assert response.headers["cache-control"] == "no-store"
    assert client.head("/api/pathway-explorer").status_code == 200
