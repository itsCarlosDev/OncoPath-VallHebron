"""Genera web/public/models/campus-cad/campus.glb a partir del CAD 3D municipal de Barcelona.

Entrada: hojas DXF (DWG de CartoBCN convertidas con ODA File Converter, ACAD2018 DXF).
  CAD 3D © Ajuntament de Barcelona, CC BY 4.0 · huellas y numeración © OpenStreetMap (ODbL).

No forma parte de la aplicación: requiere ezdxf y pyproj.
  uv run --no-project --with ezdxf --with pyproj python scripts/build_campus_cad.py *.dxf
"""

from __future__ import annotations

import glob
import json
import math
import re
import struct
import sys
from pathlib import Path

import ezdxf
from pyproj import Transformer

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "web/public/models/campus-cad/campus.glb"
RADIUS = 700.0
# Marco del campus, el mismo que web/src/components/hospital3d/journey3d.ts (x ≈ norte, z ≈ este).
LAT0, LNG0 = 41.4278, 2.1412
KX, KY = 111_320 * math.cos(math.radians(LAT0)), 110_540
SCALE, THETA, TX, TZ = 1.015347, math.radians(-0.864119), -3.769233, 90.488964
# Desfase vertical del CAD respecto a ese marco (ver web/src/components/hospital3d/hgCad.ts).
Y_OFFSET = 22.33


# Los rótulos que muestra la aplicación original, con sus nombres de OpenStreetMap.
NAMES = {
    "1": "Hospital General",
    "2": "Hospital infantil / 3- Hospital de la dona",
    "4": "Hospital de traumatología",
    "6": "VHIR Central",
    "8": "(CEMCAT)",
    "9": "VHIR Collserola",
    "10": "(VHIO)",
    "11": "Antiga Escola d'Infermería Vall Hebron",
    "12": "Serveis funeraris Vall Hebron",
    "13": "VHIR Mediterrània",
    "14": "Genètica Clínica i Malalties Minoritàries",
    "17": "Mòdul C (Consultes Externes)",
}
# El Hospital General es una relación en OSM: contorno que contiene sus puntos.
OUTLINES = {"way/34210754": "1"}
# Edificios que las hojas CAD no traen. Se extruyen desde su huella, con las plantas que declara
# OpenStreetMap (`building:levels`, consultado el 2026-12-13): VHIR Central, aparcamiento BSM
# Sant Genís y depósito municipal.
MISSING = {"way/1227851239": 4, "way/262109340": 4, "way/34210796": 3}
FLOOR_HEIGHT = 3.5
NEIGHBOURS = 5


def campus_buildings() -> dict[str, str]:
    """Elemento OSM -> rótulo «N- Nombre», según los edificios numerados de la aplicación."""
    source = (ROOT / "web/src/lib/campusBuildings.ts").read_text("utf-8")
    found = dict(
        (osm, number.rstrip("ABC"))
        for number, osm in re.findall(
            r"b\('(\d+)[A-C]?', '[^']+', [\d.]+, [\d.]+, '((?:way|relation)/\d+)'", source
        )
        if number.rstrip("ABC") in NAMES
    )
    return {osm: f"{number}- {NAMES[number]}" for osm, number in (found | OUTLINES).items()}


def inside(x: float, y: float, ring: list[list[float]]) -> bool:
    hit = False
    for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1], strict=True):
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            hit = not hit
    return hit


def to_model(lng: float, lat: float) -> tuple[float, float]:
    north, east = (lat - LAT0) * KY, (lng - LNG0) * KX
    cos, sin = math.cos(THETA) * SCALE, math.sin(THETA) * SCALE
    return cos * north - sin * east + TX, sin * north + cos * east + TZ


def triangulate(points: list[tuple[float, float, float]]) -> list[tuple[int, int, int]]:
    """Recorte de orejas sobre el plano dominante de la cara (las cubiertas pueden ser cóncavas)."""
    count = len(points)
    if count < 3:
        return []
    normal = [0.0, 0.0, 0.0]
    for i, a in enumerate(points):
        b = points[(i + 1) % count]
        for k in range(3):
            u, v = (k + 1) % 3, (k + 2) % 3
            normal[k] += (a[u] - b[u]) * (a[v] + b[v])
    axis = max(range(3), key=lambda k: abs(normal[k]))
    u, v = (axis + 1) % 3, (axis + 2) % 3
    sign = 1.0 if normal[axis] >= 0 else -1.0
    flat = [(p[u], p[v]) for p in points]

    def cross(a, b, c) -> float:
        return sign * ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))

    ring, triangles = list(range(count)), []
    while len(ring) > 3:
        for i, current in enumerate(ring):
            prev, nxt = ring[i - 1], ring[(i + 1) % len(ring)]
            a, b, c = flat[prev], flat[current], flat[nxt]
            if cross(a, b, c) <= 1e-9:
                continue
            if any(
                flat[o] not in (a, b, c)
                and cross(a, b, flat[o]) >= 0
                and cross(b, c, flat[o]) >= 0
                and cross(c, a, flat[o]) >= 0
                for o in ring
                if o not in (prev, current, nxt)
            ):
                continue
            triangles.append((prev, current, nxt))
            del ring[i]
            break
        else:  # polígono degenerado: abanico con lo que queda
            break
    triangles.extend((ring[0], ring[i], ring[i + 1]) for i in range(1, len(ring) - 1))
    return triangles


def extrude(ring: list[tuple[float, float]], base: float, top: float):
    """Muros y cubierta de una huella, con las caras hacia fuera. Devuelve (puntos, triángulos)."""
    points: list[tuple[float, float, float]] = []
    triangles: list[tuple[int, int, int]] = []

    def normal(a, b, c) -> tuple[float, float, float]:
        u = [b[k] - a[k] for k in range(3)]
        v = [c[k] - a[k] for k in range(3)]
        return (
            u[1] * v[2] - u[2] * v[1],
            u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0],
        )

    for (ax, az), (bx, bz) in zip(ring, ring[1:] + ring[:1], strict=True):
        quad = [(ax, base, az), (bx, base, bz), (bx, top, bz), (ax, top, az)]
        n = normal(*quad[:3])
        length = math.hypot(n[0], n[2]) or 1.0
        probe = ((ax + bx) / 2 + 0.05 * n[0] / length, (az + bz) / 2 + 0.05 * n[2] / length)
        order = ((0, 2, 1), (0, 3, 2)) if inside(*probe, ring) else ((0, 1, 2), (0, 2, 3))
        start = len(points)
        points.extend(quad)
        triangles.extend(tuple(start + i for i in tri) for tri in order)
    start = len(points)
    roof = [(x, top, z) for x, z in ring]
    points.extend(roof)
    for a, b, c in triangulate(roof):
        up = normal(roof[a], roof[b], roof[c])[1] > 0
        triangles.append((start + a, start + (b if up else c), start + (c if up else b)))
    return points, triangles


def write_glb(path: Path, positions, ids, indices, buildings) -> None:
    blob = bytearray()
    views = []
    for fmt, values, target in (
        ("f", [c for p in positions for c in p], 34962),
        ("f", ids, 34962),
        ("I", indices, 34963),
    ):
        data = struct.pack(f"<{len(values)}{fmt}", *values)
        views.append(
            {"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), "target": target}
        )
        blob += data
    low = [min(p[k] for p in positions) for k in range(3)]
    high = [max(p[k] for p in positions) for k in range(3)]
    document = {
        "asset": {
            "version": "2.0",
            "generator": "scripts/build_campus_cad.py",
            "copyright": "CAD 3D © Ajuntament de Barcelona (CC BY 4.0) "
            "https://creativecommons.org/licenses/by/4.0/ · source: "
            "https://portaldades.ajuntament.barcelona.cat/mapes/146 · adapted: cropped to "
            "700 m, reprojected, triangulated; three buildings missing from the CAD extruded from "
            "OpenStreetMap footprints and levels · footprints © OpenStreetMap contributors (ODbL)",
        },
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [
            {
                "primitives": [{"attributes": {"POSITION": 0, "_BUILDING": 1}, "indices": 2}],
                "extras": {"buildings": buildings},
            }
        ],
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": views,
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5126,
                "count": len(positions),
                "type": "VEC3",
                "min": low,
                "max": high,
            },
            {"bufferView": 1, "componentType": 5126, "count": len(ids), "type": "SCALAR"},
            {"bufferView": 2, "componentType": 5125, "count": len(indices), "type": "SCALAR"},
        ],
    }
    header = json.dumps(document, ensure_ascii=False, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    blob += b"\0" * (-len(blob) % 4)
    total = 12 + 8 + len(header) + 8 + len(blob)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(
        struct.pack("<III", 0x46546C67, 2, total)
        + struct.pack("<II", len(header), 0x4E4F534A)
        + header
        + struct.pack("<II", len(blob), 0x004E4942)
        + bytes(blob)
    )


def main(sheets: list[str]) -> None:
    labels = campus_buildings()
    footprints = json.loads(
        (ROOT / "tests/fixtures/campus/campusFootprints.json").read_text("utf-8")
    )["footprints"]
    campus = [(f["outer"], labels[f["osm"]]) for f in footprints if f["osm"] in labels]
    to_lonlat = Transformer.from_crs(25831, 4326, always_xy=True)
    positions, ids, indices, buildings, seen = [], [], [], [], set()
    levels_cad: list[tuple[float, float, float, float]] = []  # centro, base y remate
    for sheet in sheets:
        for mesh in ezdxf.readfile(sheet).modelspace().query("MESH"):
            raw = [tuple(v) for v in mesh.vertices]
            lng, lat = to_lonlat.transform([v[0] for v in raw], [v[1] for v in raw])
            flat = [to_model(a, b) for a, b in zip(lng, lat, strict=True)]
            points = [(x, v[2] + Y_OFFSET, z) for (x, z), v in zip(flat, raw, strict=True)]
            cx = sum(p[0] for p in points) / len(points)
            cz = sum(p[2] for p in points) / len(points)
            if math.hypot(cx, cz) > RADIUS:
                continue
            # Las hojas vecinas repiten los edificios del límite.
            key = (round(cx), round(cz), round(min(p[1] for p in points)), len(points))
            if key in seen:
                continue
            seen.add(key)
            levels_cad.append((cx, cz, min(p[1] for p in points), max(p[1] for p in points)))
            clng, clat = sum(lng) / len(lng), sum(lat) / len(lat)
            name = next((label for ring, label in campus if inside(clng, clat, ring)), None)
            building = len(buildings)
            buildings.append({"name": name} if name else {})
            base = len(positions)
            positions.extend(points)
            ids.extend([float(building)] * len(points))
            for face in mesh.faces:
                face = list(face)
                for tri in triangulate([points[i] for i in face]):
                    indices.extend(base + face[i] for i in tri)
    by_osm = {f["osm"]: f["outer"] for f in footprints}
    for osm, levels in MISSING.items():
        ring = [to_model(lng, lat) for lng, lat in by_osm[osm]]
        if ring[0] == ring[-1]:
            ring.pop()
        # La cota la fijan los remates de cubierta que el CAD trae dentro de la huella; sin ellos,
        # el suelo de los volúmenes más próximos.
        height = levels * FLOOR_HEIGHT
        roofs = [high for x, z, _, high in levels_cad if inside(x, z, ring)]
        if roofs:
            base = max(roofs) - height
        else:
            mx, mz = (sum(p[k] for p in ring) / len(ring) for k in (0, 1))
            near = sorted(levels_cad, key=lambda v: math.hypot(v[0] - mx, v[1] - mz))[:NEIGHBOURS]
            base = sorted(v[2] for v in near)[len(near) // 2]
        points, triangles = extrude(ring, base, base + height)
        name = labels.get(osm)
        building = len(buildings)
        buildings.append({"source": "osm", **({"name": name} if name else {})})
        start = len(positions)
        positions.extend(points)
        ids.extend([float(building)] * len(points))
        indices.extend(start + i for tri in triangles for i in tri)
        print(f"extruido {osm}: {levels} plantas, cota {base:.1f} -> {base + height:.1f}")
    write_glb(OUTPUT, positions, ids, indices, buildings)
    named = sorted({b["name"] for b in buildings if "name" in b})
    sys.stdout.reconfigure(encoding="utf-8")
    print(f"{len(buildings)} volúmenes, {len(indices) // 3} triángulos, {OUTPUT.stat().st_size} B")
    print("rotulados:", named)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    found = [path for pattern in sys.argv[1:] for path in sorted(glob.glob(pattern))]
    if not found:
        raise SystemExit("Ninguna hoja DXF coincide con los argumentos.")
    main(found)
