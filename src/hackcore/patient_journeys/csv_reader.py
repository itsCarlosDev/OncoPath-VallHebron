"""Único lector CSV (``;``) de entradas de recorridos y de salidas de limpieza.

Reglas, sin perder filas válidas ni abortar por un registro malo:

- La cabecera exige las columnas requeridas; si faltan es un ``SchemaError`` (fichero, no fila).
- Una fila con **menos** campos se intenta reparar con la siguiente solo si ambas son fragmentos
  de un mismo registro partido por un salto de línea sin comillas (``len(a) + len(b) - 1 ==``
  ancho). Si no, se conserva rellenada con vacíos (``padded``): nunca se absorbe una fila válida.
- Una fila con **más** campos está desplazada y no es fiable: se rechaza con motivo y número de
  fila (``rejected``); el resto continúa. Las filas vacías no cuentan.
- No se deduplica nada: una prestación repetida es un evento legítimo.
- ``ReadReport`` informa de aceptadas, reparadas, rellenadas y rechazadas con fuente y fila.
"""

from __future__ import annotations

import csv
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from pathlib import Path


class SchemaError(ValueError):
    """El fichero no tiene las columnas que exige el contrato de entrada."""


@dataclass
class ReadReport:
    source: str = ""
    accepted: int = 0
    repaired: list[int] = field(default_factory=list)
    padded: list[int] = field(default_factory=list)
    rejected: list[dict[str, object]] = field(default_factory=list)

    def as_dict(self) -> dict[str, object]:
        return {
            "source": self.source,
            "rows_accepted": self.accepted,
            "rows_repaired": len(self.repaired),
            "rows_padded": len(self.padded),
            "rows_rejected": len(self.rejected),
            "repaired_rows": self.repaired,
            "padded_rows": self.padded,
            "rejected": self.rejected,
        }


def read_delimited(
    path: str | Path,
    *,
    encoding: str,
    required: Iterable[str],
    report: ReadReport | None = None,
    delimiter: str = ";",
) -> Iterator[tuple[int, dict[str, str]]]:
    """Itera ``(número_de_registro, fila)``; el registro 1 es el primero tras la cabecera."""
    report = report if report is not None else ReadReport()
    report.source = Path(path).name
    with open(path, newline="", encoding=encoding) as handle:
        reader = csv.reader(handle, delimiter=delimiter)
        header = [h.strip() for h in next(reader, [])]
        missing = [c for c in required if c not in header]
        if missing:
            raise SchemaError(f"{Path(path).name}: faltan columnas {missing}")
        width = len(header)
        number = 0
        pending: tuple[int, list[str]] | None = None

        def emit(n: int, values: list[str], padded: bool) -> tuple[int, dict[str, str]]:
            if padded:
                report.padded.append(n)
                values = values + [""] * (width - len(values))
            report.accepted += 1
            return n, dict(zip(header, values, strict=True))

        for values in reader:
            if not values:
                continue
            if pending is not None:
                first_no, first = pending
                if len(first) + len(values) - 1 == width:
                    report.repaired.append(first_no)
                    pending = None
                    yield emit(first_no, [*first[:-1], first[-1] + values[0], *values[1:]], False)
                    continue
                pending = None
                yield emit(first_no, first, True)
            number += 1
            if len(values) > width:
                report.rejected.append(
                    {"row": number, "reason": "extra_fields", "fields": len(values)}
                )
            elif len(values) < width:
                pending = (number, values)
            else:
                yield emit(number, values, False)
        if pending is not None:
            yield emit(pending[0], pending[1], True)
