"""
Server-side paging: every list endpoint returns a JSON array plus the number of
matching rows in X-Total-Count. The total uses the same filters and the same
ownership scope as the rows, so a patient or doctor is only told about rows
they may see.
"""
from datetime import date, datetime

import pytest

from app.models import Patient
from tests.factories import auth

LISTS = {
    "/patients/": 2, "/doctors/": 2, "/appointments/": 2, "/bills/": 2, "/medical-records/": 2,
    "/prescriptions/": 2, "/prescription-items/": 2, "/medicines/": 1,
}


def total(r):
    assert r.status_code == 200, r.text
    return int(r.headers["X-Total-Count"])


def get(client, world, path, who="admin", **params):
    return client.get(path, headers=auth(world.uids[who]), params=params)


@pytest.mark.parametrize("path,expected", LISTS.items())
def test_header_is_present_and_correct(client, world, path, expected):
    r = get(client, world, path)
    assert total(r) == expected and len(r.json()) == expected


def test_users_header(client, world):
    r = get(client, world, "/auth/users")
    assert total(r) == len(r.json()) == len(world.uids)


def test_header_is_exposed_to_the_browser(client):
    r = client.get("/doctors/", headers={"Origin": "http://localhost:5173"})
    assert "X-Total-Count" in r.headers.get("access-control-expose-headers", "")


@pytest.mark.parametrize("path", [*LISTS, "/auth/users"])
def test_limit_over_100_is_422_and_long_q_is_422(client, world, path):
    assert get(client, world, path, limit=101).status_code == 422
    assert get(client, world, path, q="x" * 101).status_code == 422


@pytest.fixture
def many_patients(db, world):
    now = datetime.now()
    db.add_all([Patient(first_name=f"Page{i:02d}", last_name="Synthetic", date_of_birth=date(2000, 1, 1),
                        gender="Other", phone=f"+1999{i:07d}", registered_at=now) for i in range(30)])
    db.commit()


def test_skip_and_limit_are_honoured_in_a_stable_order(client, world, many_patients):
    first = get(client, world, "/patients/", skip=0, limit=10)
    second = get(client, world, "/patients/", skip=10, limit=10)
    last = get(client, world, "/patients/", skip=30, limit=10)
    assert total(first) == total(second) == total(last) == 32
    assert len(first.json()) == len(second.json()) == 10 and len(last.json()) == 2
    ids = [p["patient_id"] for p in first.json() + second.json() + last.json()]
    assert ids == sorted(ids) and len(set(ids)) == 22
    assert get(client, world, "/patients/", skip=40).json() == []


def test_search_covers_every_page_not_just_the_first(client, world, many_patients):
    r = get(client, world, "/patients/", q="page2", limit=5)
    assert total(r) == 10 and len(r.json()) == 5
    assert get(client, world, "/patients/", q="alice syn").json()[0]["first_name"] == "Alice"
    assert total(get(client, world, "/patients/", q=f"#{world.ids['patient_b']}")) == 1
    assert total(get(client, world, "/patients/", q="+10000000012")) == 1
    assert total(get(client, world, "/patients/", q="bob@test")) == 1


def test_like_wildcards_are_literal(client, world):
    assert total(get(client, world, "/patients/", q="%")) == 0
    assert total(get(client, world, "/patients/", q="_")) == 0
    assert total(get(client, world, "/medicines/", q="'; DROP TABLE medicines; --")) == 0
    assert total(get(client, world, "/medicines/")) == 1


@pytest.mark.parametrize("path,params,expected", [
    ("/doctors/", {"q": "okafor"}, 1),
    ("/doctors/", {"q": "cardio"}, 2),
    ("/doctors/", {"q": "Test Cardiology"}, 2),          # department name
    ("/appointments/", {"q": "bob"}, 1),
    ("/appointments/", {"q": "ada okafor"}, 2),          # doctor name
    ("/appointments/", {"appointment_status": "completed"}, 2),
    ("/appointments/", {"appointment_status": "scheduled"}, 0),
    ("/appointments/", {"when": "past"}, 2),
    ("/appointments/", {"when": "upcoming"}, 0),
    ("/bills/", {"q": "alice"}, 1),
    ("/bills/", {"payment_status": "paid"}, 0),
    ("/bills/", {"payment_status": "pending", "q": "bob"}, 1),
    ("/medical-records/", {"q": "diagnosis b"}, 1),
    ("/medical-records/", {"q": "alice"}, 1),
    ("/prescriptions/", {"q": "rx a"}, 1),
    ("/prescriptions/", {"q": "synthetic"}, 2),
    ("/prescription-items/", {"q": "testamol"}, 2),
    ("/prescription-items/", {"q": "bob"}, 1),
    ("/medicines/", {"q": "synthetic pharma"}, 1),
    ("/medicines/", {"low_stock": "true"}, 0),
    ("/medicines/", {"out_of_stock": "true"}, 0),
    ("/auth/users", {"role": "doctor"}, 3),
    ("/auth/users", {"q": "una unl"}, 1),
])
def test_search_and_filters(client, world, path, params, expected):
    r = get(client, world, path, **params)
    assert total(r) == expected and len(r.json()) == expected, r.json()


def test_id_search(client, world):
    bill = world.ids["bill_b"]
    assert [b["bill_id"] for b in get(client, world, "/bills/", q=f"#{bill}").json()] == [bill]
    assert total(get(client, world, "/appointments/", q=str(world.ids["appt_a"]))) == 1
    assert total(get(client, world, "/prescription-items/", q=f"#{world.ids['rx_b']}")) == 1


def test_doctor_filter_by_department_and_email_only_for_staff(client, world):
    assert total(get(client, world, "/doctors/", department_id=world.ids["dept"])) == 2
    assert total(get(client, world, "/doctors/", department_id=999999)) == 0
    assert total(get(client, world, "/doctors/", q="ada.okafor@")) == 1
    # Anonymous visitors cannot probe doctors' email addresses.
    assert total(client.get("/doctors/", params={"q": "ada.okafor@"})) == 0
    assert total(client.get("/doctors/", params={"q": "okafor"})) == 1


@pytest.mark.parametrize("path", ["/appointments/", "/bills/", "/medical-records/", "/prescriptions/",
                                  "/prescription-items/", "/patients/"])
def test_a_patients_total_counts_only_their_own_rows(client, world, path):
    r = get(client, world, path, who="patient_a")
    assert total(r) == 1 and len(r.json()) == 1
    # Searching for someone else finds nothing and says so.
    assert total(get(client, world, path, who="patient_a", q="bob")) == 0
    # patient_id in the query string cannot widen the scope.
    assert total(get(client, world, path, who="patient_a", patient_id=world.ids["patient_b"])) <= 1
    assert total(get(client, world, path, who="patient_u")) == 0


@pytest.mark.parametrize("path", ["/appointments/", "/medical-records/", "/prescriptions/", "/prescription-items/"])
def test_a_doctors_total_counts_only_their_patients(client, world, path):
    assert total(get(client, world, path, who="doctor")) == 2
    assert total(get(client, world, path, who="doctor2")) == 0
    assert total(get(client, world, path, who="doctor_unlinked")) == 0


def test_newest_first(client, db, world):
    asc = [a["appointment_id"] for a in get(client, world, "/appointments/").json()]
    desc = [a["appointment_id"] for a in get(client, world, "/appointments/", newest_first="true").json()]
    assert desc == list(reversed(asc))


def test_bill_totals_follow_filters_and_scope(client, world):
    r = get(client, world, "/bills/totals")
    assert r.status_code == 200
    assert r.json() == {"pending": "180.00", "paid": "0", "cancelled": "0", "count": 2}
    assert get(client, world, "/bills/totals", q="bob").json()["pending"] == "80.00"
    mine = get(client, world, "/bills/totals", who="patient_a").json()
    assert mine["pending"] == "100.00" and mine["count"] == 1
    assert get(client, world, "/bills/totals", who="pharmacist").status_code == 403


def test_bill_rows_carry_the_patient_name(client, world):
    names = {b["patient_name"] for b in get(client, world, "/bills/").json()}
    assert names == {"Alice Synthetic", "Bob Synthetic"}


def test_prescription_rows_carry_their_item_count(client, world):
    rows = get(client, world, "/prescriptions/").json()
    assert {r["prescription_id"]: r["item_count"] for r in rows} == {world.ids["rx_a"]: 1, world.ids["rx_b"]: 1}


def test_item_rows_carry_patient_name_and_prescription_date(client, world):
    rows = get(client, world, "/prescription-items/").json()
    assert {r["patient_name"] for r in rows} == {"Alice Synthetic", "Bob Synthetic"}
    assert all(r["prescription_date"] for r in rows)


def test_patient_appointment_views_split_upcoming_and_history(client, db, world):
    from datetime import time

    from app.models import Appointment
    from tests.factories import future_weekday

    uid = world.uids["patient_a"]
    db.add_all([
        Appointment(patient_id=world.ids["patient_a"], doctor_id=world.ids["doctor"], firebase_uid=uid,
                    appointment_date=future_weekday(7), appointment_time=time(9, 0), status="scheduled",
                    created_at=datetime.now()),
        Appointment(patient_id=world.ids["patient_a"], doctor_id=world.ids["doctor"], firebase_uid=uid,
                    appointment_date=future_weekday(8), appointment_time=time(9, 0), status="cancelled",
                    created_at=datetime.now()),
    ])
    db.commit()
    up = get(client, world, "/appointments/", who="patient_a", view="upcoming")
    past = get(client, world, "/appointments/", who="patient_a", view="history")
    assert total(up) == 1 and up.json()[0]["status"] == "scheduled"
    assert total(past) == 2   # the completed 2025 visit and the future but cancelled one
    assert total(up) + total(past) == total(get(client, world, "/appointments/", who="patient_a"))
    assert get(client, world, "/appointments/", view="later").status_code == 422
