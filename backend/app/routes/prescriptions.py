from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.auth.dependencies import allow_patient_or, require_permission
from app.auth.ownership import can_access, is_scoped, not_found
from app.models.medical_record import MedicalRecord
from app.database.dependencies import get_db
from app.models.user_profile import UserProfile
from app.routes.params import IdPath, IdQuery, Limit, SearchQuery, Skip
from app.services.paging import clean_q, set_total
from app.schemas.prescription import (
    PrescriptionCreate,
    PrescriptionResponse,
    PrescriptionUpdate,
)
from app.services.prescription_service import (
    create_prescription,
    delete_prescription,
    get_prescription,
    get_prescriptions,
    update_prescription,
)

router = APIRouter(prefix="/prescriptions", tags=["Prescriptions"])


def _owned(user: UserProfile, prescription) -> bool:
    record = prescription.medical_record
    return record is not None and can_access(user, record.appointment)


@router.post("/", response_model=PrescriptionResponse, status_code=status.HTTP_201_CREATED)
def create_prescription_endpoint(
    data: PrescriptionCreate,
    current_user: Annotated[UserProfile, Depends(require_permission("prescriptions:write"))],
    db: Session = Depends(get_db),
):
    record = db.get(MedicalRecord, data.record_id)
    if record is not None and not can_access(current_user, record.appointment):
        raise not_found("Medical record")
    return create_prescription(db, data, actor_uid=current_user.firebase_uid)


@router.get("/", response_model=list[PrescriptionResponse])
def list_prescriptions(
    response: Response,
    current_user: Annotated[UserProfile, Depends(allow_patient_or("prescriptions:read"))],
    skip: Skip = 0,
    limit: Limit = 20,
    record_id: IdQuery | None = None,
    q: SearchQuery = None,
    newest_first: bool = False,
    db: Session = Depends(get_db),
):
    """X-Total-Count: matching rows in the caller's scope. `q`: patient, instructions or #ID."""
    rows, total = get_prescriptions(
        db, skip=skip, limit=limit,
        record_id=record_id,
        owner=current_user if is_scoped(current_user) else None,
        q=clean_q(q), newest_first=newest_first,
    )
    set_total(response, total)
    return rows


@router.get("/{prescription_id}", response_model=PrescriptionResponse)
def retrieve_prescription(
    prescription_id: IdPath,
    current_user: Annotated[UserProfile, Depends(allow_patient_or("prescriptions:read"))],
    db: Session = Depends(get_db),
):
    prescription = get_prescription(db, prescription_id)
    if prescription is None:
        raise HTTPException(status_code=404, detail="Prescription not found.")
    if not _owned(current_user, prescription):
        raise not_found("Prescription")
    return prescription


@router.patch("/{prescription_id}", response_model=PrescriptionResponse)
def edit_prescription(
    prescription_id: IdPath,
    data: PrescriptionUpdate,
    current_user: Annotated[UserProfile, Depends(require_permission("prescriptions:write"))],
    db: Session = Depends(get_db),
):
    prescription = get_prescription(db, prescription_id)
    if prescription is None or not _owned(current_user, prescription):
        raise HTTPException(status_code=404, detail="Prescription not found.")
    return update_prescription(db, prescription, data)


@router.delete("/{prescription_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_prescription(
    prescription_id: IdPath,
    current_user: Annotated[UserProfile, Depends(require_permission("prescriptions:delete"))],
    db: Session = Depends(get_db),
):
    prescription = get_prescription(db, prescription_id)
    if prescription is None:
        raise HTTPException(status_code=404, detail="Prescription not found.")
    delete_prescription(db, prescription, actor_uid=current_user.firebase_uid)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
