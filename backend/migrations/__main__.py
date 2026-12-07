"""
Bring the database schema up to date. Run from backend/:

    python -m migrations

1. Creates every missing table from the SQLAlchemy models. Existing tables and
   rows are never altered, dropped or truncated.
2. Applies the column and constraint migrations below, in order, for databases
   created before those columns existed. On a current database each is a no-op.

Every schema step only adds, so this is safe on a new database, an old one, or one
that is already up to date. appointment_ownership, patient_blood_group_check,
patient_identity_docs and user_profile_patient_unique check existing data
first and stop without changing anything if they find rows they cannot migrate.
user_role_to_patient is the one data step: it moves accounts on the retired
'user' role to 'patient' (a no-op once none are left).
"""
from sqlalchemy import inspect

import app.models  # noqa: F401  (registers every table)
from app.database.base import Base
from app.database.connection import engine
from migrations import (
    add_doctor_link,
    add_patient_link,
    appointment_ownership,
    appointments_firebase_uid,
    patient_blood_group_check,
    patient_identity_docs,
    stock_movements,
    user_account_status,
    user_profile_avatar,
    user_profile_patient_unique,
    user_role_to_patient,
)

STEPS = (
    add_patient_link,
    appointments_firebase_uid,
    appointment_ownership,
    add_doctor_link,
    patient_blood_group_check,
    patient_identity_docs,
    user_profile_patient_unique,
    user_profile_avatar,
    user_role_to_patient,
    stock_movements,
    user_account_status,
)


def main() -> None:
    print(f"Target: database {engine.url.database!r} on host {engine.url.host!r}")
    existing = set(inspect(engine).get_table_names())
    missing = sorted(t for t in Base.metadata.tables if t not in existing)
    print(f"Existing tables: {len(existing)}; tables to create: {missing or 'none'}")
    Base.metadata.create_all(bind=engine)
    print("✓ Missing tables created; existing tables untouched.")
    for step in STEPS:
        print(f"→ {step.__name__.rsplit('.', 1)[-1]}")
        step.main()
    print("Schema is up to date.")


if __name__ == "__main__":
    main()
