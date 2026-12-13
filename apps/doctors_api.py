"""Doctor assigned-patient adapter. Demo identity is explicitly synthetic, never auth."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Path, Query

from hackcore.doctors.assignments import assigned_nhcs
from hackcore.patients.journeys import PatientFilters, list_patients, patient_journey

router = APIRouter(prefix="/api/doctors", tags=["doctors"])


@router.get("/me/patients")
def my_patients(
    doctor_id: str = Query(min_length=1, max_length=80),
    mode: str | None = None,
    search: str | None = Query(default=None, max_length=80),
) -> dict:
    """Synthetic demonstration only. Production must pass identity from auth middleware."""
    if mode != "sample" or not doctor_id.startswith("demo-"):
        raise HTTPException(
            status_code=403,
            detail=(
                "Identidad médica autenticada requerida; demo sintética disponible "
                "con mode=sample"
            ),
        )
    codes = assigned_nhcs(doctor_id, mode=mode)
    if search:
        codes = tuple(nhc for nhc in codes if search.casefold() in nhc.casefold())
    rows = list_patients(PatientFilters(), mode="sample", offset=0, limit=200)["patients"]
    by_nhc = {row["nhc"]: row for row in rows}
    patients = [by_nhc[nhc] for nhc in codes if nhc in by_nhc]
    return {
        "synthetic": True,
        "authorization": "demo-only; not authentication",
        "patients": patients,
    }


@router.get("/me/patients/{nhc}")
def assigned_patient(
    nhc: str = Path(pattern=r"^[0-9A-Fa-f]{1,128}$"),
    doctor_id: str = Query(min_length=1),
    mode: str | None = None,
) -> dict:
    if mode != "sample" or not doctor_id.startswith("demo-"):
        raise HTTPException(status_code=403, detail="Demo sintética deshabilitada")
    if doctor_id != "demo-doctor-01":
        raise HTTPException(status_code=403, detail="Médico sin identidad demo reconocida")
    if nhc not in assigned_nhcs(doctor_id, mode=mode):
        raise HTTPException(status_code=403, detail="Paciente no asignado")
    try:
        return {"synthetic": True, "patient": patient_journey(nhc, mode="sample")}
    except Exception as exc:
        raise HTTPException(status_code=404, detail="Paciente sintético no encontrado") from exc
