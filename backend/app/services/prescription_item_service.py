from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.auth.ownership import owned_appointment_clause
from app.models.appointment import Appointment
from app.models.medical_record import MedicalRecord
from app.models.medicine import Medicine
from app.models.patient import Patient
from app.models.prescription import Prescription
from app.models.prescription_item import PrescriptionItem
from app.models.user_profile import UserProfile
from app.services.notification_service import prescription_event
from app.services.stock_service import Change, apply_change, apply_changes, check_available, lock_medicines
from app.services.paging import full_name, page_of, search_clause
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

    # Lock the medicine row: its stock is deducted in this transaction.
    medicine = lock_medicines(db, [data.medicine_id]).get(data.medicine_id)
    if medicine is None:
        db.rollback()
        raise HTTPException(status_code=404, detail="Medicine not found.")

    duplicate = db.scalars(
        select(PrescriptionItem).where(
            PrescriptionItem.prescription_id == data.prescription_id,
            PrescriptionItem.medicine_id == data.medicine_id,
        )
    ).first()

    if duplicate is not None:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="This medicine is already included in the prescription.",
        )

    try:
        item = PrescriptionItem(**data.model_dump())
        db.add(item)
        db.flush()
        apply_change(db, medicine, -item.quantity, "prescribed",
                     prescription_item_id=item.prescription_item_id, actor_uid=actor_uid)
        prescription_event(db, prescription.medical_record.appointment, prescription.prescription_id,
                           added_medicines=True, actor_uid=actor_uid)
        db.commit()
        db.refresh(item)
    except HTTPException:
        db.rollback()
        raise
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

    Each line's quantity is deducted from stock in the same transaction. If any
    medicine is short, one 409 lists all of them and nothing is saved.
    """
    def fail(exc: HTTPException):
        if commit:
            db.rollback()
        raise exc

    if db.get(Prescription, prescription_id) is None:
        raise HTTPException(status_code=404, detail="Prescription not found.")

    medicine_ids = [line.medicine_id for line in lines]
    locked = lock_medicines(db, medicine_ids)
    missing = [m for m in medicine_ids if m not in locked]
    if missing:
        fail(HTTPException(
            status_code=404,
            detail=f"Medicine not found: {', '.join(f'#{m}' for m in missing)}.",
        ))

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
        fail(HTTPException(
            status_code=409,
            detail=f"Already on this prescription: {names}.",
        ))

    changes = [Change(locked[line.medicine_id], -line.quantity, "prescribed") for line in lines]
    try:
        check_available(changes)  # one 409 naming every short medicine, before anything is added
    except HTTPException as exc:
        fail(exc)

    items = [PrescriptionItem(prescription_id=prescription_id, **line.model_dump()) for line in lines]
    db.add_all(items)

    try:
        db.flush()
        item_ids = [item.prescription_item_id for item in items]
        for change, item in zip(changes, items):
            change.prescription_item_id = item.prescription_item_id
        apply_changes(db, changes, actor_uid=actor_uid)
        if commit:
            # With commit=False the caller (create_prescription) sends its own notification.
            prescription = db.get(Prescription, prescription_id)
            prescription_event(db, prescription.medical_record.appointment, prescription_id,
                               added_medicines=True, actor_uid=actor_uid)
            db.commit()
    except HTTPException:
        if commit:
            db.rollback()
        raise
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
    q: str | None = None,
) -> tuple[list[PrescriptionItem], int]:
    """
    List items. When `owner` is given, only that patient's are returned and
    counted. `q` matches the medicine, the patient, or the prescription number.
    """
    statement = select(PrescriptionItem)
    if owner is not None or q:
        statement = (
            statement.join(Prescription, PrescriptionItem.prescription_id == Prescription.prescription_id)
            .join(MedicalRecord, Prescription.record_id == MedicalRecord.record_id)
            .join(Appointment, MedicalRecord.appointment_id == Appointment.appointment_id)
        )
    if owner is not None:
        statement = statement.where(owned_appointment_clause(owner))
    if prescription_id is not None:
        statement = statement.where(PrescriptionItem.prescription_id == prescription_id)
    if q:
        statement = (
            statement.join(Medicine, PrescriptionItem.medicine_id == Medicine.medicine_id)
            .outerjoin(Patient, Appointment.patient_id == Patient.patient_id)
            .outerjoin(UserProfile, Appointment.firebase_uid == UserProfile.firebase_uid)
            .where(search_clause(q, [Medicine.medicine_name, full_name(Patient.first_name, Patient.last_name), UserProfile.display_name, UserProfile.email],
                                 [PrescriptionItem.prescription_id]))
        )
    return page_of(db, statement, pk=PrescriptionItem.prescription_item_id,
                   order_by=(PrescriptionItem.prescription_item_id,), skip=skip, limit=limit,
                   options=(
                       selectinload(PrescriptionItem.medicine),
                       selectinload(PrescriptionItem.prescription).selectinload(Prescription.medical_record)
                       .selectinload(MedicalRecord.appointment).selectinload(Appointment.patient),
                       selectinload(PrescriptionItem.prescription).selectinload(Prescription.medical_record)
                       .selectinload(MedicalRecord.appointment).selectinload(Appointment.booker),
                   ))


def get_prescription_item(
    db: Session, item_id: int
) -> PrescriptionItem | None:
    return db.get(PrescriptionItem, item_id)


def _lock_item(db: Session, item: PrescriptionItem) -> tuple[PrescriptionItem, Medicine]:
    """Lock the item's medicine, then the item itself (always in that order), and reload both."""
    medicine = lock_medicines(db, [item.medicine_id])[item.medicine_id]
    locked = db.scalars(
        select(PrescriptionItem)
        .where(PrescriptionItem.prescription_item_id == item.prescription_item_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).first()
    if locked is None:  # removed by a concurrent request
        db.rollback()
        raise HTTPException(status_code=404, detail="Prescription item not found.")
    return locked, medicine


def update_prescription_item(
    db: Session,
    item: PrescriptionItem,
    data: PrescriptionItemUpdate,
    actor_uid: str | None = None,
) -> PrescriptionItem:
    """A quantity change moves the difference: more takes stock, less returns it."""
    changes = data.changes()

    try:
        if "quantity" in changes:
            item, medicine = _lock_item(db, item)
            extra = changes["quantity"] - item.quantity
            if extra:
                apply_change(db, medicine, -extra, "prescription_edit", prescription_item_id=item.prescription_item_id,
                             actor_uid=actor_uid, more=True,
                             note=f"Quantity {item.quantity} → {changes['quantity']}")
        for field, value in changes.items():
            setattr(item, field, value)
        db.commit()
        db.refresh(item)
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Prescription item update violated a database constraint.",
        ) from exc

    return item


def return_item_stock(db: Session, item: PrescriptionItem, medicine: Medicine, actor_uid: str | None) -> None:
    """Put a removed line's quantity back (the caller deletes the item and commits)."""
    apply_change(db, medicine, item.quantity, "returned", actor_uid=actor_uid,
                 note=f"Prescription #{item.prescription_id}: line removed")


def delete_prescription_item(
    db: Session, item: PrescriptionItem, actor_uid: str | None = None
) -> None:
    try:
        item, medicine = _lock_item(db, item)
        return_item_stock(db, item, medicine, actor_uid)
        db.delete(item)
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Cannot delete this prescription item because related records exist.",
        ) from exc
