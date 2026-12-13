"""Agregado trivial por grupo. Sustituir por la lógica del reto; mantener el patrón."""

from __future__ import annotations

from pathlib import Path

from hackcore.contracts import GroupStat
from hackcore.data.sources import connect, reader_expr


def summarize_by_group(source: Path) -> tuple[int, list[GroupStat]]:
    """Devuelve (filas totales, estadísticas por 'group' sobre 'value')."""
    con = connect()
    try:
        src = reader_expr(source)
        total = con.execute(f"SELECT count(*) FROM {src}").fetchone()[0]
        rows = con.execute(
            f'SELECT "group", count(*), sum(value), avg(value) FROM {src} '
            'GROUP BY "group" ORDER BY "group"'
        ).fetchall()
    finally:
        con.close()
    return total, [GroupStat(str(g), int(n), float(s), float(m)) for g, n, s, m in rows]
