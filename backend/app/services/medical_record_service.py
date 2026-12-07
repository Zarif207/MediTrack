from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.auth.ownership import owned_appointment_clause
from app.models.appointment import Appointment
from app.models.medical_record import MedicalRecord
from app.models.patient import Patient
from app.models.user_profile import UserProfile
from app.services.notification_service import medical_record_event
from app.services.paging import full_name, page_of, search_clause
from app.schemas.medical_record import (
    MedicalRecordCreate,
    MedicalRecordUpdate,
)

_APPOINTMENT_DETAILS = (
    selectinload(MedicalRecord.appointment).selectinload(Appointment.patient),
    selectinload(MedicalRecord.appointment).selectinload(Appointment.booker),
)


def create_medical_record(
    db: Session,
    data: MedicalRecordCreate,
    actor_uid: str | None = None,
) -> MedicalRecord:
    appointment = db.get(Appointment, data.appointment_id)

    if appointment is None:
        raise HTTPException(
            status_code=404,
            detail="Appointment not found.",
        )

    if appointment.patient_id is None:
        raise HTTPException(
            status_code=409,
            detail=(
                "Associate this appointment with a patient record before "
                "adding a medical record."
            ),
        )

    if appointment.status in ("cancelled", "no_show"):
        raise HTTPException(
            status_code=409,
            detail="Medical records cannot be added to cancelled or no-show appointments.",
        )

    if appointment.medical_record is not None:
        raise HTTPException(
            status_code=409,
            detail="This appointment already has a medical record.",
        )

    record = MedicalRecord(
        **data.model_dump(),
        record_date=datetime.now(),
    )

    db.add(record)
    medical_record_event(db, appointment, actor_uid=actor_uid)

    try:
        db.commit()
        db.refresh(record)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail=(
                "A medical record already exists for this appointment "
                "or a database constraint was violated."
            ),
        ) from exc

    return record


def get_medical_records(
    db: Session,
    skip: int = 0,
    limit: int = 20,
    appointment_id: int | None = None,
    owner: UserProfile | None = None,
    q: str | None = None,
    newest_first: bool = False,
) -> tuple[list[MedicalRecord], int]:
    """
    List records. When `owner` is given, only that patient's are returned and
    counted. `q` matches the patient, diagnosis, symptoms, or a record or
    appointment number.
    """
    statement = select(MedicalRecord)
    if owner is not None or q:
        statement = statement.join(Appointment, MedicalRecord.appointment_id == Appointment.appointment_id)
    if owner is not None:
        statement = statement.where(owned_appointment_clause(owner))
    if appointment_id is not None:
        statement = statement.where(MedicalRecord.appointment_id == appointment_id)
    if q:
        statement = (
            statement.outerjoin(Patient, Appointment.patient_id == Patient.patient_id)
            .outerjoin(UserProfile, Appointment.firebase_uid == UserProfile.firebase_uid)
            .where(search_clause(q, [full_name(Patient.first_name, Patient.last_name), UserProfile.display_name, UserProfile.email, MedicalRecord.diagnosis, MedicalRecord.symptoms],
                                 [MedicalRecord.record_id, MedicalRecord.appointment_id]))
        )
    order = ((MedicalRecord.record_date.desc(), MedicalRecord.record_id.desc()) if newest_first
             else (MedicalRecord.record_id,))
    return page_of(db, statement, pk=MedicalRecord.record_id, order_by=order, skip=skip, limit=limit,
                   options=_APPOINTMENT_DETAILS)


def get_medical_record(
    db: Session,
    record_id: int,
) -> MedicalRecord | None:
    return db.get(MedicalRecord, record_id)


def update_medical_record(
    db: Session,
    record: MedicalRecord,
    data: MedicalRecordUpdate,
) -> MedicalRecord:
    changes = data.changes()

    for field, value in changes.items():
        setattr(record, field, value)

    try:
        db.commit()
        db.refresh(record)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Medical record update violated a database constraint.",
        ) from exc

    return record


def delete_medical_record(
    db: Session,
    record: MedicalRecord,
) -> None:
    if record.prescriptions:
        raise HTTPException(
            status_code=409,
            detail=(
                "Cannot delete a medical record that has linked prescriptions."
            ),
        )

    db.delete(record)

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Cannot delete this medical record because related records exist.",
        ) from exc