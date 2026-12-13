"""hackcore: lógica de datos reutilizable, independiente de cualquier interfaz."""

from hackcore.contracts import GroupStat, SummaryResult
from hackcore.pipeline import run_summary

__all__ = ["GroupStat", "SummaryResult", "run_summary"]
