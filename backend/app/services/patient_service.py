from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.appointment import Appointment
from app.models.patient import Patient
from app.models.user_profile import UserProfile
from app.services.notification_service import profile_completed_event
from app.services.paging import full_name, page_of, search_clause
from app.schemas.patient import (
    PatientCreate,
    PatientSelfCreate,
    PatientSelfUpdate,
    PatientUpdate,
    check_identity,
)

IDENTITY_FIELDS = frozenset({"date_of_birth", "nid", "birth_certificate_no"})

UNIQUE_MESSAGES = {
    "uq_patients_nid": "A patient with this NID already exists.",
    "uq_patients_birth_certificate_no": "A patient with this birth certificate number already exists.",
}


def _conflict(exc: IntegrityError, default: str) -> HTTPException:
    """409 naming the identity number that is taken, else the given message."""
    constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
    return HTTPException(status_code=409, detail=UNIQUE_MESSAGES.get(constraint, default))


def create_patient(db: Session, data: PatientCreate) -> Patient:
    patient = Patient(
        **data.model_dump(),
        registered_at=datetime.now(),
    )

    db.add(patient)

    try:
        db.commit()
        db.refresh(patient)
    except IntegrityError as exc:
        db.rollback()
        raise _conflict(exc, "A patient with this email may already exist.") from exc

    return patient


def get_patients(
    db: Session, skip: int = 0, limit: int = 20, q: str | None = None, only_id: int | None = None,
) -> tuple[list[Patient], int]:
    """`q` matches name, phone, email or #ID. `only_id` limits the list to one file (a patient's own)."""
    stmt = select(Patient)
    if only_id is not None:
        stmt = stmt.where(Patient.patient_id == only_id)
    if q:
        stmt = stmt.where(search_clause(
            q, [full_name(Patient.first_name, Patient.last_name), Patient.phone, Patient.email],
            [Patient.patient_id]))
    return page_of(db, stmt, pk=Patient.patient_id, order_by=(Patient.patient_id,), skip=skip, limit=limit)


def get_patient(db: Session, patient_id: int) -> Patient | None:
    return db.get(Patient, patient_id)


def update_patient(
    db: Session,
    patient: Patient,
    data: PatientUpdate,
) -> Patient:
    changes = data.changes()

    # Re-check the identity rule on the merged values when it could change;
    # other edits to patients registered before the rule still succeed.
    if IDENTITY_FIELDS & changes.keys():
        merged = {f: changes[f] if f in changes else getattr(patient, f) for f in IDENTITY_FIELDS}
        try:
            check_identity(merged["date_of_birth"], merged["nid"], merged["birth_certificate_no"])
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    for field, value in changes.items():
        setattr(patient, field, value)

    try:
        db.commit()
        db.refresh(patient)
    except IntegrityError as exc:
        db.rollback()
        raise _conflict(exc, "The update conflicts with an existing database record.") from exc

    return patient


# ── Patient self-service (/patients/me) ───────────────────────────────────────

# Filled in by the patient only while empty; after that only staff change them.
WRITE_ONCE_FIELDS = ("blood_group", "nid", "birth_certificate_no")

_WRITE_ONCE_LABELS = {
    "blood_group": "blood group",
    "nid": "NID",
    "birth_certificate_no": "birth certificate number",
}


def create_own_patient(db: Session, user: UserProfile, data: PatientSelfCreate) -> Patient:
    """
    Create the caller's patient file and link it to their account in one
    transaction. Bookings this account made before it had a file (no patient
    record, so no medical record or bill) are attached to the new file.
    """
    # Lock the profile row so two simultaneous requests cannot create two files.
    # populate_existing re-reads the row: the copy loaded during authentication
    # may predate another request's commit.
    profile = db.scalars(
        select(UserProfile)
        .where(UserProfile.firebase_uid == user.firebase_uid)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    if profile.patient_id is not None:
        raise HTTPException(status_code=409, detail="Your patient profile already exists.")

    # The verified account email is copied unless another file already uses it
    # (e.g. a walk-in registration). Files are never matched or merged by email.
    email = profile.email
    if email and db.scalar(select(Patient.patient_id).where(Patient.email == email)) is not None:
        email = None

    patient = Patient(**data.model_dump(), email=email, registered_at=datetime.now())
    db.add(patient)
    try:
        db.flush()
        profile.patient_id = patient.patient_id
        bookings = db.scalars(
            select(Appointment).where(
                Appointment.firebase_uid == profile.firebase_uid,
                Appointment.patient_id.is_(None),
            )
        ).all()
        for appointment in bookings:
            if appointment.medical_record is None and appointment.bill is None:
                appointment.patient_id = patient.patient_id
        profile_completed_event(db, profile, patient)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise _conflict(exc, "Your patient profile could not be saved because it conflicts with existing data.") from exc
    db.refresh(patient)
    return patient


def update_own_patient(db: Session, patient: Patient, data: PatientSelfUpdate) -> Patient:
    changes = data.changes()

    for field in WRITE_ONCE_FIELDS:
        current = getattr(patient, field)
        if field in changes and current is not None and changes[field] != current:
            raise HTTPException(
                status_code=409,
                detail=f"Your {_WRITE_ONCE_LABELS[field]} is already saved. Please ask reception to change it.",
            )

    if IDENTITY_FIELDS & changes.keys():
        merged = {f: changes[f] if f in changes else getattr(patient, f) for f in IDENTITY_FIELDS}
        try:
            check_identity(merged["date_of_birth"], merged["nid"], merged["birth_certificate_no"])
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    for field, value in changes.items():
        setattr(patient, field, value)
    try:
        db.commit()
        db.refresh(patient)
    except IntegrityError as exc:
        db.rollback()
        raise _conflict(exc, "The update conflicts with an existing database record.") from exc
    return patient


def delete_patient(db: Session, patient: Patient) -> None:
    db.delete(patient)

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Cannot delete this patient because related records exist.",
        ) from exc