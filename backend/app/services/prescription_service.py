from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.auth.ownership import owned_appointment_clause
from app.models.appointment import Appointment
from app.models.medical_record import MedicalRecord
from app.models.patient import Patient
from app.models.prescription import Prescription
from app.models.prescription_item import PrescriptionItem
from app.models.user_profile import UserProfile
from app.schemas.prescription import PrescriptionCreate, PrescriptionUpdate
from app.services.notification_service import prescription_event
from app.services.prescription_item_service import create_prescription_items_bulk, return_item_stock
from app.services.stock_service import lock_medicines
from app.services.paging import full_name, page_of, search_clause

_RECORD_DETAILS = (
    selectinload(Prescription.medical_record)
    .selectinload(MedicalRecord.appointment)
    .selectinload(Appointment.patient),
    selectinload(Prescription.medical_record)
    .selectinload(MedicalRecord.appointment)
    .selectinload(Appointment.booker),
)


def create_prescription(
    db: Session, data: PrescriptionCreate, actor_uid: str | None = None
) -> Prescription:
    record = db.get(MedicalRecord, data.record_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Medical record not found.")

    prescription = Prescription(
        **data.model_dump(exclude={"items"}),
        prescription_date=datetime.now(),
    )
    db.add(prescription)

    # The prescription and its medicines are saved together, or not at all.
    try:
        db.flush()
        if data.items:
            create_prescription_items_bulk(db, prescription.prescription_id, data.items, commit=False,
                                              actor_uid=actor_uid)
        prescription_event(db, record.appointment, prescription.prescription_id, added_medicines=False,
                           actor_uid=actor_uid)
        db.commit()
        db.refresh(prescription)
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Prescription could not be created because of a database constraint.",
        ) from exc

    return prescription


def get_prescriptions(
    db: Session,
    skip: int = 0,
    limit: int = 20,
    record_id: int | None = None,
    owner: UserProfile | None = None,
    q: str | None = None,
    newest_first: bool = False,
) -> tuple[list[Prescription], int]:
    """
    List prescriptions. When `owner` is given, only that patient's are returned
    and counted. `q` matches the patient, the instructions, or #ID.
    """
    statement = select(Prescription)
    if owner is not None or q:
        statement = (
            statement.join(MedicalRecord, Prescription.record_id == MedicalRecord.record_id)
            .join(Appointment, MedicalRecord.appointment_id == Appointment.appointment_id)
        )
    if owner is not None:
        statement = statement.where(owned_appointment_clause(owner))
    if record_id is not None:
        statement = statement.where(Prescription.record_id == record_id)
    if q:
        statement = (
            statement.outerjoin(Patient, Appointment.patient_id == Patient.patient_id)
            .outerjoin(UserProfile, Appointment.firebase_uid == UserProfile.firebase_uid)
            .where(search_clause(q, [full_name(Patient.first_name, Patient.last_name), UserProfile.display_name, UserProfile.email, Prescription.instructions],
                                 [Prescription.prescription_id]))
        )
    order = ((Prescription.prescription_date.desc(), Prescription.prescription_id.desc()) if newest_first
             else (Prescription.prescription_id,))
    return page_of(db, statement, pk=Prescription.prescription_id, order_by=order, skip=skip, limit=limit,
                   options=(*_RECORD_DETAILS, selectinload(Prescription.prescription_items)))


def get_prescription(
    db: Session, prescription_id: int
) -> Prescription | None:
    return db.get(Prescription, prescription_id)


def update_prescription(
    db: Session, prescription: Prescription, data: PrescriptionUpdate
) -> Prescription:
    changes = data.changes()

    for field, value in changes.items():
        setattr(prescription, field, value)

    try:
        db.commit()
        db.refresh(prescription)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Prescription update violated a database constraint.",
        ) from exc

    return prescription


def delete_prescription(db: Session, prescription: Prescription, actor_uid: str | None = None) -> None:
    """Delete the prescription and its lines, returning every line's quantity to stock, in one transaction."""
    try:
        medicine_ids = db.scalars(
            select(PrescriptionItem.medicine_id)
            .where(PrescriptionItem.prescription_id == prescription.prescription_id)
        ).all()
        medicines = lock_medicines(db, medicine_ids)  # medicines first, then items: same order everywhere
        items = db.scalars(
            select(PrescriptionItem)
            .where(PrescriptionItem.prescription_id == prescription.prescription_id)
            .order_by(PrescriptionItem.prescription_item_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).all()
        for item in items:
            medicine = medicines.get(item.medicine_id) or lock_medicines(db, [item.medicine_id])[item.medicine_id]
            return_item_stock(db, item, medicine, actor_uid)
            db.delete(item)
        db.flush()
        db.delete(prescription)
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Cannot delete this prescription because related records exist.",
        ) from exc
