"""Explorador visual de vías (HTML autónomo) servido desde una ruta privada, nunca desde Git.

El HTML del equipo lleva embebidos datos agregados de pacientes reales, así que no se versiona
ni se copia a ``web/public``. Se localiza con ``HACK_PATHWAY_EXPLORER_HTML`` (ruta a un fichero
``.html`` fuera del repositorio o en ``data/raw``), igual que ``HACK_PATIENTS_SOURCE`` localiza
las prestaciones. Sin la variable el explorador no está disponible y la API responde 404.
"""

from __future__ import annotations

import os
from pathlib import Path

from hackcore.config import REPO_ROOT, load_dotenv

ENV_VAR = "HACK_PATHWAY_EXPLORER_HTML"
MAX_BYTES = (
    5 * 1024 * 1024
)  # el HTML de referencia ocupa ~200 KB; el tope evita servir algo inesperado


class ExplorerPageError(Exception):
    """Fallo con un mensaje apto para el navegador: nunca incluye la ruta configurada."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def configured_path() -> Path | None:
    """Ruta configurada, o ``None`` si la variable no está definida."""
    load_dotenv()
    raw = os.environ.get(ENV_VAR, "").strip().strip("\"'")
    if not raw:
        return None
    path = Path(raw).expanduser()
    # Igual que HACK_DATA_ROOT: una ruta relativa se resuelve una vez desde la raíz del repo.
    return path if path.is_absolute() else REPO_ROOT / path


def load_explorer_page() -> bytes:
    """Contenido del HTML configurado. Falla cerrado si falta la variable o el fichero no vale."""
    path = configured_path()
    if path is None:
        raise ExplorerPageError(
            404, f"Explorador de vías no configurado: define {ENV_VAR} con la ruta al HTML."
        )
    if path.suffix.lower() not in (".html", ".htm"):
        raise ExplorerPageError(400, f"{ENV_VAR} debe apuntar a un fichero .html.")
    if not path.is_file():
        raise ExplorerPageError(404, f"No se encuentra el fichero indicado en {ENV_VAR}.")
    size = path.stat().st_size
    if size == 0 or size > MAX_BYTES:
        raise ExplorerPageError(400, "El HTML del explorador está vacío o supera 5 MB.")
    return path.read_bytes()
