"""NID / birth certificate number at booking: required only while missing, saved with the booking."""
from datetime import date, datetime, time

import pytest
from sqlalchemy import func, select

from app.models import Appointment, Patient
from app.services.appointment_service import SLOT_TAKEN_FOR_PATIENT
from tests.factories import auth, future_weekday, make_legacy, make_profile

DAY = future_weekday(7).isoformat()
BC = "20150210000000001"


def book(client, uid, doctor_id, at="10:00", **extra):
    return client.post("/appointments/book", headers=auth(uid), json={
        "doctor_id": doctor_id, "appointment_date": DAY, "appointment_time": at, **extra})


def stored(db, patient_id):
    db.expire_all()
    return db.get(Patient, patient_id)


def appointments_of(db, uid):
    db.expire_all()
    return db.scalar(select(func.count()).select_from(Appointment).where(Appointment.firebase_uid == uid))


@pytest.fixture
def adult(db, world):
    """patient_a with an adult file that has no NID yet."""
    make_legacy(db, world.ids["patient_a"])
    return world.uids["patient_a"], world.ids["patient_a"]


@pytest.fixture
def child(db, world):
    """A patient account whose file is a child's without a birth certificate number."""
    p = Patient(first_name="Mim", last_name="Synthetic", date_of_birth=date(2015, 2, 10),
                gender="Female", phone="+10000000031", registered_at=datetime.now())
    db.add(p)
    db.commit()
    make_profile(db, "UID_CHILD", "patient", patient_id=p.patient_id, name="Mim Synthetic")
    return "UID_CHILD", p.patient_id


# ── Adults ────────────────────────────────────────────────────────────────────

def test_adult_without_saved_or_sent_nid_is_422(client, db, world, adult):
    uid, pid = adult
    r = book(client, uid, world.ids["doctor"])
    assert r.status_code == 422 and r.json()["detail"] == "Enter your NID to book."
    assert appointments_of(db, uid) == 0


def test_valid_nid_is_saved_and_the_next_booking_needs_none(client, db, world, adult):
    uid, pid = adult
    r = book(client, uid, world.ids["doctor"], nid="  1990010100555  ")
    assert r.status_code == 201, r.text
    assert stored(db, pid).nid == "1990010100555"
    assert client.get("/patients/me", headers=auth(uid)).json()["identity_complete"] is True
    assert book(client, uid, world.ids["doctor2"], at="11:00").status_code == 201


@pytest.mark.parametrize("nid", ["123", "12345abcde", "12345678901"])
def test_badly_formatted_nid_is_422_and_nothing_saved(client, db, world, adult, nid):
    uid, pid = adult
    r = book(client, uid, world.ids["doctor"], nid=nid)
    assert r.status_code == 422 and "10, 13 or 17 digits" in r.text
    assert stored(db, pid).nid is None and appointments_of(db, uid) == 0


def test_sent_nid_is_ignored_when_one_is_already_saved(client, db, world):
    uid, pid = world.uids["patient_a"], world.ids["patient_a"]
    saved = stored(db, pid).nid
    r = book(client, uid, world.ids["doctor"], nid="1990010100999")
    assert r.status_code == 201
    assert stored(db, pid).nid == saved


def test_duplicate_nid_is_409_and_no_appointment(client, db, world, adult):
    uid, pid = adult
    taken = stored(db, world.ids["patient_b"]).nid
    r = book(client, uid, world.ids["doctor"], nid=taken)
    assert r.status_code == 409 and r.json()["detail"] == "A patient with this NID already exists."
    assert appointments_of(db, uid) == 0 and stored(db, pid).nid is None


def test_slot_taken_does_not_save_the_nid(client, db, world, adult):
    uid, pid = adult
    assert book(client, world.uids["patient_b"], world.ids["doctor"]).status_code == 201
    r = book(client, uid, world.ids["doctor"], nid="1990010100556")
    assert r.status_code == 409 and r.json()["detail"] == SLOT_TAKEN_FOR_PATIENT
    assert stored(db, pid).nid is None


def test_slot_lost_at_the_unique_index_does_not_save_the_nid(client, db, world, adult, monkeypatch):
    """The race path: the pre-check passes, the index rejects; everything rolls back together."""
    import app.services.appointment_service as svc

    uid, pid = adult
    assert book(client, world.uids["patient_b"], world.ids["doctor"]).status_code == 201
    monkeypatch.setattr(svc, "_check_slot_free", lambda *a, **k: None)
    r = book(client, uid, world.ids["doctor"], nid="1990010100557")
    assert r.status_code == 409 and r.headers["X-Error-Code"] == "slot_taken"
    assert stored(db, pid).nid is None and appointments_of(db, uid) == 0


def test_adult_birth_certificate_alone_is_not_enough(client, db, world, adult):
    uid, pid = adult
    r = book(client, uid, world.ids["doctor"], birth_certificate_no=BC)
    assert r.status_code == 422 and r.json()["detail"] == "Enter your NID to book."
    assert stored(db, pid).birth_certificate_no is None


# ── Children ──────────────────────────────────────────────────────────────────

def test_child_needs_a_birth_certificate_number(client, db, world, child):
    uid, pid = child
    r = book(client, uid, world.ids["doctor"])
    assert r.status_code == 422 and r.json()["detail"] == "Enter your birth certificate number to book."
    r = book(client, uid, world.ids["doctor"], nid="1234567890")
    assert r.status_code == 422 and stored(db, pid).nid is None
    r = book(client, uid, world.ids["doctor"], birth_certificate_no="2015")
    assert r.status_code == 422 and "17 digits" in r.text


def test_child_birth_certificate_is_saved(client, db, world, child):
    uid, pid = child
    r = book(client, uid, world.ids["doctor"], birth_certificate_no=BC)
    assert r.status_code == 201, r.text
    p = stored(db, pid)
    assert p.birth_certificate_no == BC and p.nid is None
    assert book(client, uid, world.ids["doctor2"], at="11:00").status_code == 201


def test_child_nid_sent_alongside_is_ignored(client, db, world, child):
    uid, pid = child
    r = book(client, uid, world.ids["doctor"], birth_certificate_no=BC, nid="1234567890")
    assert r.status_code == 201
    assert stored(db, pid).nid is None


def test_booking_time_and_identity_are_one_transaction(client, db, world, adult):
    """A rejected booking (patient already booked at that time) leaves the file unchanged too."""
    uid, pid = adult
    db.add(Appointment(patient_id=pid, doctor_id=world.ids["doctor2"], firebase_uid=uid,
                       appointment_date=future_weekday(7), appointment_time=time(10, 0),
                       status="scheduled", created_at=datetime.now()))
    db.commit()
    r = book(client, uid, world.ids["doctor"], nid="1990010100558")
    assert r.status_code == 409 and "at that time" in r.json()["detail"]
    assert stored(db, pid).nid is None
