"""
Data migration — accounts no longer wait for approval.

New accounts are created with role 'patient'. This step moves existing accounts
still on the old default role 'user' to 'patient' as well, so they can complete
their patient profile and book. Staff roles are not touched. 'user' stays valid
in ck_user_profiles_role for safety; nothing assigns it any more.

Prints how many accounts it changed. Idempotent: a second run changes 0 rows.
Single transaction.

Rollback (manual). The step does not record which accounts it changed, so save
the list first if you may need to undo it:
    SELECT firebase_uid FROM user_profiles WHERE role = 'user';
and to undo, with that list:
    UPDATE user_profiles SET role = 'user' WHERE role = 'patient' AND patient_id IS NULL
      AND firebase_uid IN ('<uid>', ...);

Run from backend/ with the virtual environment activated:
    python -m migrations.user_role_to_patient
"""
from sqlalchemy import text

from app.database.connection import engine


def main() -> None:
    with engine.begin() as conn:
        print(f"Database: {conn.execute(text('SELECT current_database()')).scalar()}")
        changed = conn.execute(text("UPDATE user_profiles SET role = 'patient' WHERE role = 'user'")).rowcount
        print(f"{'✓' if changed else '·'} Accounts moved from 'user' to 'patient': {changed}")
    print("Migration complete.")


if __name__ == "__main__":
    main()
