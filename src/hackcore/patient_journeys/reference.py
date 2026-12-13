"""Grafo clínico de referencia (``reference-graph.v1``) desde el XML de Draw.io.

El PDF ``Colon_via_clínica.pdf`` guarda el XML original en el campo ``Subject`` de sus
metadatos, codificado como URL. Todo es local: no se envía nada a servicios externos.
La clasificación sale de la forma, el color y la estructura del grafo; es una lectura
automática del dibujo, no una validación clínica.
"""

from __future__ import annotations

import html
import re
import urllib.parse
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

REFERENCE_CONTRACT = "reference-graph.v1"

_DECORATIVE_TEXT = re.compile(
    r"^(acronims|refer[eè]ncies|notes peu|possibles complicacions|c[aà]ncer de colon)", re.I
)
_LANE_HEADERS = {"timeline", "proves, entrades i sortides", "fase o escenari"}
_ENTRY_POINTS = {
    "metge de capçalera / gestor de casos",
    "altres centres",
    "interconsulta",
    "urgències",
    "iniciativa malalt",
    "segona opinió / iniciativa malalt",
}
_SCENARIO_HEADER = re.compile(r"^Escenari (\d)\.", re.I)
_SCENARIO_REF = re.compile(r"^Escenari (\d)$", re.I)
_VISIT = re.compile(r"^(1a ?v\b|vs\b|1av\b)", re.I)
_TEST = re.compile(
    r"\b(tac|tc|rmn|pet|cea|msi|a/s)\b|colonosc|colonòsc|an[aà]l[ií]tica|ca ?19|marcador|"
    r"biomarcador|determ\. molec|ecografia|anatomia pat|ecog|q[uü]estionari",
    re.I,
)
_TREATMENT = re.compile(
    r"(quimioter|neoadjuv|tractament|cures paliatives|fertilitat|pac\b|estomaterapia)", re.I
)
_MILESTONE_DAY = re.compile(r"^dia (\d+)(?:-(\d+))?$", re.I)


def extract_xml_from_pdf(path: str | Path) -> str:
    """Lee el XML de ``/Subject``. Requiere ``pypdf`` (opcional); si falta, pasa el .xml."""
    try:
        from pypdf import PdfReader  # type: ignore[import-not-found]
    except ImportError as exc:  # pragma: no cover - depende del entorno
        raise RuntimeError(
            "pypdf no está instalado: extrae el XML y pásalo como fichero .xml"
        ) from exc
    metadata = PdfReader(str(path)).metadata
    subject = metadata.get("/Subject") if metadata else None
    if not subject:
        raise ValueError("el PDF no tiene campo Subject")
    return urllib.parse.unquote(subject)


def _label(value: str | None) -> str:
    text = re.sub(r"<[^>]+>", " ", html.unescape(value or ""))
    text = text.replace("\\(", "(").replace("\\)", ")")
    return re.sub(r"\s+", " ", text).strip()


def _style(style: str | None) -> dict[str, str]:
    out = {}
    for i, part in enumerate((style or "").split(";")):
        if "=" in part:
            k, v = part.split("=", 1)
            out[k] = v
        elif part and i == 0:
            out["_kind"] = part
    return out


def parse_drawio(xml_text: str) -> dict[str, Any]:
    root = ET.fromstring(xml_text)
    cells = {c.get("id"): c for c in root.iter("mxCell")}
    edge_cells = {i: c for i, c in cells.items() if c.get("edge") == "1"}
    edge_labels: dict[str, list[str]] = defaultdict(list)
    for c in cells.values():
        if c.get("vertex") == "1" and c.get("parent") in edge_cells and _label(c.get("value")):
            edge_labels[c.get("parent")].append(_label(c.get("value")))

    edges = []
    out_edges: dict[str, list[str]] = defaultdict(list)
    in_edges: dict[str, list[str]] = defaultdict(list)
    for eid, c in edge_cells.items():
        src, dst = c.get("source"), c.get("target")
        if not src or not dst:
            continue
        label = " ".join(edge_labels.get(eid, [])) or _label(c.get("value")) or None
        edges.append({"id": eid, "source": src, "target": dst, "label": label})
        out_edges[src].append(dst)
        in_edges[dst].append(src)

    nodes: dict[str, dict[str, Any]] = {}
    for cid, c in cells.items():
        if c.get("vertex") != "1" or c.get("parent") in edge_cells:
            continue
        label = _label(c.get("value"))
        st = _style(c.get("style"))
        shape = st.get("shape") or st.get("_kind") or "rect"
        fill = st.get("fillColor")
        role, activity_type, extra = _classify(
            label, shape, fill, st, bool(out_edges[cid]), bool(in_edges[cid])
        )
        node = {
            "id": cid,
            "label": label or None,
            "role": role,
            "shape": shape,
            "fill": fill,
            "connected": bool(out_edges[cid] or in_edges[cid]),
        }
        if activity_type:
            node["activity_type"] = activity_type
        node.update(extra)
        nodes[cid] = node

    _assign_scenarios(nodes, out_edges)
    _mark_parallel(nodes, out_edges)
    roles = Counter(n["role"] for n in nodes.values())
    return {
        "contract": REFERENCE_CONTRACT,
        "source": {"kind": "drawio", "nodes_in_xml": len(nodes), "edges_in_xml": len(edges)},
        "scenarios": sorted({n["scenario"] for n in nodes.values() if n["role"] == "scenario"}),
        "role_counts": dict(sorted(roles.items())),
        "nodes": sorted(nodes.values(), key=lambda n: n["id"]),
        "edges": sorted(edges, key=lambda e: e["id"]),
        "notes": ["Clasificación automática por forma/color/estructura; no es validación clínica."],
    }


def _classify(
    label: str, shape: str, fill: str | None, st: dict[str, str], has_out: bool, has_in: bool
):
    low = label.lower()
    extra: dict[str, Any] = {}
    if shape in ("image", "curlyBracket", "edgeLabel") or not label:
        return "decorative", None, extra
    if _DECORATIVE_TEXT.match(label) or low in _LANE_HEADERS:
        return "decorative", None, extra
    m = _SCENARIO_HEADER.match(label)
    if m and has_out:
        extra["scenario"] = int(m.group(1))
        return "scenario", None, extra
    m = _SCENARIO_REF.match(label)
    if m:
        extra["scenario"] = int(m.group(1))
        return "scenario_ref", None, extra
    if low in _ENTRY_POINTS:
        return "entry_point", None, extra
    if shape == "rhombus":
        return "decision", None, extra
    if shape == "ellipse":
        return "decision_outcome", None, extra
    if (
        fill == "#ffe6cc"
        or low.startswith(("dia ", "cada ", "+", "any ", "revisable"))
        or re.match(r"^\d+(-\d+)? anys", low)
    ):
        m = _MILESTONE_DAY.match(label)
        if m:
            extra["day_from"] = int(m.group(1))
            extra["day_to"] = int(m.group(2) or m.group(1))
        return "milestone", None, extra
    if low == "porta a porta" or low.startswith("porta a porta") or low.startswith("ric (porta"):
        return "decorative", None, extra
    if fill == "#fad9d5" or low in ("iq", "upi", "urpa", "uh") or "quirúrgic" in low:
        return "activity", "surgical", extra
    if _VISIT.match(label):
        return "activity", "visit", extra
    if "comit" in low:
        return "activity", "committee", extra
    if _TREATMENT.search(low) and not _TEST.search(low):
        return "activity", "treatment", extra
    if _TEST.search(low) or fill is None and has_in:
        return "activity", "test" if _TEST.search(low) else "other", extra
    return "activity", "other", extra


def _assign_scenarios(nodes: dict[str, dict[str, Any]], out_edges: dict[str, list[str]]) -> None:
    """Un nodo pertenece a los escenarios cuya cabecera lo alcanza sin cruzar otra cabecera."""
    headers = {n["scenario"]: i for i, n in nodes.items() if n["role"] == "scenario"}
    reach: dict[str, set[int]] = defaultdict(set)
    for number, start in headers.items():
        stack, seen = list(out_edges.get(start, [])), set()
        while stack:
            cur = stack.pop()
            if cur in seen or cur not in nodes or nodes[cur]["role"] == "scenario":
                continue
            seen.add(cur)
            reach[cur].add(number)
            if nodes[cur]["role"] != "scenario_ref":
                stack.extend(out_edges.get(cur, []))
    # Ancestros de alguna cabecera: nodos previos a la elección de escenario (tronco común).
    in_edges: dict[str, list[str]] = defaultdict(list)
    for src, targets in out_edges.items():
        for dst in targets:
            in_edges[dst].append(src)
    ancestors: set[str] = set()
    stack = [h for h in headers.values()]
    while stack:
        for prev in in_edges.get(stack.pop(), []):
            if prev not in ancestors:
                ancestors.add(prev)
                stack.append(prev)
    for i, n in nodes.items():
        skip = n["role"] in ("decorative", "scenario")
        n["scenarios"] = [] if skip else sorted(reach.get(i, set()))
        # La posición solo se afirma por estructura de aristas, nunca por geometría.
        if skip:
            n["phase"] = "none"
        elif n["scenarios"]:
            n["phase"] = "scenario"
        elif i in ancestors:
            n["phase"] = "pre_scenario"
        else:
            n["phase"] = "undetermined"


def _mark_parallel(nodes: dict[str, dict[str, Any]], out_edges: dict[str, list[str]]) -> None:
    """Un nodo que no es decisión y sale a >=2 actividades abre actividades en paralelo."""
    for src, targets in out_edges.items():
        node = nodes.get(src)
        if not node or node["role"] in ("decision", "decorative"):
            continue
        acts = [t for t in targets if t in nodes and nodes[t]["role"] == "activity"]
        if len(acts) >= 2:
            for t in acts:
                nodes[t]["parallel_group"] = src


def load_reference(path: str | Path) -> dict[str, Any]:
    p = Path(path)
    text = extract_xml_from_pdf(p) if p.suffix.lower() == ".pdf" else p.read_text(encoding="utf-8")
    return parse_drawio(text)
