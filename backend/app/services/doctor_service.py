from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.department import Department
from app.models.doctor import Doctor
from app.schemas.doctor import DoctorCreate, DoctorUpdate
from app.services.paging import full_name, page_of, search_clause


def create_doctor(db: Session, data: DoctorCreate) -> Doctor:
    department = db.get(Department, data.department_id)

    if department is None:
        raise HTTPException(
            status_code=404,
            detail="Department not found.",
        )

    doctor = Doctor(**data.model_dump())
    db.add(doctor)

    try:
        db.commit()
        db.refresh(doctor)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Doctor email or license number already exists, or a database constraint was violated.",
        ) from exc

    return doctor


def get_doctors(
    db: Session,
    skip: int = 0,
    limit: int = 20,
    q: str | None = None,
    department_id: int | None = None,
    search_email: bool = False,
) -> tuple[list[Doctor], int]:
    """
    `q` matches name, specialization and department name — and email only when
    `search_email` is set (staff), so anonymous visitors cannot probe addresses.
    """
    stmt = select(Doctor)
    if department_id is not None:
        stmt = stmt.where(Doctor.department_id == department_id)
    if q:
        columns = [full_name(Doctor.first_name, Doctor.last_name), Doctor.specialization, Department.department_name]
        if search_email:
            columns.append(Doctor.email)
        stmt = stmt.outerjoin(Department, Doctor.department_id == Department.department_id).where(
            search_clause(q, columns, [Doctor.doctor_id]))
    return page_of(db, stmt, pk=Doctor.doctor_id, order_by=(Doctor.doctor_id,), skip=skip, limit=limit)


def get_doctor(db: Session, doctor_id: int) -> Doctor | None:
    return db.get(Doctor, doctor_id)


def update_doctor(
    db: Session,
    doctor: Doctor,
    data: DoctorUpdate,
) -> Doctor:
    changes = data.changes()

    if "department_id" in changes and changes["department_id"] is not None:
        department = db.get(Department, changes["department_id"])

        if department is None:
            raise HTTPException(
                status_code=404,
                detail="Department not found.",
            )

    for field, value in changes.items():
        setattr(doctor, field, value)

    try:
        db.commit()
        db.refresh(doctor)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Doctor update conflicts with an existing record or database constraint.",
        ) from exc

    return doctor


def delete_doctor(db: Session, doctor: Doctor) -> None:
    db.delete(doctor)

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Cannot delete a doctor who has existing appointments.",
        ) from exc