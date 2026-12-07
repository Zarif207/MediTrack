from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.auth.dependencies import allow_patient_or, require_patient, require_permission
from app.auth.ownership import is_patient, not_found
from app.auth.permissions import has_permission
from app.database.dependencies import get_db
from app.models.patient import Patient
from app.models.user_profile import UserProfile
from app.routes.params import IdPath, Limit, SearchQuery, Skip
from app.services.paging import clean_q, set_total
from app.schemas.patient import (
    PatientCreate,
    PatientResponse,
    PatientSelfCreate,
    PatientSelfUpdate,
    PatientUpdate,
)
from app.services.patient_service import (
    create_own_patient,
    create_patient,
    delete_patient,
    get_patient,
    get_patients,
    update_own_patient,
    update_patient,
)

router = APIRouter(prefix="/patients", tags=["Patients"])


def _visible(user: UserProfile, patient: Patient) -> PatientResponse:
    """NID and birth certificate numbers only for roles that need them, and the patient."""
    response = PatientResponse.model_validate(patient)
    if is_patient(user) or has_permission(user.role, "patients:identity"):
        return response
    return response.model_copy(update={"nid": None, "birth_certificate_no": None})


# ── The caller's own file (declared before /{patient_id}) ─────────────────────

PatientUser = Annotated[UserProfile, Depends(require_patient())]
_NO_FILE = "Complete your patient profile."


def _own_file(db: Session, user: UserProfile) -> Patient:
    patient = get_patient(db, user.patient_id) if user.patient_id is not None else None
    if patient is None:
        raise HTTPException(status_code=404, detail=_NO_FILE)
    return patient


@router.get("/me", response_model=PatientResponse)
def get_my_patient_file(current_user: PatientUser, db: Session = Depends(get_db)):
    return PatientResponse.model_validate(_own_file(db, current_user))


@router.post("/me", response_model=PatientResponse, status_code=status.HTTP_201_CREATED)
def create_my_patient_file(data: PatientSelfCreate, current_user: PatientUser, db: Session = Depends(get_db)):
    return PatientResponse.model_validate(create_own_patient(db, current_user, data))


@router.patch("/me", response_model=PatientResponse)
def update_my_patient_file(data: PatientSelfUpdate, current_user: PatientUser, db: Session = Depends(get_db)):
    return PatientResponse.model_validate(update_own_patient(db, _own_file(db, current_user), data))


# ── Staff ─────────────────────────────────────────────────────────────────────

@router.post("/", response_model=PatientResponse, status_code=status.HTTP_201_CREATED)
def create_patient_endpoint(
    data: PatientCreate,
    current_user: Annotated[UserProfile, Depends(require_permission("patients:write"))],
    db: Session = Depends(get_db),
):
    return _visible(current_user, create_patient(db, data))


@router.get("/", response_model=list[PatientResponse])
def list_patients(
    response: Response,
    current_user: Annotated[UserProfile, Depends(allow_patient_or("patients:read"))],
    skip: Skip = 0,
    limit: Limit = 20,
    q: SearchQuery = None,
    db: Session = Depends(get_db),
):
    """X-Total-Count: matching rows. `q`: name, phone, email or #ID."""
    # Patients only ever see the clinical record linked to their own account.
    if is_patient(current_user):
        if current_user.patient_id is None:
            set_total(response, 0)
            return []
        rows, total = get_patients(db, skip=skip, limit=limit, q=clean_q(q), only_id=current_user.patient_id)
    else:
        rows, total = get_patients(db, skip=skip, limit=limit, q=clean_q(q))
    set_total(response, total)
    return [_visible(current_user, p) for p in rows]


@router.get("/{patient_id}", response_model=PatientResponse)
def retrieve_patient(
    patient_id: IdPath,
    current_user: Annotated[UserProfile, Depends(allow_patient_or("patients:read"))],
    db: Session = Depends(get_db),
):
    if is_patient(current_user) and patient_id != current_user.patient_id:
        raise not_found("Patient")

    patient = get_patient(db, patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail="Patient not found.")
    return _visible(current_user, patient)


@router.patch("/{patient_id}", response_model=PatientResponse)
def edit_patient(
    patient_id: IdPath,
    data: PatientUpdate,
    current_user: Annotated[UserProfile, Depends(require_permission("patients:write"))],
    db: Session = Depends(get_db),
):
    patient = get_patient(db, patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail="Patient not found.")
    return _visible(current_user, update_patient(db, patient, data))


@router.delete("/{patient_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_patient(
    patient_id: IdPath,
    _: Annotated[UserProfile, Depends(require_permission("patients:delete"))],
    db: Session = Depends(get_db),
):
    patient = get_patient(db, patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail="Patient not found.")
    delete_patient(db, patient)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
