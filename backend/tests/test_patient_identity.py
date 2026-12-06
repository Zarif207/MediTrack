"""NID / birth certificate rules for patient files, and who may see the numbers."""
from datetime import date, datetime, timezone

import pytest

import app.schemas.patient as patient_schema
from app.auth.permissions import ROLE_PERMISSIONS
from tests.factories import auth, make_legacy

ADULT = {"first_name": "Rafi", "last_name": "Synthetic", "date_of_birth": "1988-05-17", "gender": "Male",
         "phone": "+880 1700 000001", "blood_group": "B+"}
CHILD = {**ADULT, "first_name": "Mim", "date_of_birth": "2015-02-10"}
BC = "20150210000000001"  # 17 digits


@pytest.fixture
def H(world):
    return {role: auth(uid) for role, uid in world.uids.items()}


def create(client, H, body, role="receptionist"):
    return client.post("/patients/", headers=H[role], json=body)


def birthday_years_ago(today: date, years: int) -> date:
    return today.replace(year=today.year - years)


@pytest.fixture
def frozen_dhaka(monkeypatch):
    """Fix "now": 2026-03-10 20:30 UTC, which is already 2026-03-11 in Dhaka (UTC+6)."""
    instant = datetime(2026, 3, 10, 20, 30, tzinfo=timezone.utc)

    class FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return instant.astimezone(tz) if tz else instant.replace(tzinfo=None)

    monkeypatch.setattr(patient_schema, "datetime", FrozenDatetime)
    return date(2026, 3, 11)


# ── Create ────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("nid", ["1234567890", "1234567890123", "12345678901234567"])
def test_adult_with_a_valid_nid_is_created(client, H, nid):
    r = create(client, H, {**ADULT, "nid": nid})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["nid"] == nid and body["birth_certificate_no"] is None and body["identity_complete"] is True


def test_nid_is_trimmed(client, H):
    r = create(client, H, {**ADULT, "nid": "  1234567890  "})
    assert r.status_code == 201 and r.json()["nid"] == "1234567890"


def test_adult_may_also_have_a_birth_certificate(client, H):
    r = create(client, H, {**ADULT, "nid": "1234567890", "birth_certificate_no": "19880517000000001"})
    assert r.status_code == 201 and r.json()["birth_certificate_no"] == "19880517000000001"


@pytest.mark.parametrize("extra", [{}, {"nid": None}, {"nid": ""}, {"nid": "   "}, {"birth_certificate_no": BC}])
def test_adult_without_nid_is_422(client, H, extra):
    r = create(client, H, {**ADULT, **extra})
    assert r.status_code == 422
    assert "NID is required" in r.text


@pytest.mark.parametrize("nid", ["12345678901", "123456789", "12345678901234", "12345abcde", "1234-567890",
                                 "12345 67890", "১২৩৪৫৬৭৮৯০"])
def test_badly_formatted_nid_is_422(client, H, nid):
    r = create(client, H, {**ADULT, "nid": nid})
    assert r.status_code == 422
    assert "10, 13 or 17 digits" in r.text


def test_child_with_birth_certificate_is_created(client, H):
    r = create(client, H, {**CHILD, "birth_certificate_no": BC})
    assert r.status_code == 201, r.text
    assert r.json()["birth_certificate_no"] == BC and r.json()["nid"] is None
    assert r.json()["identity_complete"] is True


@pytest.mark.parametrize("bc", [None, "", "2015021000000001", "201502100000000012", "2015021000000000A"])
def test_child_without_a_valid_birth_certificate_is_422(client, H, bc):
    assert create(client, H, {**CHILD, "birth_certificate_no": bc}).status_code == 422


def test_child_with_an_nid_is_422(client, H):
    r = create(client, H, {**CHILD, "birth_certificate_no": BC, "nid": "1234567890"})
    assert r.status_code == 422
    assert "under 18 cannot have an NID" in r.text


def test_duplicate_nid_is_409_naming_the_field(client, H):
    assert create(client, H, {**ADULT, "nid": "1234567890"}).status_code == 201
    r = create(client, H, {**ADULT, "first_name": "Other", "nid": "1234567890"})
    assert r.status_code == 409
    assert r.json()["detail"] == "A patient with this NID already exists."


def test_duplicate_birth_certificate_is_409_naming_the_field(client, H):
    assert create(client, H, {**CHILD, "birth_certificate_no": BC}).status_code == 201
    r = create(client, H, {**CHILD, "first_name": "Other", "birth_certificate_no": BC})
    assert r.status_code == 409
    assert r.json()["detail"] == "A patient with this birth certificate number already exists."


def test_duplicate_email_keeps_its_message(client, H):
    assert create(client, H, {**ADULT, "nid": "1234567890", "email": "rafi@example.com"}).status_code == 201
    r = create(client, H, {**ADULT, "nid": "1234567891", "email": "rafi@example.com"})
    assert r.status_code == 409 and "email" in r.json()["detail"]


# ── Age is counted in Bangladesh time ─────────────────────────────────────────

def test_dhaka_today_is_ahead_of_utc_in_the_evening(frozen_dhaka):
    assert patient_schema.dhaka_today() == frozen_dhaka


def test_eighteenth_birthday_today_in_dhaka_is_an_adult(client, H, frozen_dhaka):
    # 2008-03-11: 18 today in Dhaka, although it is still 17 on the UTC date.
    dob = birthday_years_ago(frozen_dhaka, 18).isoformat()
    assert create(client, H, {**ADULT, "date_of_birth": dob, "birth_certificate_no": BC}).status_code == 422
    r = create(client, H, {**ADULT, "date_of_birth": dob, "nid": "2008031100001"})
    assert r.status_code == 201, r.text


def test_day_before_eighteenth_birthday_is_a_child(client, H, frozen_dhaka):
    dob = date(2008, 3, 12).isoformat()  # turns 18 tomorrow (Dhaka)
    assert create(client, H, {**ADULT, "date_of_birth": dob, "nid": "2008031200001"}).status_code == 422
    assert create(client, H, {**ADULT, "date_of_birth": dob, "birth_certificate_no": BC}).status_code == 201


@pytest.mark.parametrize("dob,today,age", [
    (date(2008, 3, 11), date(2026, 3, 11), 18),
    (date(2008, 3, 11), date(2026, 3, 10), 17),
    (date(2008, 2, 29), date(2026, 2, 28), 17),
    (date(2008, 2, 29), date(2026, 3, 1), 18),
])
def test_age_on(dob, today, age):
    assert patient_schema.age_on(dob, today) == age


# ── Update ────────────────────────────────────────────────────────────────────

def test_legacy_patient_without_numbers_can_still_be_edited(client, db, world, H):
    pid = world.ids["patient_a"]
    make_legacy(db, pid)
    r = client.patch(f"/patients/{pid}", headers=H["receptionist"], json={"phone": "+1 555 0123"})
    assert r.status_code == 200, r.text
    assert r.json()["identity_complete"] is False and r.json()["nid"] is None


def test_adding_an_nid_completes_a_legacy_adult(client, db, world, H):
    pid = world.ids["patient_a"]
    make_legacy(db, pid)
    r = client.patch(f"/patients/{pid}", headers=H["receptionist"], json={"nid": "1990010100001"})
    assert r.status_code == 200 and r.json()["identity_complete"] is True
    assert client.patch(f"/patients/{pid}", headers=H["admin"], json={"nid": "123"}).status_code == 422


def test_adult_nid_cannot_be_removed(client, world, H):
    pid = create(client, H, {**ADULT, "nid": "1234567890"}).json()["patient_id"]
    for blank in (None, ""):
        r = client.patch(f"/patients/{pid}", headers=H["admin"], json={"nid": blank})
        assert r.status_code == 422 and "NID is required" in r.json()["detail"]


def test_dob_change_making_a_child_an_adult_needs_an_nid(client, H):
    pid = create(client, H, {**CHILD, "birth_certificate_no": BC}).json()["patient_id"]
    r = client.patch(f"/patients/{pid}", headers=H["receptionist"], json={"date_of_birth": "1990-01-01"})
    assert r.status_code == 422 and "NID is required" in r.json()["detail"]
    r = client.patch(f"/patients/{pid}", headers=H["receptionist"],
                     json={"date_of_birth": "1990-01-01", "nid": "1990010100002"})
    assert r.status_code == 200 and r.json()["identity_complete"] is True


def test_dob_change_making_an_adult_a_child_must_drop_the_nid(client, H):
    pid = create(client, H, {**ADULT, "nid": "1234567890"}).json()["patient_id"]
    r = client.patch(f"/patients/{pid}", headers=H["receptionist"],
                     json={"date_of_birth": "2015-02-10", "birth_certificate_no": BC})
    assert r.status_code == 422 and "under 18 cannot have an NID" in r.json()["detail"]
    r = client.patch(f"/patients/{pid}", headers=H["receptionist"],
                     json={"date_of_birth": "2015-02-10", "birth_certificate_no": BC, "nid": None})
    assert r.status_code == 200 and r.json()["nid"] is None


def test_update_to_a_taken_number_is_409(client, H):
    create(client, H, {**ADULT, "nid": "1234567890"})
    pid = create(client, H, {**ADULT, "first_name": "Other", "nid": "1234567891"}).json()["patient_id"]
    r = client.patch(f"/patients/{pid}", headers=H["admin"], json={"nid": "1234567890"})
    assert r.status_code == 409 and r.json()["detail"] == "A patient with this NID already exists."


# ── Who sees the numbers ──────────────────────────────────────────────────────

def test_identity_permission_is_held_by_admin_receptionist_and_doctor_only():
    holders = {role for role, perms in ROLE_PERMISSIONS.items() if "patients:identity" in perms}
    assert holders == {"admin", "receptionist", "doctor"}


@pytest.mark.parametrize("role,sees", [
    ("admin", True), ("receptionist", True), ("doctor", True), ("accountant", False),
])
def test_numbers_are_hidden_from_accountants(client, world, H, role, sees):
    pid = world.ids["patient_a"]
    client.patch(f"/patients/{pid}", headers=H["admin"], json={"nid": "1990010100001"})
    one = client.get(f"/patients/{pid}", headers=H[role]).json()
    listed = next(p for p in client.get("/patients/", headers=H[role]).json() if p["patient_id"] == pid)
    for body in (one, listed):
        assert body["nid"] == ("1990010100001" if sees else None)
        # Completeness stays accurate even when the number itself is hidden.
        assert body["identity_complete"] is True


def test_patient_sees_their_own_numbers(client, world, H):
    pid = world.ids["patient_a"]
    client.patch(f"/patients/{pid}", headers=H["admin"], json={"nid": "1990010100001"})
    assert client.get(f"/patients/{pid}", headers=H["patient_a"]).json()["nid"] == "1990010100001"
    assert client.get("/patients/", headers=H["patient_a"]).json()[0]["nid"] == "1990010100001"
    assert client.get(f"/patients/{world.ids['patient_b']}", headers=H["patient_a"]).status_code == 404
