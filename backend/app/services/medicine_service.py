from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.medicine import Medicine
from app.models.medicine import LOW_STOCK_LIMIT
from app.models.prescription_item import PrescriptionItem
from app.models.stock_movement import StockMovement
from app.models.user_profile import UserProfile
from app.schemas.medicine import MedicineCreate, MedicineUpdate, StockChangeRequest
from app.services.notification_service import low_stock_event
from app.services.stock_service import apply_change, lock_medicines
from app.services.paging import page_of, search_clause


def create_medicine(db: Session, data: MedicineCreate, actor_uid: str | None = None) -> Medicine:
    """Opening stock is recorded as an 'initial' movement."""
    values = data.model_dump()
    initial = values.pop("stock_quantity")
    medicine = Medicine(**values, stock_quantity=0)
    db.add(medicine)

    try:
        db.flush()
        if initial > 0:
            apply_change(db, medicine, initial, "initial", actor_uid=actor_uid)
        else:
            low_stock_event(db, medicine, actor_uid=actor_uid)  # starts out of stock
        db.commit()
        db.refresh(medicine)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Medicine could not be created because of a database constraint.",
        ) from exc

    return medicine


def get_medicines(
    db: Session, skip: int = 0, limit: int = 20, q: str | None = None, low_stock: bool = False,
    out_of_stock: bool = False,
) -> tuple[list[Medicine], int]:
    """`q` matches name, generic name or manufacturer. Ordered by name."""
    statement = select(Medicine)
    if q:
        statement = statement.where(search_clause(
            q, [Medicine.medicine_name, Medicine.generic_name, Medicine.manufacturer]))
    if low_stock:
        statement = statement.where(Medicine.stock_quantity <= LOW_STOCK_LIMIT)
    if out_of_stock:
        statement = statement.where(Medicine.stock_quantity == 0)
    return page_of(db, statement, pk=Medicine.medicine_id,
                   order_by=(Medicine.medicine_name, Medicine.medicine_id), skip=skip, limit=limit)


def get_medicine(db: Session, medicine_id: int) -> Medicine | None:
    return db.get(Medicine, medicine_id)


def update_medicine(
    db: Session, medicine: Medicine, data: MedicineUpdate, actor_uid: str | None = None
) -> Medicine:
    changes = data.changes()

    for field, value in changes.items():
        setattr(medicine, field, value)

    try:
        db.commit()
        db.refresh(medicine)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Medicine update violated a database constraint.",
        ) from exc

    return medicine


def delete_medicine(db: Session, medicine: Medicine) -> None:
    existing_item = db.scalars(
        select(PrescriptionItem).where(
            PrescriptionItem.medicine_id == medicine.medicine_id
        ).limit(1)
    ).first()

    if existing_item is not None:
        raise HTTPException(
            status_code=409,
            detail="Cannot delete a medicine referenced by a prescription.",
        )

    db.delete(medicine)

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Cannot delete this medicine because related records exist.",
        ) from exc


def change_stock(db: Session, medicine_id: int, data: StockChangeRequest, actor_uid: str | None) -> Medicine:
    """Restock or adjust one medicine under a row lock. 409 if the stock would go below 0."""
    try:
        medicine = lock_medicines(db, [medicine_id]).get(medicine_id)
        if medicine is None:
            raise HTTPException(status_code=404, detail="Medicine not found.")
        apply_change(db, medicine, data.change, data.reason, actor_uid=actor_uid, note=data.note)
        db.commit()
        db.refresh(medicine)
    except HTTPException:
        db.rollback()
        raise
    return medicine


def get_movements(db: Session, medicine_id: int, skip: int = 0, limit: int = 50) -> list[dict]:
    """Newest first, with the actor's display name (or email) when known."""
    rows = db.execute(
        select(StockMovement, UserProfile.display_name, UserProfile.email)
        .outerjoin(UserProfile, UserProfile.firebase_uid == StockMovement.actor_uid)
        .where(StockMovement.medicine_id == medicine_id)
        .order_by(StockMovement.created_at.desc(), StockMovement.movement_id.desc())
        .offset(skip)
        .limit(limit)
    ).all()
    out = []
    for movement, name, email in rows:
        item = {c: getattr(movement, c) for c in (
            "movement_id", "medicine_id", "delta", "balance_after", "reason",
            "prescription_item_id", "actor_uid", "note", "created_at")}
        item["actor_name"] = name or email
        out.append(item)
    return out

