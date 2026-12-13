"""Lectura de decisiones por color de un Excel revisado (opcional; requiere ``openpyxl``).

Port fiel de la lógica de color de ``limpiar_excel_colores.py`` (preservado fuera de Git): color
efectivo con tema/tinte, familia verde/rojo/amarillo y rechazo de formato condicional. ``openpyxl``
no es dependencia del proyecto: se importa solo al leer un Excel y falla con mensaje accionable.
"""

from __future__ import annotations

import colorsys
import re
import zipfile
from collections.abc import Iterator, Sequence
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

from hackcore.data.ingestion.rules import DEFAULT_KEY_FIELDS, IngestionError

_NS = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main"}


def theme_colors(theme_xml: bytes | None) -> list[str | None]:
    if not theme_xml:
        return []
    scheme = ET.fromstring(theme_xml).find(".//a:clrScheme", _NS)
    if scheme is None:
        return []
    order = ["lt1", "dk1", "lt2", "dk2", *[f"accent{i}" for i in range(1, 7)], "hlink", "folHlink"]
    values: list[str | None] = []
    for name in order:
        node = scheme.find("a:" + name, _NS)
        child = next(iter(node), None) if node is not None else None
        values.append((child.get("lastClr") or child.get("val")) if child is not None else None)
    return values


def effective_rgb(color: Any, theme: Sequence[str | None], palette: Sequence[str]) -> str | None:
    if color is None:
        return None
    kind = color.type
    if kind == "rgb":
        value = color.rgb
    elif kind == "theme":
        value = theme[color.theme] if 0 <= color.theme < len(theme) else None
    elif kind == "indexed":
        ok = 0 <= color.indexed < min(len(palette), 64)
        value = palette[color.indexed] if ok else None
    elif kind == "auto":
        return None
    else:
        return "?"
    if not isinstance(value, str) or not re.fullmatch(r"[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8}", value):
        return "?"
    rgb = value[-6:].upper()
    tint = color.tint or 0
    if tint:
        r, g, b = (int(rgb[i : i + 2], 16) / 255 for i in (0, 2, 4))
        h, lum, s = colorsys.rgb_to_hls(r, g, b)
        lum = lum * (1 + tint) if tint < 0 else lum + (1 - lum) * tint
        red, green, blue = colorsys.hls_to_rgb(h, max(0, min(1, lum)), s)
        rgb = "".join(f"{round(x * 255):02X}" for x in (red, green, blue))
    return rgb


def family(rgb: str | None) -> str:
    """Estado de color: VERDE, ROJO, AMARILLO, SIN_COLOR o COLOR_DESCONOCIDO."""
    if rgb is None or rgb in ("FFFFFF", "000000"):
        return "SIN_COLOR"
    if rgb == "?":
        return "COLOR_DESCONOCIDO"
    r, g, b = (int(rgb[i : i + 2], 16) / 255 for i in (0, 2, 4))
    h, s, v = colorsys.rgb_to_hsv(r, g, b)
    h *= 360
    if s < 0.10 or v < 0.15:
        return "COLOR_DESCONOCIDO"
    if h <= 15 or h >= 345:
        return "ROJO"
    if 40 <= h <= 70:
        return "AMARILLO"
    if 75 <= h <= 165:
        return "VERDE"
    return "COLOR_DESCONOCIDO"


def has_conditional_format(path: Path) -> bool:
    """El color mostrado puede depender de reglas que no se evalúan: se rechaza el fichero."""
    with zipfile.ZipFile(path) as archive:
        for name in archive.namelist():
            if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", name) and (
                b"conditionalFormatting" in archive.read(name)
            ):
                return True
    return False


def read_marked_rows(
    path: str | Path,
    *,
    sheet: str | None = None,
    color_column: str = DEFAULT_KEY_FIELDS[0],
    header_row: int = 1,
) -> Iterator[tuple[dict[str, str], str]]:
    """Itera ``(fila, estado_de_color)`` de un Excel de relleno manual, solo lectura."""
    try:
        from openpyxl import load_workbook
        from openpyxl.styles.colors import COLOR_INDEX
    except ImportError:
        raise IngestionError("Falta openpyxl: instálalo localmente para leer el Excel.") from None
    file = Path(path).resolve()
    if file.suffix.lower() not in (".xlsx", ".xlsm") or not file.is_file():
        raise IngestionError("Se necesita el Excel original .xlsx/.xlsm.")
    try:
        conditional = has_conditional_format(file)
    except (zipfile.BadZipFile, OSError):
        raise IngestionError("El fichero no es un Excel .xlsx válido.") from None
    if conditional:
        raise IngestionError("Formato condicional: convierte las reglas a rellenos fijos.")
    wb = load_workbook(file, read_only=True, data_only=True, keep_links=False)
    try:
        ws = wb[sheet] if sheet else wb.worksheets[0]
        rows = ws.iter_rows(min_row=header_row)
        headers = [str(c.value).strip() if c.value is not None else "" for c in next(rows)]
        if color_column not in headers:
            raise IngestionError(f"No existe la columna de color {color_column}.")
        idx = headers.index(color_column)
        theme = theme_colors(wb.loaded_theme)
        palette = getattr(wb, "_colors", None) or COLOR_INDEX
        for cells in rows:
            values = ["" if c.value is None else str(c.value) for c in cells[: len(headers)]]
            if not any(values):
                continue
            fill = cells[idx].fill
            pattern = getattr(fill, "patternType", None)
            if pattern != "solid":
                state = "COLOR_DESCONOCIDO" if pattern else "SIN_COLOR"
            else:
                state = family(effective_rgb(fill.fgColor, theme, palette))
            yield dict(zip(headers, values, strict=False)), state
    finally:
        wb.close()
