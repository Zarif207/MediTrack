"""
Appointments router.

  POST   /appointments/book          patient with a patient file   self-booking (owner = verified UID)
  POST   /appointments/{id}/cancel   patient          cancel own upcoming appointment
  POST   /appointments/              appointments:write   staff scheduling for a patient record
  GET    /appointments/              patient (own) | appointments:read
  GET    /appointments/{id}          patient (own) | appointments:read
  PATCH  /appointments/{id}          appointments:write
  DELETE /appointments/{id}          appointments:delete

A patient-role account books once it has completed its own patient profile
(POST /patients/me). The booking is stored against the Firebase UID taken from
the verified ID token and the account's patient file; the body cannot choose
either. Bookings made before profiles were required may still have no patient
file; completing the profile attaches them.
"""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.auth.dependencies import (
    allow_patient_or,
    require_patient,
    require_patient_file,
    require_permission,
)
from app.auth.ownership import can_access, is_patient, is_scoped, not_found, owns_appointment
from app.database.dependencies import get_db
from app.models.user_profile import UserProfile
from app.routes.params import IdPath, IdQuery, Limit, SearchQuery, Skip
from app.services.paging import clean_q, set_total
from app.schemas.appointment import (
    AppointmentCreate,
    AppointmentResponse,
    AppointmentStatus,
    AppointmentUpdate,
    PatientBookingRequest,
)
from app.services.appointment_service import (
    book_appointment,
    cancel_by_patient,
    create_appointment,
    delete_appointment,
    get_appointment,
    get_appointments,
    update_appointment,
)

router = APIRouter(prefix="/appointments", tags=["Appointments"])


@router.post(
    "/book",
    response_model=AppointmentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Patient self-booking — the owner is the verified Firebase account",
)
def book_appointment_endpoint(
    data: PatientBookingRequest,
    current_user: Annotated[UserProfile, Depends(require_patient_file())],
    db: Session = Depends(get_db),
):
    return book_appointment(db, current_user, data)


@router.post("/", response_model=AppointmentResponse, status_code=status.HTTP_201_CREATED)
def create_appointment_endpoint(
    data: AppointmentCreate,
    current_user: Annotated[UserProfile, Depends(require_permission("appointments:write"))],
    db: Session = Depends(get_db),
):
    return create_appointment(db, data, actor_uid=current_user.firebase_uid)


@router.get("/", response_model=list[AppointmentResponse])
def list_appointments(
    response: Response,
    current_user: Annotated[UserProfile, Depends(allow_patient_or("appointments:read"))],
    skip: Skip = 0,
    limit: Limit = 20,
    patient_id: IdQuery | None = None,
    doctor_id: IdQuery | None = None,
    appointment_status: AppointmentStatus | None = None,
    q: SearchQuery = None,
    when: Literal["upcoming", "today", "past"] | None = None,
    view: Literal["upcoming", "history"] | None = None,
    newest_first: bool = False,
    db: Session = Depends(get_db),
):
    """
    X-Total-Count: matching rows in the caller's scope. `q`: patient, doctor,
    reason or #ID. `when`: upcoming (today and later) / today / past.
    """
    common = dict(skip=skip, limit=limit, doctor_id=doctor_id, appointment_status=appointment_status,
                  q=clean_q(q), when=when, view=view, newest_first=newest_first)
    if is_patient(current_user):
        # patient_id from the query string is ignored for patients.
        rows, total = get_appointments(db, owner=current_user, **common)
    else:
        rows, total = get_appointments(
            db, patient_id=patient_id,
            # Doctors see only appointments with the doctor record linked to them.
            owner=current_user if is_scoped(current_user) else None,
            **common,
        )
    set_total(response, total)
    return rows


@router.get("/{appointment_id}", response_model=AppointmentResponse)
def retrieve_appointment(
    appointment_id: IdPath,
    current_user: Annotated[UserProfile, Depends(allow_patient_or("appointments:read"))],
    db: Session = Depends(get_db),
):
    appointment = get_appointment(db, appointment_id)
    if appointment is None:
        raise HTTPException(status_code=404, detail="Appointment not found.")
    if not can_access(current_user, appointment):
        raise not_found("Appointment")
    return appointment


@router.post("/{appointment_id}/cancel", response_model=AppointmentResponse)
def cancel_own_appointment(
    appointment_id: IdPath,
    current_user: Annotated[UserProfile, Depends(require_patient())],
    db: Session = Depends(get_db),
):
    appointment = get_appointment(db, appointment_id)
    if not owns_appointment(current_user, appointment):
        raise not_found("Appointment")
    return cancel_by_patient(db, appointment, actor_uid=current_user.firebase_uid)


@router.patch("/{appointment_id}", response_model=AppointmentResponse)
def edit_appointment(
    appointment_id: IdPath,
    data: AppointmentUpdate,
    current_user: Annotated[UserProfile, Depends(require_permission("appointments:write"))],
    db: Session = Depends(get_db),
):
    appointment = get_appointment(db, appointment_id)
    if appointment is None:
        raise HTTPException(status_code=404, detail="Appointment not found.")
    return update_appointment(db, appointment, data, actor_uid=current_user.firebase_uid)


@router.delete("/{appointment_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_appointment(
    appointment_id: IdPath,
    _: Annotated[UserProfile, Depends(require_permission("appointments:delete"))],
    db: Session = Depends(get_db),
):
    appointment = get_appointment(db, appointment_id)
    if appointment is None:
        raise HTTPException(status_code=404, detail="Appointment not found.")
    delete_appointment(db, appointment)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
