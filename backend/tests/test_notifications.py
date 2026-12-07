"""In-app notifications: who gets one for each event, and the caller-only API."""
import pytest
from sqlalchemy import select

from app.models import Notification
from tests.factories import auth, future_weekday, make_legacy, make_profile
from tests.test_payments import checkout, deliver, event, stripe_on  # noqa: F401  (fixture)

DAY = future_weekday(7).isoformat()


def rows(db, kind=None):
    db.expire_all()
    stmt = select(Notification)
    if kind:
        stmt = stmt.where(Notification.kind == kind)
    return db.scalars(stmt.order_by(Notification.notification_id)).all()


def recipients(db, kind, section=None):
    return {n.recipient_uid for n in rows(db, kind) if section is None or n.section == section}


def book(client, uid, doctor_id, at="10:00", **extra):
    return client.post("/appointments/book", headers=auth(uid), json={
        "doctor_id": doctor_id, "appointment_date": DAY, "appointment_time": at, **extra})


@pytest.fixture
def staff_extra(db, world):
    """A second receptionist and pharmacist, and a second admin, so 'everyone in the role' is tested."""
    make_profile(db, "UID_RECEPTIONIST2", "receptionist")
    make_profile(db, "UID_PHARMACIST2", "pharmacist")
    make_profile(db, "UID_ADMIN2", "admin")
    make_profile(db, "UID_ACCOUNTANT2", "accountant")


# ── Events ────────────────────────────────────────────────────────────────────

def test_signup_notifies_all_admins_once(client, db, world, staff_extra):
    assert client.post("/auth/register", headers=auth("UID_NEWCOMER")).status_code == 201
    assert recipients(db, "signup", "/admin/users") == {world.uids["admin"], "UID_ADMIN2"}
    client.post("/auth/register", headers=auth("UID_NEWCOMER"))  # idempotent: no second notification
    assert len(rows(db, "signup")) == 2


def test_profile_provisioned_by_any_first_request_also_notifies(client, db, world):
    client.get("/auth/me", headers=auth("UID_FIRST_CALL"))
    assert recipients(db, "signup") == {world.uids["admin"]}


def test_becoming_a_patient_sends_no_notice(client, db, world):
    """Patient is the default role: there is no "account approved" notification."""
    r = client.patch(f"/auth/users/{world.uids['user']}/role", headers=auth(world.uids["admin"]), json={"role": "patient"})
    assert r.status_code == 200
    client.patch(f"/auth/users/{world.uids['doctor']}/role", headers=auth(world.uids["admin"]), json={"role": "patient"})
    assert rows(db, "role_changed") == []


def test_staff_role_change_notifies_only_that_user(client, db, world):
    uid = world.uids["patient_a"]
    client.patch(f"/auth/users/{uid}/role", headers=auth(world.uids["admin"]), json={"role": "doctor"})
    notes = rows(db, "role_changed")
    assert [n.recipient_uid for n in notes] == [uid]
    assert notes[0].section == "/dashboard" and "Doctor" in notes[0].body
    # Setting the same role again is not an event.
    client.patch(f"/auth/users/{uid}/role", headers=auth(world.uids["admin"]), json={"role": "doctor"})
    assert len(rows(db, "role_changed")) == 1


def test_profile_completion_notifies_admins_and_receptionists(client, db, world, staff_extra):
    make_profile(db, "UID_NEWPAT", "patient")
    r = client.post("/patients/me", headers=auth("UID_NEWPAT"), json={
        "first_name": "Nila", "last_name": "Synthetic", "date_of_birth": "1990-02-02", "gender": "Female",
        "phone": "+1 555 0170", "blood_group": "A+", "nid": "1990020200170"})
    assert r.status_code == 201
    assert recipients(db, "profile_completed", "/patients") == {
        world.uids["admin"], "UID_ADMIN2", world.uids["receptionist"], "UID_RECEPTIONIST2"}


def test_patient_booking_notifies_doctor_and_receptionists_not_the_patient(client, db, world, staff_extra):
    assert book(client, world.uids["patient_a"], world.ids["doctor"]).status_code == 201
    assert recipients(db, "appointment_booked", "/appointments") == {
        world.uids["doctor"], world.uids["receptionist"], "UID_RECEPTIONIST2"}
    body = " ".join(n.body for n in rows(db, "appointment_booked"))
    assert "Alice Synthetic" in body and "Dr. Ada Okafor" in body


def test_staff_booking_notifies_patient_doctor_and_other_receptionists(client, db, world, staff_extra):
    r = client.post("/appointments/", headers=auth(world.uids["receptionist"]), json={
        "patient_id": world.ids["patient_a"], "doctor_id": world.ids["doctor"],
        "appointment_date": DAY, "appointment_time": "11:00"})
    assert r.status_code == 201
    assert recipients(db, "appointment_booked") == {
        world.uids["patient_a"], world.uids["doctor"], "UID_RECEPTIONIST2"}


def test_failed_booking_creates_no_notifications(client, db, world):
    assert book(client, world.uids["patient_b"], world.ids["doctor"]).status_code == 201
    before = len(rows(db))
    assert book(client, world.uids["patient_a"], world.ids["doctor"]).status_code == 409  # slot taken
    assert len(rows(db)) == before


def test_rolled_back_identity_booking_creates_no_notifications(client, db, world):
    make_legacy(db, world.ids["patient_a"])
    assert book(client, world.uids["patient_a"], world.ids["doctor"]).status_code == 422  # NID missing
    assert rows(db, "appointment_booked") == []


def test_patient_cancellation_notifies_doctor_and_receptionists(client, db, world):
    aid = book(client, world.uids["patient_a"], world.ids["doctor"]).json()["appointment_id"]
    client.post(f"/appointments/{aid}/cancel", headers=auth(world.uids["patient_a"]))
    assert recipients(db, "appointment_cancelled") == {world.uids["doctor"], world.uids["receptionist"]}


@pytest.mark.parametrize("change,verb", [
    ({"status": "confirmed"}, "marked confirmed"),
    ({"status": "cancelled"}, "cancelled"),
    ({"appointment_time": "15:00"}, "rescheduled"),
])
def test_staff_changes_notify_everyone_but_the_actor(client, db, world, change, verb):
    aid = book(client, world.uids["patient_a"], world.ids["doctor"]).json()["appointment_id"]
    r = client.patch(f"/appointments/{aid}", headers=auth(world.uids["receptionist"]), json=change)
    assert r.status_code == 200, r.text
    notes = rows(db, "appointment_updated")
    assert {n.recipient_uid for n in notes} == {world.uids["patient_a"], world.uids["doctor"]}
    assert all(verb in n.body for n in notes)


def test_reason_only_edit_is_not_an_event(client, db, world):
    aid = book(client, world.uids["patient_a"], world.ids["doctor"]).json()["appointment_id"]
    client.patch(f"/appointments/{aid}", headers=auth(world.uids["receptionist"]), json={"reason": "Follow-up"})
    assert rows(db, "appointment_updated") == []


def test_file_upload_notifies_the_doctor(client, db, world):
    aid = book(client, world.uids["patient_a"], world.ids["doctor"]).json()["appointment_id"]
    r = client.post(f"/appointments/{aid}/attachments", headers=auth(world.uids["patient_a"]),
                    files={"file": ("r.pdf", b"%PDF-1.7\nx", "application/pdf")})
    assert r.status_code == 201
    assert recipients(db, "files_uploaded", "/appointments") == {world.uids["doctor"]}


def test_medical_record_notifies_the_patient_without_clinical_text(client, db, world):
    aid = book(client, world.uids["patient_a"], world.ids["doctor"]).json()["appointment_id"]
    r = client.post("/medical-records/", headers=auth(world.uids["doctor"]),
                    json={"appointment_id": aid, "diagnosis": "Secret diagnosis text"})
    assert r.status_code == 201, r.text
    notes = rows(db, "medical_record")
    assert {n.recipient_uid for n in notes} == {world.uids["patient_a"]} and notes[0].section == "/medical-records"
    assert "Secret diagnosis" not in notes[0].body


def test_prescription_notifies_patient_and_pharmacists(client, db, world, staff_extra):
    r = client.post("/prescriptions/", headers=auth(world.uids["doctor"]),
                    json={"record_id": world.ids["record_a"], "instructions": "Rest"})
    assert r.status_code == 201, r.text
    assert recipients(db, "prescription", "/prescriptions") == {world.uids["patient_a"]}
    assert recipients(db, "prescription", "/prescription-items") == {world.uids["pharmacist"], "UID_PHARMACIST2"}
    assert len(rows(db, "prescription")) == 3


def test_prescription_with_medicines_notifies_once(client, db, world):
    r = client.post("/prescriptions/", headers=auth(world.uids["doctor"]), json={
        "record_id": world.ids["record_a"], "items": [{"medicine_id": world.ids["medicine"], "dosage": "1",
                                                       "frequency": "Daily", "duration": "3 days", "quantity": 3}]})
    assert r.status_code == 201, r.text
    assert len(rows(db, "prescription")) == 2  # patient + pharmacist, not repeated for the items


@pytest.mark.parametrize("bulk", [False, True])
def test_adding_medicines_notifies_patient_and_pharmacists(client, db, world, bulk):
    rx = client.post("/prescriptions/", headers=auth(world.uids["doctor"]),
                     json={"record_id": world.ids["record_a"]}).json()["prescription_id"]
    first = len(rows(db, "prescription"))
    line = {"medicine_id": world.ids["medicine"], "dosage": "1", "frequency": "Daily", "duration": "3 days",
            "quantity": 3}
    if bulk:
        r = client.post("/prescription-items/bulk", headers=auth(world.uids["doctor"]),
                        json={"prescription_id": rx, "items": [line]})
    else:
        r = client.post("/prescription-items/", headers=auth(world.uids["doctor"]), json={"prescription_id": rx, **line})
    assert r.status_code == 201, r.text
    added = rows(db, "prescription")[first:]
    assert {n.recipient_uid for n in added} == {world.uids["patient_a"], world.uids["pharmacist"]}
    assert all(n.title == "Medicines added" and "Testamol" not in n.body for n in added)


def test_bill_created_and_changed_notify_patient_and_other_accountants(client, db, world, staff_extra):
    aid = client.post("/appointments/", headers=auth(world.uids["receptionist"]), json={
        "patient_id": world.ids["patient_a"], "doctor_id": world.ids["doctor"],
        "appointment_date": DAY, "appointment_time": "12:00"}).json()["appointment_id"]
    r = client.post("/bills/", headers=auth(world.uids["accountant"]),
                    json={"patient_id": world.ids["patient_a"], "appointment_id": aid, "amount": "500.00"})
    assert r.status_code == 201, r.text
    assert recipients(db, "bill") == {world.uids["patient_a"], "UID_ACCOUNTANT2"}
    assert all("500" not in n.body for n in rows(db, "bill"))
    before = len(rows(db, "bill"))
    client.patch(f"/bills/{r.json()['bill_id']}", headers=auth(world.uids["admin"]), json={"amount": "600.00"})
    changed = rows(db, "bill")[before:]
    assert {n.recipient_uid for n in changed} == {world.uids["patient_a"], world.uids["accountant"], "UID_ACCOUNTANT2"}
    assert all(n.title == "Bill updated" for n in changed)


def test_verified_webhook_payment_notifies_patient_accountants_and_admins(client, db, world, stripe_on):  # noqa: F811
    r = checkout(client, world)
    assert r.status_code == 200, r.text
    sid = stripe_on.created[0]["id"]
    assert deliver(client, event("checkout.session.completed", sid)).status_code == 200
    assert recipients(db, "bill_paid", "/bills") == {world.uids["patient_a"], world.uids["accountant"],
                                                     world.uids["admin"]}
    # A replayed event does not notify again.
    deliver(client, event("checkout.session.completed", sid))
    assert len(rows(db, "bill_paid")) == 3


def test_low_stock_notifies_pharmacists_and_admins_but_not_the_actor(client, db, world, staff_extra):
    mid = world.ids["medicine"]  # 100 in stock
    stock = f"/medicines/{mid}/stock"
    client.post(stock, headers=auth(world.uids["pharmacist"]), json={"change": -50, "reason": "adjustment"})
    assert rows(db, "low_stock") == []
    client.post(stock, headers=auth(world.uids["pharmacist"]), json={"change": -40, "reason": "adjustment"})
    assert recipients(db, "low_stock", "/medicines") == {"UID_PHARMACIST2", world.uids["admin"], "UID_ADMIN2"}
    before = len(rows(db, "low_stock"))
    client.patch(f"/medicines/{mid}", headers=auth(world.uids["pharmacist"]), json={"unit_price": "2.00"})
    assert len(rows(db, "low_stock")) == before  # no stock change, no notification


def test_unknown_section_is_a_programming_error(db):
    from app.services.notification_service import notify

    with pytest.raises(ValueError):
        notify(db, ["X"], kind="x", title="x", body="x", section="/nowhere")


# ── API ───────────────────────────────────────────────────────────────────────

def _seed(db, uid, section="/bills", n=1):
    from app.services.notification_service import notify

    for i in range(n):
        notify(db, [uid], kind="test", title=f"T{i}", body="b", section=section)
    db.commit()


def test_list_is_newest_first_and_only_mine(client, db, world):
    _seed(db, world.uids["patient_a"], n=3)
    _seed(db, world.uids["patient_b"], n=2)
    mine = client.get("/notifications", headers=auth(world.uids["patient_a"])).json()
    assert [n["title"] for n in mine] == ["T2", "T1", "T0"]
    assert len(client.get("/notifications", headers=auth(world.uids["patient_b"])).json()) == 2


def test_list_paging_and_unread_filter(client, db, world):
    uid = world.uids["doctor"]
    _seed(db, uid, n=5)
    first = client.get("/notifications", params={"limit": 2}, headers=auth(uid)).json()
    assert len(first) == 2
    rest = client.get("/notifications", params={"before": first[-1]["notification_id"]}, headers=auth(uid)).json()
    assert len(rest) == 3
    client.post(f"/notifications/{first[0]['notification_id']}/read", headers=auth(uid))
    unread = client.get("/notifications", params={"unread": "true"}, headers=auth(uid)).json()
    assert len(unread) == 4
    assert client.get("/notifications", params={"limit": 51}, headers=auth(uid)).status_code == 422


def test_unread_counts_group_by_section(client, db, world):
    uid = world.uids["admin"]
    _seed(db, uid, "/bills", 4)
    _seed(db, uid, "/appointments", 3)
    _seed(db, world.uids["receptionist"], "/bills", 9)
    assert client.get("/notifications/unread-counts", headers=auth(uid)).json() == {
        "total": 7, "sections": {"/bills": 4, "/appointments": 3}}


def test_read_one_and_others_get_404(client, db, world):
    _seed(db, world.uids["patient_a"])
    nid = client.get("/notifications", headers=auth(world.uids["patient_a"])).json()[0]["notification_id"]
    assert client.post(f"/notifications/{nid}/read", headers=auth(world.uids["patient_b"])).status_code == 404
    assert client.post(f"/notifications/{nid}/read", headers=auth(world.uids["admin"])).status_code == 404
    r = client.post(f"/notifications/{nid}/read", headers=auth(world.uids["patient_a"]))
    assert r.status_code == 200 and r.json()["read_at"]
    assert client.post("/notifications/999999/read", headers=auth(world.uids["patient_a"])).status_code == 404


def test_read_all_by_section_and_only_for_the_caller(client, db, world):
    uid = world.uids["accountant"]
    _seed(db, uid, "/bills", 2)
    _seed(db, uid, "/appointments", 2)
    _seed(db, world.uids["admin"], "/bills", 2)
    assert client.post("/notifications/read-all", headers=auth(uid), json={"section": "/bills"}).status_code == 204
    assert client.get("/notifications/unread-counts", headers=auth(uid)).json() == {
        "total": 2, "sections": {"/appointments": 2}}
    assert client.get("/notifications/unread-counts", headers=auth(world.uids["admin"])).json()["total"] == 2
    assert client.post("/notifications/read-all", headers=auth(uid)).status_code == 204
    assert client.get("/notifications/unread-counts", headers=auth(uid)).json()["total"] == 0
    assert client.post("/notifications/read-all", headers=auth(uid), json={"section": "/nope"}).status_code == 422


def test_legacy_user_role_accounts_can_use_their_notifications(client, db, world):
    uid = world.uids["user"]
    _seed(db, uid, "/dashboard")
    assert client.get("/notifications/unread-counts", headers=auth(uid)).json()["total"] == 1


@pytest.mark.parametrize("method,path", [
    ("get", "/notifications"), ("get", "/notifications/unread-counts"),
    ("post", "/notifications/read-all"), ("post", "/notifications/1/read"),
])
def test_unauthenticated_is_401(client, method, path):
    assert getattr(client, method)(path).status_code == 401
