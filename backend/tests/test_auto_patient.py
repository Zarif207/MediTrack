"""Every new account is a patient straight away: no admin approval before profile and booking."""
import pytest
from sqlalchemy import select

from app.models import Appointment, Notification, UserProfile
from tests.factories import auth, future_weekday

DAY = future_weekday(7).isoformat()
PROFILE = {"first_name": "Rafi", "last_name": "Synthetic", "date_of_birth": "1992-03-04", "gender": "Male",
           "phone": "+1 555 0188", "blood_group": "O+", "nid": "1992030400188"}


def book(client, uid, doctor_id, at="10:00"):
    return client.post("/appointments/book", headers=auth(uid), json={
        "doctor_id": doctor_id, "appointment_date": DAY, "appointment_time": at})


@pytest.fixture(params=["register", "first_request"])
def newcomer(request, client, fake_firebase):
    """A brand-new account, created by POST /auth/register or by its first authenticated request."""
    uid = f"UID_NEW_{request.param.upper()}"
    fake_firebase[uid] = {"email": f"{uid.lower()}@example.com", "name": "Rafi Synthetic"}
    r = (client.post("/auth/register", headers=auth(uid)) if request.param == "register"
         else client.get("/auth/me", headers=auth(uid)))
    assert r.status_code in (200, 201)
    assert r.json()["role"] == "patient" and r.json()["patient_id"] is None
    return uid


def test_new_account_completes_profile_and_books_without_admin_action(client, db, world, newcomer):
    # Booking waits only for the patient's own profile, not for an administrator.
    r = book(client, newcomer, world.ids["doctor"])
    assert r.status_code == 409 and r.json()["detail"] == "Complete your patient profile before booking."

    r = client.post("/patients/me", headers=auth(newcomer), json=PROFILE)
    assert r.status_code == 201, r.text
    pid = r.json()["patient_id"]
    assert client.get("/auth/me", headers=auth(newcomer)).json()["patient_id"] == pid

    r = book(client, newcomer, world.ids["doctor"])
    assert r.status_code == 201, r.text
    db.expire_all()
    appt = db.scalars(select(Appointment).where(Appointment.firebase_uid == newcomer)).one()
    assert appt.patient_id == pid
    # No admin role change took place.
    assert db.scalars(select(Notification).where(Notification.kind == "role_changed")).all() == []


def test_new_account_is_announced_to_admins_as_a_patient(client, db, world, newcomer):
    note = db.scalars(select(Notification).where(Notification.kind == "signup")).one()
    assert note.recipient_uid == world.uids["admin"] and note.title == "New patient account"


@pytest.mark.parametrize("method,path,body", [
    ("get", "/auth/users", None),
    ("patch", "/auth/users/UID_ADMIN/role", {"role": "admin"}),
    ("get", "/medicines/", None),
    ("post", "/patients/", PROFILE),
    ("get", "/auth/users/UID_ADMIN/avatar", None),
    ("post", "/bills/", {"patient_id": 1, "amount": "10.00"}),
    ("post", "/medical-records/", {"appointment_id": 1, "record_date": DAY}),
])
def test_new_patient_is_denied_staff_endpoints(client, world, newcomer, method, path, body):
    kwargs = {"json": body} if body is not None else {}
    assert getattr(client, method)(path, headers=auth(newcomer), **kwargs).status_code == 403


def test_new_patient_sees_only_their_own_data(client, world, newcomer):
    assert client.get("/appointments/", headers=auth(newcomer)).json() == []
    assert client.get("/patients/", headers=auth(newcomer)).json() == []
    assert client.get(f"/patients/{world.ids['patient_a']}", headers=auth(newcomer)).status_code in (403, 404)
    other = book(client, world.uids["patient_a"], world.ids["doctor"]).json()["appointment_id"]
    assert client.get(f"/appointments/{other}", headers=auth(newcomer)).status_code == 404


def test_admin_can_make_a_new_patient_a_doctor(client, db, world, newcomer):
    r = client.patch(f"/auth/users/{newcomer}/role", headers=auth(world.uids["admin"]), json={"role": "doctor"})
    assert r.status_code == 200 and r.json()["role"] == "doctor"
    db.expire_all()
    assert db.get(UserProfile, newcomer).role == "doctor"
    me = client.get("/auth/me", headers=auth(newcomer)).json()
    assert "medical_records:write" in me["permissions"]
    # Patient-only actions are no longer available to the account.
    assert book(client, newcomer, world.ids["doctor"]).status_code == 403
    note = db.scalars(select(Notification).where(Notification.kind == "role_changed")).one()
    assert note.recipient_uid == newcomer and "Doctor" in note.body


def test_only_an_admin_can_change_a_patient_role(client, world, newcomer):
    for who in ("receptionist", "doctor", "patient_a"):
        r = client.patch(f"/auth/users/{newcomer}/role", headers=auth(world.uids[who]), json={"role": "doctor"})
        assert r.status_code == 403
