from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.auth.ownership import owned_appointment_clause
from app.models.appointment import Appointment
from app.models.medical_record import MedicalRecord
from app.models.medicine import Medicine
from app.models.prescription import Prescription
from app.models.prescription_item import PrescriptionItem
from app.models.user_profile import UserProfile
from app.services.notification_service import prescription_event
from app.schemas.prescription_item import (
    PrescriptionItemCreate,
    PrescriptionItemLine,
    PrescriptionItemUpdate,
)


def create_prescription_item(
    db: Session, data: PrescriptionItemCreate, actor_uid: str | None = None
) -> PrescriptionItem:
    prescription = db.get(Prescription, data.prescription_id)
    if prescription is None:
        raise HTTPException(status_code=404, detail="Prescription not found.")

    if db.get(Medicine, data.medicine_id) is None:
        raise HTTPException(status_code=404, detail="Medicine not found.")

    duplicate = db.scalars(
        select(PrescriptionItem).where(
            PrescriptionItem.prescription_id == data.prescription_id,
            PrescriptionItem.medicine_id == data.medicine_id,
        )
    ).first()

    if duplicate is not None:
        raise HTTPException(
            status_code=409,
            detail="This medicine is already included in the prescription.",
        )

    item = PrescriptionItem(**data.model_dump())
    db.add(item)
    prescription_event(db, prescription.medical_record.appointment, prescription.prescription_id,
                       added_medicines=True, actor_uid=actor_uid)

    try:
        db.commit()
        db.refresh(item)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Prescription item conflicts with a database constraint.",
        ) from exc

    return item


def create_prescription_items_bulk(
    db: Session,
    prescription_id: int,
    lines: list[PrescriptionItemLine],
    *,
    commit: bool = True,
    actor_uid: str | None = None,
) -> list[PrescriptionItem]:
    """
    Add several medicines to one prescription: all of them or none.

    With commit=False the rows are only flushed, so a caller can save them in
    its own transaction; the caller commits, or rolls back on any error.
    """
    if db.get(Prescription, prescription_id) is None:
        raise HTTPException(status_code=404, detail="Prescription not found.")

    medicine_ids = [line.medicine_id for line in lines]
    found = set(db.scalars(select(Medicine.medicine_id).where(Medicine.medicine_id.in_(medicine_ids))))
    missing = [m for m in medicine_ids if m not in found]
    if missing:
        raise HTTPException(
            status_code=404,
            detail=f"Medicine not found: {', '.join(f'#{m}' for m in missing)}.",
        )

    already = db.execute(
        select(Medicine.medicine_id, Medicine.medicine_name)
        .join(PrescriptionItem, PrescriptionItem.medicine_id == Medicine.medicine_id)
        .where(
            PrescriptionItem.prescription_id == prescription_id,
            Medicine.medicine_id.in_(medicine_ids),
        )
        .order_by(Medicine.medicine_id)
    ).all()
    if already:
        names = ", ".join(f"{row.medicine_name} (#{row.medicine_id})" for row in already)
        raise HTTPException(
            status_code=409,
            detail=f"Already on this prescription: {names}.",
        )

    items = [PrescriptionItem(prescription_id=prescription_id, **line.model_dump()) for line in lines]
    db.add_all(items)

    try:
        db.flush()
        item_ids = [item.prescription_item_id for item in items]
        if commit:
            # With commit=False the caller (create_prescription) sends its own notification.
            prescription = db.get(Prescription, prescription_id)
            prescription_event(db, prescription.medical_record.appointment, prescription_id,
                               added_medicines=True, actor_uid=actor_uid)
            db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="One of these medicines is already on this prescription.",
        ) from exc

    return list(db.scalars(
        select(PrescriptionItem)
        .where(PrescriptionItem.prescription_item_id.in_(item_ids))
        .options(selectinload(PrescriptionItem.medicine))
        .order_by(PrescriptionItem.prescription_item_id)
    ).all())


def get_prescription_items(
    db: Session,
    skip: int = 0,
    limit: int = 20,
    prescription_id: int | None = None,
    owner: UserProfile | None = None,
) -> list[PrescriptionItem]:
    """List items. When `owner` is given, only that patient's are returned."""
    statement = (
        select(PrescriptionItem)
        .options(selectinload(PrescriptionItem.medicine))
        .order_by(PrescriptionItem.prescription_item_id)
    )

    if owner is not None:
        statement = (
            statement.join(Prescription, PrescriptionItem.prescription_id == Prescription.prescription_id)
            .join(MedicalRecord, Prescription.record_id == MedicalRecord.record_id)
            .join(Appointment, MedicalRecord.appointment_id == Appointment.appointment_id)
            .where(owned_appointment_clause(owner))
        )

    if prescription_id is not None:
        statement = statement.where(
            PrescriptionItem.prescription_id == prescription_id
        )

    return list(db.scalars(statement.offset(skip).limit(limit)).all())


def get_prescription_item(
    db: Session, item_id: int
) -> PrescriptionItem | None:
    return db.get(PrescriptionItem, item_id)


def update_prescription_item(
    db: Session,
    item: PrescriptionItem,
    data: PrescriptionItemUpdate,
) -> PrescriptionItem:
    changes = data.changes()


    for field, value in changes.items():
        setattr(item, field, value)

    try:
        db.commit()
        db.refresh(item)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Prescription item update violated a database constraint.",
        ) from exc

    return item


def delete_prescription_item(
    db: Session, item: PrescriptionItem
) -> None:
    db.delete(item)

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Cannot delete this prescription item because related records exist.",
        ) from exc
