"""API del explorador de datasets (T-030): contrato, límites y no filtración de información."""

from __future__ import annotations

import json

import pytest

pytest.importorskip("fastapi", reason="extra 'api' no instalado")

from fastapi.testclient import TestClient  # noqa: E402

from apps.api import app  # noqa: E402

client = TestClient(app)


@pytest.fixture
def data_root(tmp_path, monkeypatch):
    (tmp_path / "ventas.csv").write_text(
        "id,zona,importe\n1,norte,10.5\n2,sur,\n3,norte,7\n", encoding="utf-8"
    )
    (tmp_path / "otro").mkdir()
    (tmp_path / "otro" / "x.jsonl").write_text('{"a": 1}\n{"a": 2}\n', encoding="utf-8")
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("HACK_DATA_ROOT", str(tmp_path))
    monkeypatch.setenv("HACK_MODE", "full")
    return tmp_path


def first_id(name="ventas.csv"):
    body = client.get("/api/datasets").json()
    return next(d["id"] for d in body["datasets"] if d["name"] == name)


def test_sample_mode_lists_synthetic_fixtures():
    body = client.get("/api/datasets", params={"mode": "sample"}).json()
    assert body["mode"] == "sample" and body["synthetic"] is True
    assert {"items.csv", "eventos.csv"} <= {d["name"] for d in body["datasets"]}


def test_sample_nodes_fixture_drives_table_and_map():
    listing = client.get("/api/datasets", params={"mode": "sample"})
    assert listing.status_code == 200 and listing.json()["synthetic"] is True
    dataset = next(d for d in listing.json()["datasets"] if d["name"] == "nodos.csv")
    url = f"/api/datasets/{dataset['id']}"
    rows = client.post(f"{url}/rows", params={"mode": "sample"}, json={"limit": 10})
    assert rows.status_code == 200
    assert rows.json()["total"] == 10
    assert rows.json()["rows"][0][:4] == ["n-01", "Punto A", 41.3874, 2.1686]
    nodes = client.post(
        f"{url}/geo/nodes",
        params={"mode": "sample"},
        json={"lat": "latitud", "lng": "longitud", "title": "nombre", "id_column": "id"},
    )
    assert nodes.status_code == 200
    data = nodes.json()
    assert (data["total_rows"], data["valid"], data["shown"], data["skipped"]["missing"]) == (
        10,
        9,
        9,
        1,
    )
    assert data["nodes"][0]["title"] == "Punto A"
    assert (data["nodes"][0]["lng"], data["nodes"][0]["lat"]) == (2.1686, 41.3874)


def test_full_mode_without_root_is_400(monkeypatch):
    monkeypatch.delenv("HACK_DATA_ROOT", raising=False)
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    response = client.get("/api/datasets", params={"mode": "full"})
    assert response.status_code == 400 and "HACK_DATA_ROOT" in response.json()["detail"]


def test_list_info_profile_rows(data_root):
    listing = client.get("/api/datasets").json()
    assert listing["mode"] == "full" and listing["synthetic"] is False and not listing["truncated"]
    assert [d["name"] for d in listing["datasets"]] == ["otro/x.jsonl", "ventas.csv"]
    ds = first_id()
    info = client.get(f"/api/datasets/{ds}").json()
    assert info["row_count"] == 3 and info["row_count_exact"] is True
    assert [c["name"] for c in info["columns"]] == ["id", "zona", "importe"]
    profile = client.get(f"/api/datasets/{ds}/profile").json()
    assert profile["scope"] == "exact"
    assert next(c for c in profile["columns"] if c["name"] == "importe")["nulls"] == 1
    page = client.post(
        f"/api/datasets/{ds}/rows",
        json={"limit": 2, "sort": "importe", "sort_dir": "desc", "search": "norte"},
    ).json()
    assert page["total"] == 2 and page["rows"] == [[1, "norte", 10.5], [3, "norte", 7.0]]
    assert page["stable_order"] is True


def test_no_absolute_paths_in_any_response(data_root):
    ds = first_id()
    texts = [
        client.get("/api/datasets").text,
        client.get(f"/api/datasets/{ds}").text,
        client.get(f"/api/datasets/{ds}/profile").text,
        client.post(f"/api/datasets/{ds}/rows", json={}).text,
        client.get("/api/datasets/ds_0000000000000000").text,
        client.post(f"/api/datasets/{ds}/rows", json={"sort": "nope"}).text,
    ]
    for text in texts:
        assert str(data_root) not in text and str(data_root).replace("\\", "/") not in text


def test_unknown_and_malformed_ids(data_root):
    assert client.get("/api/datasets/ds_0000000000000000").status_code == 404
    assert client.get("/api/datasets/ds_0000000000000000/profile").status_code == 404
    assert client.post("/api/datasets/ds_0000000000000000/rows", json={}).status_code == 404
    for bad in (
        "..",
        "ventas.csv",
        "ds_ZZZZ",
        "%2e%2e%2f%2e%2e%2fetc%2fpasswd",
        "..%5c..%5cwin.ini",
    ):
        response = client.get(f"/api/datasets/{bad}")
        assert response.status_code in (404, 422)
        assert str(data_root) not in response.text


def test_path_like_dataset_parameters_are_not_accepted(data_root):
    ds = first_id()
    for extra in ({"path": "C:/Windows/win.ini"}, {"source": "../secret.csv"}, {"sql": "select 1"}):
        response = client.post(f"/api/datasets/{ds}/rows", json=extra)
        assert response.status_code == 422


@pytest.mark.parametrize(
    "body",
    [
        {"offset": -1}, {"offset": 10_000_001}, {"limit": 0}, {"limit": 201}, {"limit": "x"},
        {"sort_dir": "up"}, {"search": "x" * 201}, {"encoding": "ebcdic"},
        {"filters": [{"column": "id", "op": "like", "value": "1"}]},
        {"filters": [{"column": "id", "op": "eq", "value": "1"}] * 9},
        {"filters": [{"column": "id", "op": "eq", "value": "1", "extra": 1}]},
    ],
)  # fmt: skip
def test_invalid_bodies_are_422_without_echo(data_root, body):
    ds = first_id()
    secret = "SECRET-NEEDLE-123"
    body = {
        **body,
        "search": body.get("search", secret) if "search" not in body else body["search"],
    }
    response = client.post(f"/api/datasets/{ds}/rows", json=body)
    assert response.status_code == 422
    assert secret not in response.text


def test_semantic_errors_are_422_with_message(data_root):
    ds = first_id()
    response = client.post(f"/api/datasets/{ds}/rows", json={"sort": "no_existe"})
    assert response.status_code == 422 and "no existe" in response.json()["detail"]
    response = client.post(
        f"/api/datasets/{ds}/rows",
        json={"filters": [{"column": "id", "op": "eq", "value": "abc"}]},
    )
    assert response.status_code == 422 and "tipo" in response.json()["detail"]


def test_sql_injection_attempts_are_inert(data_root):
    ds = first_id()
    for needle in ("'; DROP TABLE ventas; --", '" OR 1=1 --', "%", "\\"):
        body = {"filters": [{"column": "zona", "op": "eq", "value": needle}]}
        assert client.post(f"/api/datasets/{ds}/rows", json=body).json()["total"] == 0
        assert client.post(f"/api/datasets/{ds}/rows", json={"search": needle}).status_code == 200
    bad_column = client.post(f"/api/datasets/{ds}/rows", json={"sort": 'id"; DROP TABLE x; --'})
    assert bad_column.status_code == 422
    assert client.post(f"/api/datasets/{ds}/rows", json={}).json()["total"] == 3


def test_oversized_body_is_413(data_root):
    ds = first_id()
    big = json.dumps({"search": "a" * 20_000})
    response = client.post(
        f"/api/datasets/{ds}/rows", content=big, headers={"content-type": "application/json"}
    )
    assert response.status_code == 413


def test_foreign_host_header_is_rejected(data_root):
    response = client.get("/api/datasets", headers={"host": "evil.example"})
    assert response.status_code == 400


def test_encoding_query_parameter(data_root):
    (data_root / "viejo.csv").write_bytes("id;nombre\n1;Niño\n".encode("latin-1"))
    ds = first_id("viejo.csv")
    assert client.get(f"/api/datasets/{ds}").status_code == 422  # UTF-8 inválido
    info = client.get(f"/api/datasets/{ds}", params={"encoding": "latin-1"})
    assert info.status_code == 200 and info.json()["encoding"] == "latin-1"
    page = client.post(f"/api/datasets/{ds}/rows", json={"encoding": "latin-1"}).json()
    assert page["rows"] == [[1, "Niño"]]
    assert client.get(f"/api/datasets/{ds}", params={"encoding": "x"}).status_code == 422


def test_loose_numbers_are_rejected(data_root):
    ds = first_id()
    for body in ({"limit": True}, {"limit": "5"}, {"offset": 1.5}):
        assert client.post(f"/api/datasets/{ds}/rows", json=body).status_code == 422


def test_missing_data_root_error_hides_the_path(tmp_path, monkeypatch):
    missing = tmp_path / "no-existe-secreto"
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("HACK_DATA_ROOT", str(missing))
    response = client.get("/api/datasets", params={"mode": "full"})
    assert response.status_code == 400
    assert "no-existe-secreto" not in response.text and str(tmp_path) not in response.text
