"""Generate a reproducible, wholly synthetic oncology demonstration cohort.

No source records or clinical documents are read. The separate small fixtures in
tests/fixtures remain available for focused unit tests.
"""

from __future__ import annotations

import csv
import hashlib
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "demo_data" / "prestacions_sintetiques.csv"
FIELDS = (
    "NHC",
    "EPISODI",
    "NUM_PRESTACIO",
    "DATA_HORA_ORDRE_CLINICA",
    "DATA_HORA_PRESTACIO",
    "TIPUS_PRESTACIO",
    "CODI_PRESTACIO",
    "DESCR_PRESTACIO",
    "ESTAT_PRESTACIO",
    "CODI_UT_GESTORA",
    "DESCR_UT_GESTORA",
    "CODI_UT_SOLICITANT",
    "DESCR_UT_SOLICITANT",
    "CODI_SERVEI_SOLICITANT",
    "DESCR_SERVEI_SOLICITANT",
    "TIPUS_PLAN_MONOGRAFIC",
    "DIAG_ONCOLOGIC_EPISODI",
    "DIAG_ONCOLOGIC_ORDRE_CLINICA",
    "REALITZADOR_PRESTACIO",
    "AGENDA",
)

STEPS = (
    ("ADMINIST.", "V1", "Primera visita"),
    ("PROVES", "C1", "Colonoscòpia"),
    ("LABORATOR", "A1", "Analítica preoperatoria"),
    ("RADIOLOG.", "T1", "TC d'abdomen amb contrast"),
    ("RADIOLOG.", "T2", "TC de tòrax amb contrast"),
    ("PROCED IQ", "Q1", "Cirugía oncológica"),
    ("ADMINIST.", "V2", "Visita de seguimiento"),
    ("TENOINV", "TQ1", "Tratamiento sistémico"),
)


def synthetic_id(kind: str, number: int) -> str:
    return (
        hashlib.sha256(f"ONCOPATH-SYNTHETIC-DEMO-{kind}-{number:04d}".encode()).hexdigest().upper()
    )


def generate(path: Path = OUTPUT, patients: int = 96) -> tuple[int, int]:
    if patients < 1:
        raise ValueError("patients debe ser positivo")
    path.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS, delimiter=";")
        writer.writeheader()
        for patient in range(1, patients + 1):
            nhc = synthetic_id("PATIENT", patient)
            diagnosis = (
                "C20: Neoplasia maligna de recto"
                if patient % 3 == 0
                else "C18.7: Neoplasia maligna de colon"
            )
            service = "Cirugía digestiva" if patient % 4 == 0 else "Oncología médica"
            professional = f"Profesional sintético {patient % 8 + 1}"
            start = datetime(2025, 1, 1, 9) + timedelta(days=patient * 3)
            sequence = list(STEPS)
            if patient % 5 == 0:
                sequence.remove(STEPS[3])  # variant with missing abdominal CT
            if patient % 7 == 0:
                sequence.remove(STEPS[7])  # follow-up without systemic treatment
            if patient % 11 == 0:
                sequence[2], sequence[3] = sequence[3], sequence[2]
            for episode_index in range(1 + (patient % 9 == 0)):
                episode = synthetic_id("EPISODE", patient * 10 + episode_index)
                for step_index, (kind, code, description) in enumerate(sequence):
                    when = start + timedelta(
                        days=episode_index * 105 + step_index * (3 + patient % 5)
                    )
                    if code == "Q1" and patient % 13 == 0:
                        when += timedelta(days=35)  # deterministic bottleneck
                    ordered = when - timedelta(days=2 + patient % 4)
                    row = dict.fromkeys(FIELDS, "")
                    row.update(
                        {
                            "NHC": nhc,
                            "EPISODI": episode,
                            "NUM_PRESTACIO": synthetic_id("ACTIVITY", count + 1),
                            "DATA_HORA_ORDRE_CLINICA": ordered.strftime("%Y-%m-%d %H:%M:%S.000"),
                            "DATA_HORA_PRESTACIO": when.strftime("%Y-%m-%d %H:%M:%S.000"),
                            "TIPUS_PRESTACIO": kind,
                            "CODI_PRESTACIO": code,
                            "DESCR_PRESTACIO": description,
                            "ESTAT_PRESTACIO": "Conclosa",
                            "CODI_UT_GESTORA": "SYN-G1",
                            "DESCR_UT_GESTORA": "Unidad sintética",
                            "CODI_UT_SOLICITANT": "SYN-U1",
                            "DESCR_UT_SOLICITANT": "Solicitante sintético",
                            "CODI_SERVEI_SOLICITANT": "SYN-S1"
                            if service.startswith("Oncología")
                            else "SYN-S2",
                            "DESCR_SERVEI_SOLICITANT": service,
                            "TIPUS_PLAN_MONOGRAFIC": "GENERAL",
                            "DIAG_ONCOLOGIC_EPISODI": diagnosis,
                            "DIAG_ONCOLOGIC_ORDRE_CLINICA": diagnosis,
                            "REALITZADOR_PRESTACIO": professional,
                            "AGENDA": f"Agenda sintética {patient % 4 + 1}",
                        }
                    )
                    writer.writerow(row)
                    count += 1
    return patients, count


if __name__ == "__main__":
    people, rows = generate()
    print(f"Cohorte exclusivamente sintética: {people} pacientes, {rows} prestaciones -> {OUTPUT}")
