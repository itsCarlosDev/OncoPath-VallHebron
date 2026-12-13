"""Ingesta documental local opcional (PDF/DOCX/PPTX -> Markdown con MarkItDown).

El núcleo no depende de MarkItDown: se importa de forma perezosa y solo con el extra `docs`.
"""

from hackcore.documents.safety import DocumentError
from hackcore.documents.service import (
    ConversionResult,
    Converter,
    DocumentStore,
    MarkItDownConverter,
    outline,
    section,
    settings_from_env,
)

__all__ = [
    "ConversionResult",
    "Converter",
    "DocumentError",
    "DocumentStore",
    "MarkItDownConverter",
    "outline",
    "section",
    "settings_from_env",
]
