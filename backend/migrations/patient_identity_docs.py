"""
Safe additive migration — patient identity document numbers.

Adds to patients (both nullable, VARCHAR(17)):
  nid                   National ID: 10, 13 or 17 digits      (ck_patients_nid_format, uq_patients_nid)
  birth_certificate_no  Birth certificate: exactly 17 digits  (ck_patients_birth_cert_format,
                                                               uq_patients_birth_certificate_no)

Rule (enforced by the API on create, and on update whenever date of birth or a
number changes): age 18 or over (Asia/Dhaka date) needs an NID; under 18 needs a
birth certificate number and has no NID.

Existing data: no rows are modified. Existing patients start without numbers and
keep working; the script reports how many are missing the document their age
requires so staff can complete them. If the columns already exist and hold
values that break the format or uniqueness rules, it lists those patient ids
and stops without changing anything.

Idempotent — each column and constraint is added only if missing. Single transaction.

Rollback (manual; drops the numbers and their constraints):
    ALTER TABLE patients DROP COLUMN IF EXISTS nid, DROP COLUMN IF EXISTS birth_certificate_no;

Run from backend/ with the virtual environment activated:
    python -m migrations.patient_identity_docs
"""
import sys

from sqlalchemy import inspect, text

from app.database.connection import engine

COLUMNS = ("nid", "birth_certificate_no")

CONSTRAINTS = {
    "uq_patients_nid": "UNIQUE (nid)",
    "uq_patients_birth_certificate_no": "UNIQUE (birth_certificate_no)",
    "ck_patients_nid_format": "CHECK (nid IS NULL OR nid ~ '^([0-9]{10}|[0-9]{13}|[0-9]{17})$')",
    "ck_patients_birth_cert_format": "CHECK (birth_certificate_no IS NULL OR birth_certificate_no ~ '^[0-9]{17}$')",
}

PATTERNS = {"nid": "^([0-9]{10}|[0-9]{13}|[0-9]{17})$", "birth_certificate_no": "^[0-9]{17}$"}


def _invalid_rows(conn, existing: set[str]) -> list[str]:
    """Problems that would stop the constraints being added (only possible if the columns pre-exist)."""
    problems = []
    for col in COLUMNS:
        if col not in existing:
            continue
        bad = conn.execute(text(
            f"SELECT patient_id FROM patients WHERE {col} IS NOT NULL AND {col} !~ :p ORDER BY patient_id"
        ), {"p": PATTERNS[col]}).scalars().all()
        if bad:
            problems.append(f"✗ patients.{col} has an invalid format: ids {list(bad)}")
        dupes = conn.execute(text(
            f"SELECT array_agg(patient_id ORDER BY patient_id) FROM patients WHERE {col} IS NOT NULL "
            f"GROUP BY {col} HAVING count(*) > 1"
        )).scalars().all()
        for ids in dupes:
            problems.append(f"✗ patients.{col} is shared by ids {list(ids)}")
    return problems


def main() -> None:
    with engine.begin() as conn:
        print(f"Database: {conn.execute(text('SELECT current_database()')).scalar()}")
        existing = {c["name"] for c in inspect(conn).get_columns("patients")}

        problems = _invalid_rows(conn, existing)
        if problems:
            for line in problems:
                print(line)
            print("Correct the rows above, then run this script again. Nothing was changed.", file=sys.stderr)
            sys.exit(1)

        for col in COLUMNS:
            if col in existing:
                print(f"· patients.{col} already exists.")
            else:
                conn.execute(text(f"ALTER TABLE patients ADD COLUMN {col} VARCHAR(17)"))
                print(f"✓ Added patients.{col}.")

        present = set(conn.execute(text(
            "SELECT conname FROM pg_constraint WHERE conrelid = 'patients'::regclass"
        )).scalars())
        for name, definition in CONSTRAINTS.items():
            if name in present:
                print(f"· {name} already exists.")
            else:
                conn.execute(text(f"ALTER TABLE patients ADD CONSTRAINT {name} {definition}"))
                print(f"✓ Added {name}.")

        # Same rule as the API: the 18th birthday (Asia/Dhaka) counts as adult.
        adults, children = conn.execute(text("""
            WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date AS d)
            SELECT
                count(*) FILTER (WHERE age(today.d, date_of_birth) >= interval '18 years' AND nid IS NULL),
                count(*) FILTER (WHERE age(today.d, date_of_birth) <  interval '18 years'
                                   AND (birth_certificate_no IS NULL OR nid IS NOT NULL))
            FROM patients, today
        """)).one()
        print(f"Patients missing their required document: {adults + children} "
              f"({adults} adult(s) without an NID, {children} under-18 without a valid birth certificate entry)")
    print("Migration complete.")


if __name__ == "__main__":
    main()
