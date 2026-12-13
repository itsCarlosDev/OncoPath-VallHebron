"""Editor de vías clínicas TO-BE (VH-EDITOR-01): contrato ``tobe-proposal.v2`` y borradores.

El AS-IS observado, los registros de pacientes y la referencia original son de solo lectura: toda
operación trabaja sobre una copia de la propuesta.
"""

from hackcore.pathways.model import (
    ACTIVITY_KINDS,
    ERROR_CODES,
    LIMITS,
    PROPOSAL_SCHEMA,
    UNITS,
    PathwayError,
    fingerprint,
    from_reference,
    interval_days,
    linear_order,
    validate,
)
from hackcore.pathways.ops import OPERATIONS, apply_operation

__all__ = [
    "ACTIVITY_KINDS",
    "ERROR_CODES",
    "LIMITS",
    "OPERATIONS",
    "PROPOSAL_SCHEMA",
    "UNITS",
    "PathwayError",
    "apply_operation",
    "fingerprint",
    "from_reference",
    "interval_days",
    "linear_order",
    "validate",
]
