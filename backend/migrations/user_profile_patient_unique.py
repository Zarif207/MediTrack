"""
Safe additive migration — one account per patient file.

Adds UNIQUE (patient_id) to user_profiles as uq_user_profiles_patient_id.
Patients now create their own file (POST /patients/me), which links it to their
account; the constraint stops two accounts sharing one file.

Existing data: no rows are modified. If two or more accounts already point at
the same patient file, the script lists them and stops without changing
anything; an administrator must resolve those links first (for example by
setting the extra account's role back to 'user', which clears its link).

Idempotent — skipped when any UNIQUE constraint on (patient_id) already exists.
Single transaction.

Rollback (manual):
    ALTER TABLE user_profiles DROP CONSTRAINT IF EXISTS uq_user_profiles_patient_id;

Run from backend/ with the virtual environment activated:
    python -m migrations.user_profile_patient_unique
"""
import sys

from sqlalchemy import text

from app.database.connection import engine

NAME = "uq_user_profiles_patient_id"


def main() -> None:
    with engine.begin() as conn:
        print(f"Database: {conn.execute(text('SELECT current_database()')).scalar()}")
        existing = conn.execute(text("""
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
            WHERE c.conrelid = 'user_profiles'::regclass AND c.contype = 'u'
              AND array_length(c.conkey, 1) = 1 AND a.attname = 'patient_id'
        """)).scalars().first()
        if existing:
            print(f"· UNIQUE (patient_id) already exists as {existing}.")
            print("Migration complete.")
            return

        dupes = conn.execute(text("""
            SELECT patient_id, array_agg(firebase_uid ORDER BY firebase_uid)
            FROM user_profiles WHERE patient_id IS NOT NULL
            GROUP BY patient_id HAVING count(*) > 1 ORDER BY patient_id
        """)).all()
        if dupes:
            for patient_id, uids in dupes:
                print(f"✗ patient file {patient_id} is linked to {len(uids)} accounts: {list(uids)}")
            print("Unlink the extra accounts, then run this script again. Nothing was changed.", file=sys.stderr)
            sys.exit(1)

        conn.execute(text(f"ALTER TABLE user_profiles ADD CONSTRAINT {NAME} UNIQUE (patient_id)"))
        print(f"✓ Added {NAME}.")
    print("Migration complete.")


if __name__ == "__main__":
    main()
