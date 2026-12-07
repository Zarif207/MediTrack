from datetime import datetime
from decimal import Decimal

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.auth.ownership import owned_appointment_clause
from app.models.appointment import Appointment
from app.models.bill import Bill
from app.models.patient import Patient
from app.models.user_profile import UserProfile
from app.schemas.bill import BillCreate, BillUpdate
from app.services.notification_service import bill_event
from app.services.paging import full_name, page_of, search_clause


def create_bill(db: Session, data: BillCreate, actor_uid: str | None = None) -> Bill:
    patient = db.get(Patient, data.patient_id)
    if patient is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Patient not found",
        )

    appointment = db.get(Appointment, data.appointment_id)
    if appointment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Appointment not found",
        )

    if appointment.patient_id is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Associate this appointment with a patient record before "
                "issuing a bill."
            ),
        )

    if appointment.status in ("cancelled", "no_show"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Bills cannot be issued for cancelled or no-show appointments.",
        )

    if appointment.patient_id != data.patient_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The appointment does not belong to this patient",
        )

    existing_bill = db.scalar(
        select(Bill).where(Bill.appointment_id == data.appointment_id)
    )
    if existing_bill is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A bill already exists for this appointment",
        )

    bill = Bill(
        patient_id=data.patient_id,
        appointment_id=data.appointment_id,
        amount=data.amount,
        payment_status=data.payment_status,
        payment_method=data.payment_method,
        issued_at=datetime.now(),
        paid_at=(
            datetime.now()
            if data.payment_status == "paid"
            else None
        ),
    )

    try:
        db.add(bill)
        bill_event(db, bill, appointment, created=True, actor_uid=actor_uid)
        db.commit()
        db.refresh(bill)
        return bill
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Could not create bill because of a database constraint",
        ) from exc


def _bills_query(
    patient_id: int | None = None,
    appointment_id: int | None = None,
    payment_status: str | None = None,
    owner: UserProfile | None = None,
    q: str | None = None,
):
    """
    Bills matching the filters. When `owner` is given, only that patient's.
    `q` matches the patient's name, the payment method, or a bill or appointment number.
    """
    query = select(Bill)
    if owner is not None:
        query = query.join(
            Appointment, Bill.appointment_id == Appointment.appointment_id
        ).where(owned_appointment_clause(owner))
    if patient_id is not None:
        query = query.where(Bill.patient_id == patient_id)
    if appointment_id is not None:
        query = query.where(Bill.appointment_id == appointment_id)
    if payment_status is not None:
        query = query.where(Bill.payment_status == payment_status)
    if q:
        query = query.join(Patient, Bill.patient_id == Patient.patient_id).where(search_clause(
            q, [full_name(Patient.first_name, Patient.last_name), Bill.payment_method],
            [Bill.bill_id, Bill.appointment_id]))
    return query


def get_bills(
    db: Session,
    skip: int = 0,
    limit: int = 100,
    newest_first: bool = False,
    **filters,
) -> tuple[list[Bill], int]:
    """One page of bills (see _bills_query for the filters) and the total."""
    order = (Bill.issued_at.desc(), Bill.bill_id.desc()) if newest_first else (Bill.bill_id,)
    return page_of(db, _bills_query(**filters), pk=Bill.bill_id, order_by=order, skip=skip, limit=limit,
                   options=(selectinload(Bill.patient),))


def bill_totals(db: Session, **filters) -> dict:
    """Sum of amounts per payment status over the same bills the list would show."""
    stmt = _bills_query(**filters).with_only_columns(
        Bill.payment_status, func.coalesce(func.sum(Bill.amount), 0), func.count(Bill.bill_id),
        maintain_column_froms=True,
    ).group_by(Bill.payment_status)
    totals = {"pending": Decimal("0"), "paid": Decimal("0"), "cancelled": Decimal("0"), "count": 0}
    for status_, amount, count in db.execute(stmt).all():
        totals[status_] = Decimal(amount)
        totals["count"] += count
    return totals


def get_bill(db: Session, bill_id: int) -> Bill:
    bill = db.get(Bill, bill_id)

    if bill is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Bill not found",
        )

    return bill


def update_bill(db: Session, bill_id: int, data: BillUpdate, actor_uid: str | None = None) -> Bill:
    bill = get_bill(db, bill_id)
    updates = data.changes()

    if updates.get("payment_status") == "paid":
        if bill.payment_status != "paid":
            bill.paid_at = datetime.now()

    elif updates.get("payment_status") in {"pending", "cancelled"}:
        bill.paid_at = None

    changed = any(getattr(bill, field) != value for field, value in updates.items())
    for field, value in updates.items():
        setattr(bill, field, value)
    if changed:
        bill_event(db, bill, bill.appointment, created=False, actor_uid=actor_uid)

    try:
        db.commit()
        db.refresh(bill)
        return bill
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Could not update bill because of a database constraint",
        ) from exc


def delete_bill(db: Session, bill_id: int) -> None:
    bill = get_bill(db, bill_id)
    db.delete(bill)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot delete this bill because related records exist.",
        ) from exc
