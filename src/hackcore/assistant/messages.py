"""Textos de plantilla del asistente (es/ca/en). Todo texto con cifras se construye aquí, en local.

Un idioma desconocido o ausente cae a español. Los avisos técnicos del proveedor siguen en español.
"""

from __future__ import annotations

LANGS = ("es", "ca", "en")

# (singular, plural)
WORDS = {
    "es": {"row": ("fila", "filas"), "group": ("grupo", "grupos")},
    "ca": {"row": ("fila", "files"), "group": ("grup", "grups")},
    "en": {"row": ("row", "rows"), "group": ("group", "groups")},
}

TEXT = {
    "es": {
        "summary": "El conjunto «{source}» (modo {mode}) tiene {rows} {row_word} en {n} "
        "{group_word}; el total acumulado es {total}.",
        "no_rows": "El conjunto de datos no contiene filas.",
        "no_groups": "El conjunto de datos no contiene grupos.",
        "group_empty": "Ese grupo no tiene filas.",
        "kpi_rows": "Filas",
        "kpi_groups": "Grupos",
        "kpi_total_acc": "Total acumulado",
        "kpi_total_acc_hint": "Suma de los totales por grupo",
        "kpi_total": "Total",
        "kpi_mean": "Media",
        "summary_caption": "Resumen por grupo",
        "col_group": "Grupo",
        "col_total": "Total",
        "col_mean": "Media",
        "group_detail": "Grupo {group}: {count} {row_word}, total {total} y media {mean}.",
        "top": "Top {n} {group_word} por {metric}: {items}.",
        "top_caption": "Top por {metric}",
        "metric_total": "total",
        "metric_mean": "media",
        "metric_count": "número de filas",
        "map_answer": "Puedes abrir el mapa. {note}",
        "map_note": "La vista de mapa usa datos geográficos sintéticos de demostración; "
        "el dataset actual no tiene coordenadas.",
        "map_label": "Ver en mapa",
        "no_match": "No tengo una consulta para eso. Puedo: resumir el conjunto de datos, dar el "
        "detalle de un grupo (por ejemplo «grupo north»), mostrar el top de grupos y abrir el "
        "mapa.",
        "tool_failed": "No se pudo calcular la consulta.",
    },
    "ca": {
        "summary": "El conjunt «{source}» (mode {mode}) té {rows} {row_word} en {n} "
        "{group_word}; el total acumulat és {total}.",
        "no_rows": "El conjunt de dades no conté files.",
        "no_groups": "El conjunt de dades no conté grups.",
        "group_empty": "Aquest grup no té files.",
        "kpi_rows": "Files",
        "kpi_groups": "Grups",
        "kpi_total_acc": "Total acumulat",
        "kpi_total_acc_hint": "Suma dels totals per grup",
        "kpi_total": "Total",
        "kpi_mean": "Mitjana",
        "summary_caption": "Resum per grup",
        "col_group": "Grup",
        "col_total": "Total",
        "col_mean": "Mitjana",
        "group_detail": "Grup {group}: {count} {row_word}, total {total} i mitjana {mean}.",
        "top": "Top {n} {group_word} per {metric}: {items}.",
        "top_caption": "Top per {metric}",
        "metric_total": "total",
        "metric_mean": "mitjana",
        "metric_count": "nombre de files",
        "map_answer": "Pots obrir el mapa. {note}",
        "map_note": "La vista de mapa fa servir dades geogràfiques sintètiques de demostració; "
        "el conjunt de dades actual no té coordenades.",
        "map_label": "Veure al mapa",
        "no_match": "No tinc cap consulta per a això. Puc: resumir el conjunt de dades, donar el "
        "detall d'un grup (per exemple «grup north»), mostrar el top de grups i obrir el mapa.",
        "tool_failed": "No s'ha pogut calcular la consulta.",
    },
    "en": {
        "summary": 'The dataset "{source}" (mode {mode}) has {rows} {row_word} in {n} '
        "{group_word}; the accumulated total is {total}.",
        "no_rows": "The dataset contains no rows.",
        "no_groups": "The dataset contains no groups.",
        "group_empty": "That group has no rows.",
        "kpi_rows": "Rows",
        "kpi_groups": "Groups",
        "kpi_total_acc": "Accumulated total",
        "kpi_total_acc_hint": "Sum of the per-group totals",
        "kpi_total": "Total",
        "kpi_mean": "Mean",
        "summary_caption": "Summary by group",
        "col_group": "Group",
        "col_total": "Total",
        "col_mean": "Mean",
        "group_detail": "Group {group}: {count} {row_word}, total {total} and mean {mean}.",
        "top": "Top {n} {group_word} by {metric}: {items}.",
        "top_caption": "Top by {metric}",
        "metric_total": "total",
        "metric_mean": "mean",
        "metric_count": "row count",
        "map_answer": "You can open the map. {note}",
        "map_note": "The map view uses synthetic demo geodata; the current dataset has no "
        "coordinates.",
        "map_label": "View on map",
        "no_match": "I have no query for that. I can: summarize the dataset, give the detail of a "
        'group (for example "group north"), show the top groups and open the map.',
        "tool_failed": "The query could not be computed.",
    },
}


def norm_lang(lang: str | None) -> str:
    return lang if lang in LANGS else "es"


def t(lang: str, key: str, **values: object) -> str:
    return TEXT[norm_lang(lang)][key].format(**values)


def word(lang: str, name: str, count: int) -> str:
    one, many = WORDS[norm_lang(lang)][name]
    return one if count == 1 else many
