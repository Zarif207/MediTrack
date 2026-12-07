"""
Medicines and their stock.

  GET    /medicines/                 medicines:read   ?q= (name, generic, manufacturer), ?low_stock=true
  POST   /medicines/                 medicines:write  stock_quantity is the opening stock
  PATCH  /medicines/{id}             medicines:write  details only; stock cannot be set here
  POST   /medicines/{id}/stock       medicines:write  restock or adjustment
  GET    /medicines/{id}/movements   medicines:read   stock history, newest first
  DELETE /medicines/{id}             medicines:delete refused while a prescription uses it

Prescriptions take and return stock automatically (app.services.stock_service).
"""
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.auth.dependencies import require_permission
from app.database.dependencies import get_db
from app.models.user_profile import UserProfile
from app.routes.params import IdPath, Limit, SearchQuery, Skip
from app.services.paging import clean_q, set_total
from app.schemas.medicine import (
    MedicineCreate,
    MedicineResponse,
    MedicineUpdate,
    StockChangeRequest,
    StockMovementResponse,
)
from app.services.medicine_service import (
    change_stock,
    create_medicine,
    delete_medicine,
    get_medicine,
    get_medicines,
    get_movements,
    update_medicine,
)

router = APIRouter(prefix="/medicines", tags=["Medicines"])


@router.post("/", response_model=MedicineResponse, status_code=status.HTTP_201_CREATED)
def create_medicine_endpoint(
    data: MedicineCreate,
    current_user: Annotated[UserProfile, Depends(require_permission("medicines:write"))],
    db: Session = Depends(get_db),
):
    return create_medicine(db, data, actor_uid=current_user.firebase_uid)


@router.get("/", response_model=list[MedicineResponse])
def list_medicines(
    response: Response,
    _: Annotated[UserProfile, Depends(require_permission("medicines:read"))],
    skip: Skip = 0,
    limit: Limit = 20,
    q: SearchQuery = None,
    low_stock: bool = False,
    out_of_stock: bool = False,
    db: Session = Depends(get_db),
):
    """X-Total-Count: matching rows. `q`: name, generic name or manufacturer."""
    rows, total = get_medicines(db, skip, limit, q=clean_q(q), low_stock=low_stock, out_of_stock=out_of_stock)
    set_total(response, total)
    return rows


@router.get("/{medicine_id}", response_model=MedicineResponse)
def retrieve_medicine(
    medicine_id: IdPath,
    _: Annotated[UserProfile, Depends(require_permission("medicines:read"))],
    db: Session = Depends(get_db),
):
    medicine = get_medicine(db, medicine_id)
    if medicine is None:
        raise HTTPException(status_code=404, detail="Medicine not found.")
    return medicine


@router.patch("/{medicine_id}", response_model=MedicineResponse)
def edit_medicine(
    medicine_id: IdPath,
    data: MedicineUpdate,
    current_user: Annotated[UserProfile, Depends(require_permission("medicines:write"))],
    db: Session = Depends(get_db),
):
    medicine = get_medicine(db, medicine_id)
    if medicine is None:
        raise HTTPException(status_code=404, detail="Medicine not found.")
    return update_medicine(db, medicine, data, actor_uid=current_user.firebase_uid)


@router.post("/{medicine_id}/stock", response_model=MedicineResponse)
def change_medicine_stock(
    medicine_id: IdPath,
    data: StockChangeRequest,
    current_user: Annotated[UserProfile, Depends(require_permission("medicines:write"))],
    db: Session = Depends(get_db),
):
    return change_stock(db, medicine_id, data, actor_uid=current_user.firebase_uid)


@router.get("/{medicine_id}/movements", response_model=list[StockMovementResponse])
def list_stock_movements(
    medicine_id: IdPath,
    _: Annotated[UserProfile, Depends(require_permission("medicines:read"))],
    skip: Skip = 0,
    limit: Limit = 50,
    db: Session = Depends(get_db),
):
    if get_medicine(db, medicine_id) is None:
        raise HTTPException(status_code=404, detail="Medicine not found.")
    return get_movements(db, medicine_id, skip, limit)


@router.delete("/{medicine_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_medicine(
    medicine_id: IdPath,
    _: Annotated[UserProfile, Depends(require_permission("medicines:delete"))],
    db: Session = Depends(get_db),
):
    medicine = get_medicine(db, medicine_id)
    if medicine is None:
        raise HTTPException(status_code=404, detail="Medicine not found.")
    delete_medicine(db, medicine)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
