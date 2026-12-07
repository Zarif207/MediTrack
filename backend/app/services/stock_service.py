"""
The only code that changes medicines.stock_quantity.

Every change locks the medicine rows first (SELECT ... FOR NO KEY UPDATE, always in
medicine_id order so two requests cannot deadlock), checks that no balance
would go below zero, updates the stock and writes a StockMovement. Functions
here only flush: the caller commits once, so stock, movements and the
prescription rows that caused them are saved together or not at all.
"""
from collections.abc import Iterable
from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.medicine import LOW_STOCK_LIMIT, Medicine
from app.models.stock_movement import STOCK_REASONS, StockMovement
from app.services.notification_service import low_stock_event


def lock_medicines(db: Session, ids: Iterable[int]) -> dict[int, Medicine]:
    """Lock and return the medicines with these ids (missing ids are simply absent)."""
    wanted = sorted(set(ids))
    if not wanted:
        return {}
    rows = db.scalars(
        select(Medicine)
        .where(Medicine.medicine_id.in_(wanted))
        .order_by(Medicine.medicine_id)
        # FOR NO KEY UPDATE: stock changes wait for each other, but inserts that
        # merely reference the medicine (foreign-key checks) are not blocked.
        .with_for_update(key_share=True)
        # The rows may already be in the session; reload the locked values.
        .execution_options(populate_existing=True)
    ).all()
    return {m.medicine_id: m for m in rows}


def label(medicine: Medicine) -> str:
    return f"{medicine.medicine_name} {medicine.strength}".strip()


@dataclass
class Change:
    medicine: Medicine
    delta: int
    reason: str
    prescription_item_id: int | None = None
    note: str | None = None


def check_available(changes: Iterable[Change], *, more: bool = False) -> None:
    """Raise one 409 naming every medicine that would go below zero. Changes per medicine are summed."""
    totals: dict[int, list] = {}
    for c in changes:
        entry = totals.setdefault(c.medicine.medicine_id, [c.medicine, 0])
        entry[1] += c.delta
    short = [
        f"{label(m)} has {m.stock_quantity}, needs {-delta}{' more' if more else ''}"
        for m, delta in totals.values()
        if m.stock_quantity + delta < 0
    ]
    if short:
        raise HTTPException(status_code=409, detail=f"Not enough stock: {'; '.join(short)}.")


def apply_change(
    db: Session,
    medicine: Medicine,
    delta: int,
    reason: str,
    *,
    prescription_item_id: int | None = None,
    actor_uid: str | None = None,
    note: str | None = None,
    more: bool = False,
) -> StockMovement:
    """Apply one change to a locked medicine. 409 if the stock would go below 0."""
    if reason not in STOCK_REASONS:
        raise ValueError(f"Unknown stock movement reason: {reason}")
    if delta == 0:
        raise ValueError("A stock movement must change the stock.")
    check_available([Change(medicine, delta, reason)], more=more)
    medicine.stock_quantity += delta
    movement = StockMovement(
        medicine_id=medicine.medicine_id, delta=delta, balance_after=medicine.stock_quantity,
        reason=reason, prescription_item_id=prescription_item_id, actor_uid=actor_uid,
        note=(note or None),
    )
    db.add(movement)
    # Notify when stock goes down into the low range (or a new medicine starts there);
    # returning units to a medicine that is still low does not notify again.
    if (delta < 0 or reason == "initial") and medicine.stock_quantity <= LOW_STOCK_LIMIT:
        low_stock_event(db, medicine, actor_uid=actor_uid)
    db.flush()
    return movement


def apply_changes(db: Session, changes: list[Change], *, actor_uid: str | None = None, more: bool = False) -> None:
    """Check every change first (one 409 listing all shortages), then apply them."""
    check_available(changes, more=more)
    for c in changes:
        if c.delta:
            apply_change(db, c.medicine, c.delta, c.reason, prescription_item_id=c.prescription_item_id,
                         actor_uid=actor_uid, note=c.note, more=more)
