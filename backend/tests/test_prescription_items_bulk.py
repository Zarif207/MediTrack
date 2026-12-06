"""Adding several medicines to a prescription at once: all or nothing, same access rules as one."""
from decimal import Decimal

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.connection import engine
from app.models import Medicine, Prescription, PrescriptionItem
from tests.factories import auth


def add_medicines(db, count: int) -> list[int]:
    meds = [
        Medicine(medicine_name=f"Bulkamol {i}", generic_name="Bulkamolum", dosage_form="Tablet",
                 strength=f"{100 + i}mg", manufacturer="Synthetic Pharma", unit_price=Decimal("12.00"),
                 stock_quantity=50)
        for i in range(count)
    ]
    db.add_all(meds)
    db.commit()
    return [m.medicine_id for m in meds]


def line(medicine_id: int, **extra) -> dict:
    return {"medicine_id": medicine_id, "dosage": "1 tablet", "frequency": "Twice daily",
            "duration": "5 days", "quantity": 10, **extra}


def item_count(prescription_id: int | None = None) -> int:
    with Session(engine) as s:
        q = select(func.count()).select_from(PrescriptionItem)
        if prescription_id is not None:
            q = q.where(PrescriptionItem.prescription_id == prescription_id)
        return s.scalar(q)


def prescription_count() -> int:
    with Session(engine) as s:
        return s.scalar(select(func.count()).select_from(Prescription))


def bulk(client, uid, prescription_id, items):
    return client.post("/prescription-items/bulk", headers=auth(uid),
                       json={"prescription_id": prescription_id, "items": items})


@pytest.mark.parametrize("role", ["doctor", "admin"])
def test_writer_adds_three_medicines(client, db, world, role):
    meds = add_medicines(db, 3)
    rx = world.ids["rx_a"]
    r = bulk(client, world.uids[role], rx, [line(m, quantity=i + 1) for i, m in enumerate(meds)])
    assert r.status_code == 201, r.text
    body = r.json()
    assert [i["medicine_id"] for i in body] == meds
    assert [i["quantity"] for i in body] == [1, 2, 3]
    assert {i["prescription_id"] for i in body} == {rx}
    assert body[0]["medicine_name"] == "Bulkamol 0" and body[0]["medicine_strength"] == "100mg"
    assert item_count(rx) == 1 + 3  # the factory item plus three new ones


def test_unknown_medicine_rejects_the_whole_request(client, db, world):
    meds = add_medicines(db, 2)
    before = item_count()
    r = bulk(client, world.uids["doctor"], world.ids["rx_a"], [line(meds[0]), line(999999), line(meds[1])])
    assert r.status_code == 404
    assert "#999999" in r.json()["detail"]
    assert item_count() == before


def test_missing_prescription_is_404(client, db, world):
    meds = add_medicines(db, 1)
    r = bulk(client, world.uids["doctor"], 999999, [line(meds[0])])
    assert r.status_code == 404 and r.json()["detail"] == "Prescription not found."


def test_duplicate_medicine_in_request_is_422(client, db, world):
    meds = add_medicines(db, 2)
    before = item_count()
    r = bulk(client, world.uids["doctor"], world.ids["rx_a"], [line(meds[0]), line(meds[1]), line(meds[0])])
    assert r.status_code == 422
    assert f"#{meds[0]}" in r.text
    assert item_count() == before


def test_medicine_already_on_prescription_is_409_and_nothing_saved(client, db, world):
    meds = add_medicines(db, 2)
    before = item_count()
    # world.medicine (Testamol) is already on rx_a.
    r = bulk(client, world.uids["doctor"], world.ids["rx_a"], [line(meds[0]), line(world.ids["medicine"]), line(meds[1])])
    assert r.status_code == 409
    assert "Testamol" in r.json()["detail"] and f"#{world.ids['medicine']}" in r.json()["detail"]
    assert item_count() == before


def test_database_conflict_during_save_is_409_and_rolled_back(client, db, world, monkeypatch):
    """Another request adds one of the medicines between the checks and the insert."""
    meds = add_medicines(db, 2)
    rx = world.ids["rx_a"]
    original_add_all = Session.add_all

    def add_all_after_competing_insert(self, instances):
        monkeypatch.setattr(Session, "add_all", original_add_all)
        with Session(engine) as other:
            other.add(PrescriptionItem(prescription_id=rx, medicine_id=meds[1], dosage="1", frequency="Daily",
                                       duration="1 day", quantity=1))
            other.commit()
        return original_add_all(self, instances)

    monkeypatch.setattr(Session, "add_all", add_all_after_competing_insert)
    r = bulk(client, world.uids["doctor"], rx, [line(meds[0]), line(meds[1])])
    assert r.status_code == 409
    assert r.json()["detail"] == "One of these medicines is already on this prescription."
    assert "psycopg" not in r.text and "UniqueViolation" not in r.text
    with Session(engine) as s:
        on_rx = set(s.scalars(select(PrescriptionItem.medicine_id).where(PrescriptionItem.prescription_id == rx)))
    assert on_rx == {world.ids["medicine"], meds[1]}  # meds[0] was not saved


def test_empty_list_is_422(client, world):
    assert bulk(client, world.uids["doctor"], world.ids["rx_a"], []).status_code == 422


def test_more_than_twenty_items_is_422(client, db, world):
    meds = add_medicines(db, 21)
    before = item_count()
    assert bulk(client, world.uids["doctor"], world.ids["rx_a"], [line(m) for m in meds]).status_code == 422
    assert item_count() == before
    assert bulk(client, world.uids["doctor"], world.ids["rx_a"], [line(m) for m in meds[:20]]).status_code == 201


def test_line_fields_use_the_single_item_limits(client, db, world):
    meds = add_medicines(db, 2)
    r = bulk(client, world.uids["doctor"], world.ids["rx_a"], [line(meds[0]), line(meds[1], quantity=0)])
    assert r.status_code == 422
    assert "items" in r.text and "quantity" in r.text
    assert bulk(client, world.uids["doctor"], world.ids["rx_a"], [line(meds[0], dosage="")]).status_code == 422


@pytest.mark.parametrize("role", ["patient_a", "pharmacist", "accountant", "receptionist", "user"])
def test_read_only_roles_are_403(client, db, world, role):
    meds = add_medicines(db, 1)
    before = item_count()
    assert bulk(client, world.uids[role], world.ids["rx_a"], [line(meds[0])]).status_code == 403
    assert item_count() == before


@pytest.mark.parametrize("role", ["doctor2", "doctor_unlinked"])
def test_doctor_without_access_to_the_prescription_gets_404(client, db, world, role):
    meds = add_medicines(db, 1)
    before = item_count()
    r = bulk(client, world.uids[role], world.ids["rx_a"], [line(meds[0])])
    assert r.status_code == 404
    assert item_count() == before


# ── New prescription with medicines ───────────────────────────────────────────

def test_new_prescription_with_two_medicines(client, db, world):
    meds = add_medicines(db, 2)
    r = client.post("/prescriptions/", headers=auth(world.uids["doctor"]), json={
        "record_id": world.ids["record_a"], "instructions": "After food",
        "items": [line(meds[0]), line(meds[1], quantity=4)]})
    assert r.status_code == 201, r.text
    rxid = r.json()["prescription_id"]
    items = client.get("/prescription-items/", params={"prescription_id": rxid},
                       headers=auth(world.uids["doctor"])).json()
    assert sorted((i["medicine_id"], i["quantity"]) for i in items) == [(meds[0], 10), (meds[1], 4)]


def test_new_prescription_without_items_still_works(client, world):
    r = client.post("/prescriptions/", headers=auth(world.uids["doctor"]),
                    json={"record_id": world.ids["record_a"], "instructions": "Rest"})
    assert r.status_code == 201
    assert item_count(r.json()["prescription_id"]) == 0


def test_new_prescription_with_a_bad_medicine_saves_nothing(client, db, world):
    meds = add_medicines(db, 1)
    before_rx, before_items = prescription_count(), item_count()
    r = client.post("/prescriptions/", headers=auth(world.uids["doctor"]), json={
        "record_id": world.ids["record_a"], "items": [line(meds[0]), line(999999)]})
    assert r.status_code == 404 and "#999999" in r.json()["detail"]
    assert prescription_count() == before_rx
    assert item_count() == before_items


@pytest.mark.parametrize("items", [
    "duplicate",
    "too_many",
])
def test_new_prescription_item_list_validation(client, db, world, items):
    meds = add_medicines(db, 21)
    lines = [line(meds[0]), line(meds[0])] if items == "duplicate" else [line(m) for m in meds]
    before_rx = prescription_count()
    r = client.post("/prescriptions/", headers=auth(world.uids["doctor"]),
                    json={"record_id": world.ids["record_a"], "items": lines})
    assert r.status_code == 422
    assert prescription_count() == before_rx
