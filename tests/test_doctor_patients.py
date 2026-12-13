from fastapi import FastAPI
from fastapi.testclient import TestClient

from apps.doctors_api import router

app = FastAPI()
app.include_router(router)
client = TestClient(app)


def test_demo_assigned_and_unassigned_doctors():
    assigned = client.get(
        "/api/doctors/me/patients", params={"doctor_id": "demo-doctor-01", "mode": "sample"}
    )
    assert assigned.status_code == 200
    assert assigned.json()["synthetic"] is True
    assert len(assigned.json()["patients"]) == 2
    empty = client.get(
        "/api/doctors/me/patients", params={"doctor_id": "demo-doctor-empty", "mode": "sample"}
    )
    assert empty.status_code == 200 and empty.json()["patients"] == []


def test_demo_identity_is_not_authentication_or_real_data_access():
    assert (
        client.get("/api/doctors/me/patients", params={"doctor_id": "demo-doctor-01"}).status_code
        == 403
    )
    assert (
        client.get(
            "/api/doctors/me/patients", params={"doctor_id": "unknown", "mode": "sample"}
        ).status_code
        == 403
    )
    assert (
        client.get(
            "/api/doctors/me/patients", params={"doctor_id": "demo-doctor-01", "mode": "full"}
        ).status_code
        == 403
    )
    assert (
        client.get(
            "/api/doctors/me/patients",
            params={"doctor_id": "demo-doctor-01", "mode": "sample", "search": "FFFF"},
        ).json()["patients"]
        == []
    )


def test_direct_access_requires_assignment(monkeypatch):
    nhc = "D724A5DFD9B74EC6741DF3F2B4A81D672D5DDBCE45BD9409D1107E579FA9B50D"
    url = f"/api/doctors/me/patients/{nhc}"
    assert (
        client.get(url, params={"doctor_id": "demo-doctor-01", "mode": "sample"}).status_code == 403
    )
    assigned = "5C8BC443D5C60DC1A34D561B4995AE56A99ECB06238EE36E4D3FD48F39C335D5"
    assert (
        client.get(
            f"/api/doctors/me/patients/{assigned}",
            params={"doctor_id": "demo-doctor-01", "mode": "sample"},
        ).status_code
        == 200
    )
    monkeypatch.setenv("HACK_PATIENTS_SOURCE", "Z:/private/real.csv")
    result = client.get(
        "/api/doctors/me/patients", params={"doctor_id": "demo-doctor-01", "mode": "sample"}
    )
    assert result.status_code == 200 and result.json()["synthetic"] is True
    detail = client.get(
        f"/api/doctors/me/patients/{assigned}",
        params={"doctor_id": "demo-doctor-01", "mode": "sample"},
    )
    assert detail.status_code == 200 and detail.json()["synthetic"] is True
