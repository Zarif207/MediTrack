"""Patients create their own patient file (/patients/me) once an admin approves them."""
import threading

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.main import app
from app.models import Appointment, Patient, UserProfile
from tests.factories import auth, future_weekday, legacy_booking, make_legacy, make_profile

PROFILE = {"first_name": "Nadia", "last_name": "Synthetic", "date_of_birth": "1992-04-03", "gender": "Female",
           "phone": "+880 1700 000101", "blood_group": "O+", "nid": "1992040300101",
           "address": "12 Test Road", "emergency_contact": "+880 1700 000102"}
CHILD = {**PROFILE, "first_name": "Rumi", "date_of_birth": "2016-01-01", "nid": None,
         "birth_certificate_no": "20160101000000001"}
NEW = "UID_NEW_PATIENT"


@pytest.fixture
def newcomer(db, world):
    """An approved patient account that has not completed its profile."""
    make_profile(db, NEW, "patient", name="Nadia Synthetic")
    return auth(NEW)


def slot(world, at="10:00"):
    return {"doctor_id": world.ids["doctor"], "appointment_date": future_weekday(7).isoformat(),
            "appointment_time": at}


# ── Who may use /patients/me ──────────────────────────────────────────────────

@pytest.mark.parametrize("role", ["user", "admin", "receptionist", "doctor", "pharmacist", "accountant"])
def test_only_patient_role_may_use_patients_me(client, world, role):
    h = auth(world.uids[role])
    assert client.get("/patients/me", headers=h).status_code == 403
    assert client.post("/patients/me", headers=h, json=PROFILE).status_code == 403
    assert client.patch("/patients/me", headers=h, json={"phone": "+1 555 0000"}).status_code == 403


def test_anonymous_is_401(client):
    assert client.get("/patients/me").status_code == 401
    assert client.post("/patients/me", json=PROFILE).status_code == 401


# ── Without a file ────────────────────────────────────────────────────────────

def test_patient_without_a_file_gets_404_and_cannot_book(client, world, newcomer):
    r = client.get("/patients/me", headers=newcomer)
    assert r.status_code == 404 and r.json() == {"detail": "Complete your patient profile."}
    assert client.patch("/patients/me", headers=newcomer, json={"phone": "+1 555 0000"}).status_code == 404
    r = client.post("/appointments/book", headers=newcomer, json=slot(world))
    assert r.status_code == 409 and r.json()["detail"] == "Complete your patient profile before booking."


# ── Creating the file ─────────────────────────────────────────────────────────

def test_create_links_the_file_to_the_account_and_unlocks_booking(client, db, world, newcomer):
    r = client.post("/patients/me", headers=newcomer, json=PROFILE)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["first_name"] == "Nadia" and body["nid"] == "1992040300101" and body["identity_complete"] is True
    assert body["email"] == "uid_new_patient@test.invalid"  # from the account, not the body
    db.expire_all()
    assert db.get(UserProfile, NEW).patient_id == body["patient_id"]
    assert client.get("/auth/me", headers=newcomer).json()["patient_id"] == body["patient_id"]
    assert client.get("/patients/me", headers=newcomer).json()["patient_id"] == body["patient_id"]
    booked = client.post("/appointments/book", headers=newcomer, json=slot(world))
    assert booked.status_code == 201 and booked.json()["patient_id"] == body["patient_id"]


def test_child_profile_uses_the_birth_certificate(client, newcomer):
    r = client.post("/patients/me", headers=newcomer, json=CHILD)
    assert r.status_code == 201, r.text
    assert r.json()["birth_certificate_no"] == "20160101000000001" and r.json()["nid"] is None


@pytest.mark.parametrize("change,message", [
    ({"nid": None}, "NID is required"),
    ({"nid": "123"}, "10, 13 or 17 digits"),
    ({"blood_group": None}, "blood_group"),
    ({"blood_group": "Z+"}, "blood_group"),
    ({"date_of_birth": "2099-01-01"}, "future"),
])
def test_create_uses_the_staff_validation_rules(client, newcomer, change, message):
    r = client.post("/patients/me", headers=newcomer, json={**PROFILE, **change})
    assert r.status_code == 422 and message in r.text


@pytest.mark.parametrize("field,value", [
    ("email", "someone-else@example.com"),
    ("patient_id", 1),
    ("firebase_uid", "UID_PATIENT_A"),
    ("role", "admin"),
])
def test_ownership_fields_in_the_body_are_rejected(client, db, newcomer, field, value):
    r = client.post("/patients/me", headers=newcomer, json={**PROFILE, field: value})
    assert r.status_code == 422
    db.expire_all()
    assert db.get(UserProfile, NEW).patient_id is None


def test_second_create_is_409(client, newcomer):
    assert client.post("/patients/me", headers=newcomer, json=PROFILE).status_code == 201
    r = client.post("/patients/me", headers=newcomer, json={**PROFILE, "nid": "1992040300102"})
    assert r.status_code == 409 and r.json()["detail"] == "Your patient profile already exists."


def test_linked_patient_cannot_create_another_file(client, world):
    r = client.post("/patients/me", headers=auth(world.uids["patient_a"]), json=PROFILE)
    assert r.status_code == 409


def test_concurrent_creates_make_one_file(db, world, newcomer):
    codes = []
    barrier = threading.Barrier(3)

    def worker(n):
        c = TestClient(app, raise_server_exceptions=False)
        barrier.wait()
        codes.append(c.post("/patients/me", headers=newcomer, json={**PROFILE, "nid": f"199204030010{n}"}).status_code)

    threads = [threading.Thread(target=worker, args=(n,)) for n in range(3)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(codes) == [201, 409, 409]
    assert db.scalar(select(func.count()).select_from(Patient).where(Patient.first_name == "Nadia")) == 1


def test_duplicate_nid_is_409_and_nothing_is_linked(client, db, world, newcomer):
    taken = {**PROFILE, "first_name": "Other", "nid": "1992040300101"}
    assert client.post("/patients/", headers=auth(world.uids["receptionist"]), json=taken).status_code == 201
    r = client.post("/patients/me", headers=newcomer, json=PROFILE)
    assert r.status_code == 409 and r.json()["detail"] == "A patient with this NID already exists."
    db.expire_all()
    assert db.get(UserProfile, NEW).patient_id is None


def test_email_already_on_a_walk_in_file_is_not_copied_or_linked(client, db, world, newcomer):
    """Files are never matched by email; the walk-in file stays separate (known trade-off)."""
    db.get(UserProfile, NEW).email = "nadia@example.com"
    db.commit()
    walk_in = client.post("/patients/", headers=auth(world.uids["receptionist"]), json={
        **PROFILE, "nid": "1992040300199", "email": "nadia@example.com"})
    assert walk_in.status_code == 201, walk_in.text
    walk_in = walk_in.json()
    r = client.post("/patients/me", headers=newcomer, json=PROFILE)
    assert r.status_code == 201, r.text
    assert r.json()["patient_id"] != walk_in["patient_id"] and r.json()["email"] is None


def test_create_attaches_own_account_only_bookings_and_nothing_else(client, db, world, newcomer):
    own = legacy_booking(db, NEW, world.ids["doctor"])
    other = legacy_booking(db, world.uids["patient_u"], world.ids["doctor2"])
    pid = client.post("/patients/me", headers=newcomer, json=PROFILE).json()["patient_id"]
    db.expire_all()
    assert db.get(Appointment, own).patient_id == pid
    assert db.get(Appointment, other).patient_id is None
    assert db.get(Appointment, world.ids["appt_b"]).patient_id == world.ids["patient_b"]


# ── Editing the file ──────────────────────────────────────────────────────────

def test_patient_can_edit_contact_details(client, newcomer):
    client.post("/patients/me", headers=newcomer, json=PROFILE)
    r = client.patch("/patients/me", headers=newcomer,
                     json={"phone": "+880 1700 000999", "address": None, "emergency_contact": "+880 1700 000998"})
    assert r.status_code == 200, r.text
    assert r.json()["phone"] == "+880 1700 000999" and r.json()["address"] is None


@pytest.mark.parametrize("field,value", [
    ("first_name", "Changed"), ("last_name", "Changed"), ("date_of_birth", "1980-01-01"),
    ("gender", "Male"), ("email", "x@example.com"), ("patient_id", 1),
])
def test_patient_cannot_change_staff_fields(client, newcomer, field, value):
    before = client.post("/patients/me", headers=newcomer, json=PROFILE).json()
    r = client.patch("/patients/me", headers=newcomer, json={field: value})
    assert r.status_code == 422
    assert client.get("/patients/me", headers=newcomer).json()[field] == before[field]


@pytest.mark.parametrize("field,value", [
    ("nid", "1992040300555"), ("nid", None), ("blood_group", "AB-"),
])
def test_saved_nid_and_blood_group_cannot_be_overwritten(client, newcomer, field, value):
    before = client.post("/patients/me", headers=newcomer, json=PROFILE).json()
    r = client.patch("/patients/me", headers=newcomer, json={field: value})
    assert r.status_code in (409, 422)
    assert client.get("/patients/me", headers=newcomer).json()[field] == before[field]


def test_sending_the_same_saved_value_is_harmless(client, newcomer):
    client.post("/patients/me", headers=newcomer, json=PROFILE)
    r = client.patch("/patients/me", headers=newcomer, json={"nid": PROFILE["nid"], "blood_group": "O+"})
    assert r.status_code == 200


def test_legacy_file_can_fill_in_missing_nid_and_blood_group_once(client, db, world):
    make_legacy(db, world.ids["patient_a"])  # adult file without NID or blood group
    h = auth(world.uids["patient_a"])
    r = client.patch("/patients/me", headers=h, json={"nid": "1990010100777", "blood_group": "B+"})
    assert r.status_code == 200, r.text
    assert r.json()["nid"] == "1990010100777" and r.json()["identity_complete"] is True
    assert client.patch("/patients/me", headers=h, json={"nid": "1990010100778"}).status_code == 409
    assert client.patch("/patients/me", headers=h, json={"nid": "12"}).status_code == 422


def test_child_cannot_add_an_nid(client, newcomer):
    client.post("/patients/me", headers=newcomer, json=CHILD)
    r = client.patch("/patients/me", headers=newcomer, json={"nid": "1234567890"})
    assert r.status_code == 422 and "under 18 cannot have an NID" in r.text


def test_staff_can_still_change_name_and_dob(client, world, newcomer):
    pid = client.post("/patients/me", headers=newcomer, json=PROFILE).json()["patient_id"]
    r = client.patch(f"/patients/{pid}", headers=auth(world.uids["receptionist"]), json={"first_name": "Nadiya"})
    assert r.status_code == 200 and r.json()["first_name"] == "Nadiya"


# ── Admin side ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("method", ["patch", "post", "put"])
def test_link_patient_endpoint_is_gone(client, world, method):
    r = getattr(client, method)(f"/auth/users/{world.uids['patient_u']}/link-patient",
                                headers=auth(world.uids["admin"]), json={"patient_id": world.ids["patient_a"]})
    assert r.status_code in (404, 405)


def test_approve_as_patient_then_complete_profile(client, world):
    uid = world.uids["user"]
    h = auth(uid)
    assert client.get("/patients/me", headers=h).status_code == 403
    r = client.patch(f"/auth/users/{uid}/role", headers=auth(world.uids["admin"]), json={"role": "patient"})
    assert r.status_code == 200 and r.json()["patient_id"] is None
    assert client.get("/patients/me", headers=h).status_code == 404
    assert client.post("/patients/me", headers=h, json=PROFILE).status_code == 201


def test_setting_role_back_to_user_clears_the_link(client, world):
    uid = world.uids["patient_a"]
    r = client.patch(f"/auth/users/{uid}/role", headers=auth(world.uids["admin"]), json={"role": "user"})
    assert r.status_code == 200 and r.json()["patient_id"] is None


def test_doctor_linking_still_works(client, world):
    uid = world.uids["doctor_unlinked"]
    r = client.patch(f"/auth/users/{uid}/link-doctor", headers=auth(world.uids["admin"]), json={"doctor_id": None})
    assert r.status_code == 200
    r = client.patch(f"/auth/users/{world.uids['doctor2']}/link-doctor", headers=auth(world.uids["admin"]),
                     json={"doctor_id": None})
    assert r.status_code == 200
    r = client.patch(f"/auth/users/{uid}/link-doctor", headers=auth(world.uids["admin"]),
                     json={"doctor_id": world.ids["doctor2"]})
    assert r.status_code == 200 and r.json()["doctor_id"] == world.ids["doctor2"]


def test_one_account_per_patient_file_in_the_database(db, world):
    from sqlalchemy.exc import IntegrityError

    make_profile(db, "UID_DUP", "patient")
    db.get(UserProfile, "UID_DUP").patient_id = world.ids["patient_a"]
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()
