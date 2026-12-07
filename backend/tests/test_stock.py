"""Medicine stock: prescriptions take and return it, staff restock and adjust, it never goes below zero."""
import threading
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.connection import engine
from app.main import app
from app.models import Medicine, Notification, Prescription, PrescriptionItem, StockMovement
from tests.factories import auth


def add_medicine(db, name: str, stock: int, strength: str = "500mg") -> int:
    m = Medicine(medicine_name=name, generic_name=f"{name}um", dosage_form="Tablet", strength=strength,
                 manufacturer="Synthetic Pharma", unit_price=Decimal("1.00"), stock_quantity=stock)
    db.add(m)
    db.commit()
    return m.medicine_id


def stock(mid: int) -> int:
    with Session(engine) as s:
        return s.get(Medicine, mid).stock_quantity


def movements(mid: int) -> list[tuple]:
    with Session(engine) as s:
        return [(m.delta, m.balance_after, m.reason, m.prescription_item_id) for m in s.scalars(
            select(StockMovement).where(StockMovement.medicine_id == mid).order_by(StockMovement.movement_id))]


def count(model) -> int:
    with Session(engine) as s:
        return s.scalar(select(func.count()).select_from(model))


def line(mid: int, quantity: int) -> dict:
    return {"medicine_id": mid, "dosage": "1 tablet", "frequency": "Daily", "duration": "5 days",
            "quantity": quantity}


@pytest.fixture
def doc(world):
    return auth(world.uids["doctor"])


@pytest.fixture
def meds(db):
    return {"a": add_medicine(db, "Stockamol", 20), "b": add_medicine(db, "Scarcium", 3, "10mg")}


def new_prescription(client, doc, world, items):
    return client.post("/prescriptions/", headers=doc, json={"record_id": world.ids["record_a"], "items": items})


# ── New prescription with medicines ───────────────────────────────────────────

def test_prescription_with_items_deducts_stock_and_records_movements(client, world, doc, meds):
    r = new_prescription(client, doc, world, [line(meds["a"], 5), line(meds["b"], 3)])
    assert r.status_code == 201, r.text
    assert stock(meds["a"]) == 15 and stock(meds["b"]) == 0
    with Session(engine) as s:
        items = {i.medicine_id: i.prescription_item_id for i in s.scalars(
            select(PrescriptionItem).where(PrescriptionItem.prescription_id == r.json()["prescription_id"]))}
    assert movements(meds["a"]) == [(-5, 15, "prescribed", items[meds["a"]])]
    assert movements(meds["b"]) == [(-3, 0, "prescribed", items[meds["b"]])]


def test_one_short_line_saves_nothing(client, world, doc, meds):
    before = count(Prescription), count(PrescriptionItem)
    r = new_prescription(client, doc, world, [line(meds["a"], 5), line(meds["b"], 5)])
    assert r.status_code == 409
    assert r.json()["detail"] == "Not enough stock: Scarcium 10mg has 3, needs 5."
    assert (count(Prescription), count(PrescriptionItem)) == before
    assert stock(meds["a"]) == 20 and stock(meds["b"]) == 3
    assert movements(meds["a"]) == [] and movements(meds["b"]) == []


def test_every_short_line_is_reported_in_one_409(client, world, doc, meds):
    r = new_prescription(client, doc, world, [line(meds["a"], 21), line(meds["b"], 4)])
    assert r.status_code == 409
    assert r.json()["detail"] == "Not enough stock: Stockamol 500mg has 20, needs 21; Scarcium 10mg has 3, needs 4."


# ── Adding, editing and removing lines ────────────────────────────────────────

def test_bulk_add_deducts_each_line(client, world, doc, meds):
    r = client.post("/prescription-items/bulk", headers=doc,
                    json={"prescription_id": world.ids["rx_a"], "items": [line(meds["a"], 7), line(meds["b"], 2)]})
    assert r.status_code == 201, r.text
    ids = {i["medicine_id"]: i["prescription_item_id"] for i in r.json()}
    assert stock(meds["a"]) == 13 and stock(meds["b"]) == 1
    assert movements(meds["a"]) == [(-7, 13, "prescribed", ids[meds["a"]])]
    assert movements(meds["b"]) == [(-2, 1, "prescribed", ids[meds["b"]])]


def test_bulk_add_with_a_short_line_saves_nothing(client, world, doc, meds):
    before = count(PrescriptionItem)
    r = client.post("/prescription-items/bulk", headers=doc,
                    json={"prescription_id": world.ids["rx_a"], "items": [line(meds["a"], 7), line(meds["b"], 9)]})
    assert r.status_code == 409 and "Scarcium 10mg has 3, needs 9" in r.json()["detail"]
    assert count(PrescriptionItem) == before and stock(meds["a"]) == 20 and movements(meds["a"]) == []


def single(client, doc, world, mid, quantity):
    return client.post("/prescription-items/", headers=doc,
                       json={"prescription_id": world.ids["rx_a"], **line(mid, quantity)})


def test_single_add_edit_and_delete_move_stock(client, world, doc, meds):
    mid = meds["a"]
    r = single(client, doc, world, mid, 4)
    assert r.status_code == 201
    iid = r.json()["prescription_item_id"]
    assert stock(mid) == 16

    # More: takes the difference.
    assert client.patch(f"/prescription-items/{iid}", headers=doc, json={"quantity": 10}).status_code == 200
    assert stock(mid) == 10
    # Less: returns the difference.
    assert client.patch(f"/prescription-items/{iid}", headers=doc, json={"quantity": 6}).status_code == 200
    assert stock(mid) == 14
    # Other fields do not touch stock.
    assert client.patch(f"/prescription-items/{iid}", headers=doc, json={"dosage": "2 tablets"}).status_code == 200
    assert stock(mid) == 14
    # More than is left: 409, nothing changes.
    r = client.patch(f"/prescription-items/{iid}", headers=doc, json={"quantity": 21})
    assert r.status_code == 409 and r.json()["detail"] == "Not enough stock: Stockamol 500mg has 14, needs 15 more."
    with Session(engine) as s:
        assert s.get(PrescriptionItem, iid).quantity == 6
    assert stock(mid) == 14
    assert movements(mid) == [
        (-4, 16, "prescribed", iid),
        (-6, 10, "prescription_edit", iid),
        (4, 14, "prescription_edit", iid),
    ]
    # Delete: returns the quantity; the history stays, its item link cleared (ON DELETE SET NULL).
    assert client.delete(f"/prescription-items/{iid}", headers=doc).status_code == 204
    assert stock(mid) == 20
    assert movements(mid) == [
        (-4, 16, "prescribed", None),
        (-6, 10, "prescription_edit", None),
        (4, 14, "prescription_edit", None),
        (6, 20, "returned", None),
    ]


def test_single_add_short_is_409_and_saves_nothing(client, world, doc, meds):
    before = count(PrescriptionItem)
    r = single(client, doc, world, meds["b"], 4)
    assert r.status_code == 409 and r.json()["detail"] == "Not enough stock: Scarcium 10mg has 3, needs 4."
    assert count(PrescriptionItem) == before and stock(meds["b"]) == 3


def test_deleting_a_prescription_returns_all_its_stock(client, world, doc, meds):
    r = new_prescription(client, doc, world, [line(meds["a"], 5), line(meds["b"], 3)])
    rxid = r.json()["prescription_id"]
    assert client.delete(f"/prescriptions/{rxid}", headers=auth(world.uids["admin"])).status_code == 204
    assert stock(meds["a"]) == 20 and stock(meds["b"]) == 3
    assert [m[:3] for m in movements(meds["a"])] == [(-5, 15, "prescribed"), (5, 20, "returned")]
    assert [m[:3] for m in movements(meds["b"])] == [(-3, 0, "prescribed"), (3, 3, "returned")]
    # The prescribed movement survives, its item link cleared by ON DELETE SET NULL.
    assert movements(meds["a"])[0][3] is None
    with Session(engine) as s:
        assert s.get(Prescription, rxid) is None
        assert s.scalar(select(func.count()).select_from(PrescriptionItem)
                        .where(PrescriptionItem.prescription_id == rxid)) == 0


def test_prescription_delete_still_needs_the_permission(client, world, meds):
    rxid = world.ids["rx_a"]
    for role in ("doctor", "pharmacist", "receptionist", "patient_a"):
        assert client.delete(f"/prescriptions/{rxid}", headers=auth(world.uids[role])).status_code == 403


# ── Concurrency ───────────────────────────────────────────────────────────────

def test_two_requests_for_the_last_units_exactly_one_wins(db, world):
    mid = add_medicine(db, "Lastium", 5)
    results = []
    barrier = threading.Barrier(2)

    def worker(rx):
        c = TestClient(app, raise_server_exceptions=False)
        barrier.wait()
        r = c.post("/prescription-items/", headers=auth(world.uids["doctor"]),
                   json={"prescription_id": rx, **line(mid, 5)})
        results.append((r.status_code, r.json()))

    threads = [threading.Thread(target=worker, args=(rx,)) for rx in (world.ids["rx_a"], world.ids["rx_b"])]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert sorted(code for code, _ in results) == [201, 409]
    loser = next(body for code, body in results if code == 409)
    assert loser["detail"] == "Not enough stock: Lastium 500mg has 0, needs 5."
    assert stock(mid) == 0
    assert [m[:3] for m in movements(mid)] == [(-5, 0, "prescribed")]


def test_concurrent_restock_and_prescription_keep_the_count_exact(db, world):
    mid = add_medicine(db, "Busyium", 10)
    barrier = threading.Barrier(4)

    def take(rx):
        c = TestClient(app, raise_server_exceptions=False)
        barrier.wait()
        c.post("/prescription-items/", headers=auth(world.uids["doctor"]), json={"prescription_id": rx, **line(mid, 4)})

    def restock():
        c = TestClient(app, raise_server_exceptions=False)
        barrier.wait()
        c.post(f"/medicines/{mid}/stock", headers=auth(world.uids["pharmacist"]),
               json={"change": 3, "reason": "restock"})

    threads = [threading.Thread(target=take, args=(world.ids["rx_a"],)),
               threading.Thread(target=take, args=(world.ids["rx_b"],)),
               threading.Thread(target=restock), threading.Thread(target=restock)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert stock(mid) == 10 - 8 + 6
    assert stock(mid) == movements(mid)[-1][1]  # the last balance matches the stock


# ── Restock and adjustment ────────────────────────────────────────────────────

@pytest.mark.parametrize("role", ["pharmacist", "admin"])
def test_restock_and_adjustment(client, world, meds, role):
    mid, h = meds["a"], auth(world.uids[role])
    r = client.post(f"/medicines/{mid}/stock", headers=h, json={"change": 30, "reason": "restock", "note": "Delivery 42"})
    assert r.status_code == 200 and r.json()["stock_quantity"] == 50 and r.json()["is_low_stock"] is False
    r = client.post(f"/medicines/{mid}/stock", headers=h, json={"change": -45, "reason": "adjustment", "note": "Expired"})
    assert r.status_code == 200 and r.json()["stock_quantity"] == 5 and r.json()["is_low_stock"] is True
    r = client.post(f"/medicines/{mid}/stock", headers=h, json={"change": -6, "reason": "adjustment"})
    assert r.status_code == 409 and r.json()["detail"] == "Not enough stock: Stockamol 500mg has 5, needs 6."
    assert stock(mid) == 5
    history = client.get(f"/medicines/{mid}/movements", headers=h).json()
    assert [(m["delta"], m["balance_after"], m["reason"], m["note"]) for m in history] == [
        (-45, 5, "adjustment", "Expired"), (30, 50, "restock", "Delivery 42")]
    assert history[0]["actor_uid"] == world.uids[role] and history[0]["actor_name"]


@pytest.mark.parametrize("body", [
    {"change": 0, "reason": "restock"},
    {"change": -1, "reason": "restock"},
    {"change": 0, "reason": "adjustment"},
    {"change": 1_000_001, "reason": "restock"},
    {"change": 5, "reason": "prescribed"},
    {"change": 5, "reason": "restock", "note": "x" * 256},
    {"reason": "restock"},
])
def test_invalid_stock_changes_are_422(client, world, meds, body):
    r = client.post(f"/medicines/{meds['a']}/stock", headers=auth(world.uids["pharmacist"]), json=body)
    assert r.status_code == 422
    assert stock(meds["a"]) == 20


@pytest.mark.parametrize("role", ["doctor", "receptionist", "accountant", "patient_a", "user"])
def test_only_admin_and_pharmacist_change_stock(client, world, meds, role):
    r = client.post(f"/medicines/{meds['a']}/stock", headers=auth(world.uids[role]),
                    json={"change": 5, "reason": "restock"})
    assert r.status_code == 403 and stock(meds["a"]) == 20


def test_unknown_medicine_is_404(client, world):
    h = auth(world.uids["admin"])
    assert client.post("/medicines/999999/stock", headers=h, json={"change": 5, "reason": "restock"}).status_code == 404
    assert client.get("/medicines/999999/movements", headers=h).status_code == 404


def test_patch_cannot_set_stock(client, world, meds):
    r = client.patch(f"/medicines/{meds['a']}", headers=auth(world.uids["admin"]), json={"stock_quantity": 999})
    assert r.status_code == 422 and stock(meds["a"]) == 20 and movements(meds["a"]) == []


# ── Opening stock, list filters, delete ───────────────────────────────────────

def test_new_medicine_records_opening_stock(client, world):
    body = {"medicine_name": "Openium", "generic_name": "Openium", "dosage_form": "Tablet", "strength": "5mg",
            "manufacturer": "Synthetic Pharma", "unit_price": "1.00"}
    h = auth(world.uids["pharmacist"])
    with_stock = client.post("/medicines/", headers=h, json={**body, "stock_quantity": 40}).json()
    assert with_stock["stock_quantity"] == 40 and with_stock["is_low_stock"] is False
    assert [m[:3] for m in movements(with_stock["medicine_id"])] == [(40, 40, "initial")]
    empty = client.post("/medicines/", headers=h, json={**body, "strength": "10mg", "stock_quantity": 0}).json()
    assert empty["stock_quantity"] == 0 and empty["is_low_stock"] is True and movements(empty["medicine_id"]) == []


def test_list_search_and_low_stock_filter(client, world, meds):
    h = auth(world.uids["doctor"])
    names = [m["medicine_name"] for m in client.get("/medicines/", headers=h, params={"limit": 100}).json()]
    assert names == sorted(names)
    assert [m["medicine_id"] for m in client.get("/medicines/", headers=h, params={"q": "scarc"}).json()] == [meds["b"]]
    assert {m["medicine_id"] for m in client.get("/medicines/", headers=h, params={"q": "synthetic pharma"}).json()} >= set(meds.values())
    low = client.get("/medicines/", headers=h, params={"low_stock": "true"}).json()
    assert [m["medicine_id"] for m in low] == [meds["b"]] and low[0]["is_low_stock"] is True
    assert client.get("/medicines/", headers=h, params={"q": "%"}).json() == []  # wildcards are literal


def test_medicine_with_history_can_still_be_deleted(client, world, meds):
    h = auth(world.uids["admin"])
    client.post(f"/medicines/{meds['b']}/stock", headers=h, json={"change": 5, "reason": "restock"})
    assert client.delete(f"/medicines/{meds['b']}", headers=h).status_code == 204
    assert movements(meds["b"]) == []


def test_medicine_on_a_prescription_still_cannot_be_deleted(client, world):
    r = client.delete(f"/medicines/{world.ids['medicine']}", headers=auth(world.uids["admin"]))
    assert r.status_code == 409


# ── Notifications ─────────────────────────────────────────────────────────────

def test_low_stock_notification_when_a_prescription_crosses_the_limit(client, db, world, doc):
    mid = add_medicine(db, "Edgeium", 12)
    assert single(client, doc, world, mid, 1).status_code == 201  # 11: above the limit
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(Notification).where(Notification.kind == "low_stock")) == 0
    client.post("/prescription-items/", headers=doc,
                json={"prescription_id": world.ids["rx_b"], **line(mid, 2)})  # 9: low
    with Session(engine) as s:
        notes = s.scalars(select(Notification).where(Notification.kind == "low_stock")).all()
    assert {n.recipient_uid for n in notes} == {world.uids["pharmacist"], world.uids["admin"]}
    assert "Edgeium 500mg: 9 left." in notes[0].body
