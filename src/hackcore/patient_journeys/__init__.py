"""Recorridos clínicos individuales (process mining por paciente). Ver docs/PATIENT_JOURNEYS.md."""

from .adapters import SchemaError, read_cmbd, read_prestacions
from .compare import compare_journey
from .engine import JourneyIndex, build_index
from .reference import load_reference, parse_drawio

__all__ = [
    "JourneyIndex",
    "SchemaError",
    "build_index",
    "compare_journey",
    "load_reference",
    "parse_drawio",
    "read_cmbd",
    "read_prestacions",
]
