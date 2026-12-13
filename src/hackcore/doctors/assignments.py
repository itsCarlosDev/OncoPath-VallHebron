"""Small assignment boundary. A real provider must replace the synthetic repository."""

from __future__ import annotations

import hashlib
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Assignment:
    doctor_id: str
    nhc: str


# Deliberately fake IDs and NHCs; never treated as an authenticated identity.
_SYNTHETIC = (
    Assignment(
        "demo-doctor-01", "5C8BC443D5C60DC1A34D561B4995AE56A99ECB06238EE36E4D3FD48F39C335D5"
    ),
    Assignment(
        "demo-doctor-01", "4044A5BDE8B0E0FCA2FAF54A5C03D010E712C388799628749A49A01C85517070"
    ),
)

# Con la cohorte de demostración (scripts/generate_demo_cohort.py) se asignan NHC ficticios de ella.
if os.environ.get("ONCOPATH_DEMO_COHORT") == "1":
    # La API solo atiende a la identidad de demostración «demo-doctor-01»: se le asigna uno de cada ocho.
    _SYNTHETIC = tuple(
        Assignment(
            "demo-doctor-01",
            hashlib.sha256(f"ONCOPATH-SYNTHETIC-DEMO-PATIENT-{number:04d}".encode())
            .hexdigest()
            .upper(),
        )
        for number in range(1, 97, 8)
    )


def assigned_nhcs(doctor_id: str, *, mode: str | None) -> tuple[str, ...]:
    """Fail closed unless the caller explicitly selects the synthetic demo."""
    if mode != "sample":
        return ()
    return tuple(a.nhc for a in _SYNTHETIC if a.doctor_id == doctor_id)
