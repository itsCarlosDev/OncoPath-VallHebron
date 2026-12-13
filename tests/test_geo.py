"""Nodos geográficos universales (T-031): validación de coordenadas, muestreo y API.

Todos los datos son sintéticos y viven en `tmp_path`.
"""

from __future__ import annotations

import dataclasses
import json

import duckdb
import pytest

from hackcore.data import catalog, geo
from hackcore.data.catalog import DatasetQueryError
from hackcore.data.explorer import RowFilter


def put(root, name, text):
    (root / name).write_text(text, encoding="utf-8")
    entries, _ = catalog.scan(root)
    return next(e.id for e in entries if e.name == name)


def nodes(root, ds, **kw):
    kw.setdefault("lat", "lat")
    kw.setdefault("lng", "lng")
    return geo.geo_nodes(root, ds, **kw)


def test_minimal_node_needs_only_title_lat_lng(tmp_path):
    ds = put(tmp_path, "p.csv", "title,lat,lng\nPunto A,41.532,2.183\n")
    result = nodes(tmp_path, ds, title="title")
    assert result.valid == 1 and result.shown == 1 and not result.sampled
    node = result.nodes[0]
    assert (node.title, node.lat, node.lng) == ("Punto A", 41.532, 2.183)
    assert node.id == "row-1" and node.category is None and node.properties == {}
    assert result.bbox == [2.183, 41.532, 2.183, 41.532]


def test_optional_fields_properties_and_unknown_categories(tmp_path):
    ds = put(
        tmp_path,
        "p.csv",
        "id,title,lat,lng,category,status,description,temperature,observations\n"
        "point-001,Punto A,41.5,2.1,sensor,active,Sensor de prueba,23.5,12\n"
        "point-002,Punto B,41.6,2.2,zzz-nunca-vista,,,19,3\n",
    )
    result = nodes(
        tmp_path, ds, title="title", id_column="id", category="category", status="status",
        description="description", properties=["temperature", "observations"],
    )  # fmt: skip
    a, b = result.nodes
    assert a.id == "point-001" and a.category == "sensor" and a.status == "active"
    assert a.description == "Sensor de prueba"
    assert a.properties == {"temperature": 23.5, "observations": 12}
    assert b.category == "zzz-nunca-vista" and b.status is None and b.description is None


def test_invalid_coordinates_are_counted_not_drawn(tmp_path):
    ds = put(
        tmp_path,
        "p.csv",
        "lat,lng\n41.5,2.1\n,2.2\nabc,2.3\n91,2.4\n41,181\n-90,-180\n90,180\nnan,3\ninf,3\n",
    )
    result = nodes(tmp_path, ds)
    assert result.total_rows == 9
    assert result.valid == 3  # 41.5/2.1 y los dos extremos exactos
    assert result.skipped.missing == 2  # vacío y «abc»
    assert result.skipped.non_finite == 2
    assert result.skipped.out_of_range == 2
    assert result.bbox == [-180.0, -90.0, 180.0, 90.0]


def test_swapped_coordinates_are_detected_not_fixed(tmp_path):
    ds = put(tmp_path, "p.csv", "lat,lng\n2.1,41.5\n2.1,141.5\n120.5,41.5\n")
    result = nodes(tmp_path, ds)
    assert result.valid == 2  # las dos primeras son válidas tal cual (no se corrigen)
    assert result.suspected_swapped == 1  # (120.5, 41.5) sería válida al intercambiar
    assert any("intercambiadas" in w for w in result.warnings)
    assert [n.lat for n in result.nodes] == [2.1, 2.1]


def test_zero_zero_and_duplicates_warn(tmp_path):
    ds = put(tmp_path, "p.csv", "lat,lng\n0,0\n0,0\n41,2\n41,2\n41,2\n40,2\n")
    result = nodes(tmp_path, ds)
    assert result.valid == 6 and result.zero_zero == 2
    assert result.duplicate_coordinates == 3  # 6 válidos - 3 pares distintos
    assert any("(0, 0)" in w for w in result.warnings)


def test_projected_crs_is_reported_and_never_drawn(tmp_path):
    ds = put(tmp_path, "p.csv", "lat,lng\n4582000.5,431000.25\n4583000,432000\n")
    result = nodes(tmp_path, ds)
    assert result.valid == 0 and result.nodes == [] and result.bbox is None
    assert result.skipped.out_of_range == 2
    assert any("proyectadas" in w for w in result.warnings)


def test_empty_dataset_and_no_match(tmp_path):
    empty = put(tmp_path, "empty.csv", "lat,lng\n")
    assert nodes(tmp_path, empty).valid == 0
    ds = put(tmp_path, "p.csv", "name,lat,lng\nuno,41,2\ndos,42,3\n")
    result = nodes(tmp_path, ds, search="no-existe")
    assert result.total_rows == 0 and result.nodes == []
    assert any("Ninguna fila" in w for w in result.warnings)


def test_filters_and_search_apply_to_nodes(tmp_path):
    ds = put(tmp_path, "p.csv", "name,kind,lat,lng\na,x,41,2\nb,y,42,3\nc,x,43,4\n")
    result = nodes(tmp_path, ds, title="name", filters=[RowFilter("kind", "eq", "x")])
    assert [n.title for n in result.nodes] == ["a", "c"]
    assert [n.id for n in result.nodes] == ["row-1", "row-3"]  # posición en el fichero
    assert [n.row for n in result.nodes] == [1, 3]
    assert [n.title for n in nodes(tmp_path, ds, title="name", search="b").nodes] == ["b"]


def test_node_ids_are_stable_and_duplicated_ids_stay_unique(tmp_path):
    ds = put(tmp_path, "p.csv", "id,lat,lng\nk,41,2\nk,42,3\n,43,4\n")
    first = nodes(tmp_path, ds, id_column="id")
    again = nodes(tmp_path, ds, id_column="id")
    assert [n.id for n in first.nodes] == [n.id for n in again.nodes] == ["k", "k#2", "row-3"]


def test_comma_decimals_in_text_are_not_guessed(tmp_path):
    ds = put(tmp_path, "p.csv", 'lat;lng\n"41,5";"2,1"\n41.5;2.1\n')
    result = nodes(tmp_path, ds)
    assert result.valid == 1 and result.skipped.missing == 1


def test_html_in_values_is_returned_as_plain_text(tmp_path):
    payload = "<img src=x onerror=alert(1)>"
    ds = put(tmp_path, "p.csv", f'title,lat,lng\n"{payload}",41,2\n')
    node = nodes(tmp_path, ds, title="title").nodes[0]
    assert node.title == payload  # el navegador lo pinta como texto (React escapa)


def test_long_texts_are_capped(tmp_path):
    ds = put(tmp_path, "p.csv", f"title,lat,lng\n{'t' * 500},41,2\n")
    assert len(nodes(tmp_path, ds, title="title").nodes[0].title) == geo.MAX_TEXT


def test_sampling_is_deterministic_spread_and_reports_the_real_total(tmp_path):
    out = (tmp_path / "big.parquet").as_posix()
    duckdb.sql(
        "COPY (SELECT 40 + (i % 100) / 100.0 AS lat, 2 + (i % 70) / 100.0 AS lng "
        f"FROM range(12000) t(i)) TO '{out}' (FORMAT parquet)"
    )
    entries, _ = catalog.scan(tmp_path)
    ds = entries[0].id
    first = nodes(tmp_path, ds, limit=1000)
    assert first.valid == 12000 and first.shown <= 1000 and first.sampled
    assert first.shown > 500  # repartida por todo el fichero, no solo el principio
    positions = [int(n.id.removeprefix("row-")) for n in first.nodes]
    assert positions == sorted(positions) and positions[-1] > 10000
    assert [n.id for n in first.nodes] == [n.id for n in nodes(tmp_path, ds, limit=1000).nodes]
    full = nodes(tmp_path, ds, limit=10_000)
    assert full.shown == 6_000 and full.sampled  # paso 2: nunca más de `limit`
    assert not nodes(tmp_path, ds, limit=10_000, filters=[RowFilter("lat", "lt", "40.05")]).sampled


def test_invalid_requests_are_rejected_without_leaking(tmp_path):
    ds = put(tmp_path, "p.csv", "name,lat,lng,flag\nx,41,2,true\n")
    for bad in (
        {"lat": "nope"},
        {"lat": "name"},  # texto: se acepta como VARCHAR pero sus valores no serán números
        {"lng": "lat"},  # latitud y longitud iguales
        {"title": "nope"},
        {"properties": ["nope"]},
        {"properties": [f"c{i}" for i in range(21)]},
        {"limit": 0},
        {"limit": geo.MAX_NODES + 1},
    ):
        if bad == {"lat": "name"}:
            assert nodes(tmp_path, ds, **bad).valid == 0  # no numérico: todo se descarta
            continue
        with pytest.raises(DatasetQueryError) as error:
            nodes(tmp_path, ds, **bad)
        assert str(tmp_path) not in error.value.message


def test_non_scalar_and_numeric_type_checks(tmp_path):
    out = (tmp_path / "t.parquet").as_posix()
    duckdb.sql(
        f"COPY (SELECT 41.5 AS lat, 2.1 AS lng, true AS flag, [1,2] AS tags, "
        f"{{'a': 1}} AS obj) TO '{out}' (FORMAT parquet)"
    )
    entries, _ = catalog.scan(tmp_path)
    ds = entries[0].id
    with pytest.raises(DatasetQueryError):
        nodes(tmp_path, ds, lat="flag")  # booleano: no es una coordenada
    with pytest.raises(DatasetQueryError):
        nodes(tmp_path, ds, properties=["tags"])
    with pytest.raises(DatasetQueryError):
        nodes(tmp_path, ds, title="obj")


def test_hostile_column_names_are_quoted(tmp_path):
    name = 'la"t; DROP TABLE x; --'
    ds = put(tmp_path, "p.csv", f'"{name.replace(chr(34), chr(34) * 2)}",lng\n41,2\n')
    result = nodes(tmp_path, ds, lat=name)
    assert result.valid == 1 and result.nodes[0].lat == 41.0


def test_suggest_finds_columns_by_alias_and_never_half_a_pair(tmp_path):
    ds = put(
        tmp_path,
        "a.csv",
        "Nombre,Latitud,Longitud,tipo,estado,Descripcion,codigo,otro\nx,41,2,t,e,d,c1,o\n",
    )
    s = geo.suggest_geo_columns(tmp_path, ds)
    assert (s.lat, s.lng, s.title) == ("Latitud", "Longitud", "Nombre")
    assert (s.category, s.status, s.description, s.id) == (
        "tipo",
        "estado",
        "Descripcion",
        "codigo",
    )
    token = put(tmp_path, "b.csv", "pickup_latitude,pickup_longitude,x\n41,2,1\n")
    t = geo.suggest_geo_columns(tmp_path, token)
    assert (t.lat, t.lng) == ("pickup_latitude", "pickup_longitude")
    half = put(tmp_path, "c.csv", "lat,value\n41,2\n")
    h = geo.suggest_geo_columns(tmp_path, half)
    assert h.lat is None and h.lng is None
    assert set(dataclasses.asdict(h)) == {
        "dataset_id", "lat", "lng", "title", "id", "category", "status", "description",
    }  # fmt: skip


# --- API ---------------------------------------------------------------------------------------

fastapi = pytest.importorskip("fastapi", reason="extra 'api' no instalado")
from fastapi.testclient import TestClient  # noqa: E402

from apps.api import app  # noqa: E402

client = TestClient(app)


@pytest.fixture
def api_root(tmp_path, monkeypatch):
    monkeypatch.setattr("hackcore.config.load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("HACK_DATA_ROOT", str(tmp_path))
    monkeypatch.setenv("HACK_MODE", "full")
    return tmp_path


def api_id(root, name, text):
    put(root, name, text)
    body = client.get("/api/datasets").json()
    return next(d["id"] for d in body["datasets"] if d["name"] == name)


def test_api_suggest_and_nodes_round_trip(api_root):
    ds = api_id(api_root, "p.csv", "name,lat,lng,kind\nA,41.5,2.1,s\nB,,2.2,s\n")
    suggest = client.get(f"/api/datasets/{ds}/geo/suggest").json()
    assert suggest["lat"] == "lat" and suggest["lng"] == "lng" and suggest["title"] == "name"
    body = client.post(
        f"/api/datasets/{ds}/geo/nodes",
        json={"lat": "lat", "lng": "lng", "title": "name", "category": "kind"},
    ).json()
    assert body["valid"] == 1 and body["skipped"]["missing"] == 1
    assert body["nodes"][0] == {
        "id": "row-1", "row": 1, "title": "A", "lat": 41.5, "lng": 2.1, "category": "s",
        "status": None, "description": None, "properties": {},
    }  # fmt: skip
    assert json.dumps(body)  # serializable (sin NaN)


def test_api_rejects_bad_bodies_and_ids(api_root):
    ds = api_id(api_root, "p.csv", "lat,lng\n41,2\n")
    url = f"/api/datasets/{ds}/geo/nodes"
    assert client.post(url, json={"lat": "lat"}).status_code == 422  # falta lng
    assert client.post(url, json={"lat": "lat", "lng": "lng", "x": 1}).status_code == 422
    assert client.post(url, json={"lat": "lat", "lng": "lng", "limit": 10**9}).status_code == 422
    assert client.post(url, json={"lat": "lat", "lng": "lng", "limit": "5"}).status_code == 422
    ghost = client.post(url, json={"lat": "zz", "lng": "lng"})
    assert ghost.status_code == 422 and str(api_root) not in ghost.text
    assert client.get("/api/datasets/ds_00000000000000zz/geo/suggest").status_code == 422
    unknown = "/api/datasets/ds_0000000000000000/geo"
    assert client.get(f"{unknown}/suggest").status_code == 404
    assert client.post(f"{unknown}/nodes", json={"lat": "a", "lng": "b"}).status_code == 404


def test_sampling_counts_valid_rows_even_when_invalid_ones_alternate(tmp_path):
    out = (tmp_path / "alt.parquet").as_posix()
    duckdb.sql(
        "COPY (SELECT CASE WHEN i % 2 = 0 THEN NULL ELSE 40 + (i % 100) / 100.0 END AS lat, "
        f"2.0 AS lng FROM range(10) t(i)) TO '{out}' (FORMAT parquet)"
    )
    entries, _ = catalog.scan(tmp_path)
    result = nodes(tmp_path, entries[0].id, limit=2)
    assert result.valid == 5 and result.sampled
    assert result.shown == 2  # paso 3 sobre 5 válidas: la 1.ª y la 4.ª, no 0 nodos
    assert [n.row for n in result.nodes] == [2, 8]
