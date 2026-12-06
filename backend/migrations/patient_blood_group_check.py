"""
Safe additive migration — restricts patients.blood_group to the eight ABO/Rh groups.

Adds CHECK ck_patients_blood_group:
    blood_group IS NULL OR blood_group IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')

NULL stays allowed: patients registered before blood group became required keep
working. The API requires a blood group for new patients and refuses to clear it.

Existing data: no rows are modified. The script first counts rows whose
blood_group is set but is not one of the eight values; if there are any, it
prints their patient ids and stops without changing anything, so they can be
corrected by hand first.

Idempotent — running it again is a no-op. Single transaction.

Rollback (manual):
    ALTER TABLE patients DROP CONSTRAINT IF EXISTS ck_patients_blood_group;

Run from backend/ with the virtual environment activated:
    python -m migrations.patient_blood_group_check
"""
import sys

from sqlalchemy import text

from app.database.connection import engine

BLOOD_GROUPS = ("A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-")


def main() -> None:
    with engine.begin() as conn:
        print(f"Database: {conn.execute(text('SELECT current_database()')).scalar()}")

        invalid = conn.execute(
            text("""
                SELECT patient_id FROM patients
                WHERE blood_group IS NOT NULL AND blood_group <> ALL(:groups)
                ORDER BY patient_id
            """),
            {"groups": list(BLOOD_GROUPS)},
        ).scalars().all()
        if invalid:
            print(f"✗ {len(invalid)} patient(s) have an unrecognised blood group: ids {list(invalid)}")
            print("Correct or clear those values, then run this script again. Nothing was changed.",
                  file=sys.stderr)
            sys.exit(1)

        exists = conn.execute(
            text("SELECT 1 FROM pg_constraint WHERE conname = 'ck_patients_blood_group'")
        ).scalar()
        if exists:
            print("· ck_patients_blood_group already exists.")
        else:
            conn.execute(text("""
                ALTER TABLE patients
                ADD CONSTRAINT ck_patients_blood_group
                CHECK (blood_group IS NULL OR blood_group IN
                       ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'))
            """))
            print("✓ Added ck_patients_blood_group.")

        missing = conn.execute(text("SELECT count(*) FROM patients WHERE blood_group IS NULL")).scalar()
        print(f"Patients without a blood group (allowed for existing rows): {missing}")
    print("Migration complete.")


if __name__ == "__main__":
    main()
