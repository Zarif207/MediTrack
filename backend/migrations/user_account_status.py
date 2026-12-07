"""
Safe additive migration — administrators can block and remove accounts.

Adds to user_profiles:
  account_status    VARCHAR(20) NOT NULL DEFAULT 'active'
                    CHECK (account_status IN ('active', 'suspended', 'removed'))
  status_reason     VARCHAR(500) NULL
  status_changed_at TIMESTAMP NULL
  status_changed_by VARCHAR(128) NULL   (an admin's UID; no FK, it is an audit value)
  index ix_user_profiles_account_status (account_status)

The audit table user_account_events is created from the models by
`python -m migrations` (create_all) before this step runs.

Existing data: every existing account becomes 'active' (the column default, and
a backfill of any NULLs). Nothing else is read or modified.

Idempotent — each column is added with ADD COLUMN IF NOT EXISTS; the
constraint and index are created only if missing. Single transaction.

Rollback (manual). Blocked or removed accounts become usable again, so check
first: SELECT firebase_uid, account_status FROM user_profiles WHERE account_status <> 'active';
    DROP INDEX IF EXISTS ix_user_profiles_account_status;
    ALTER TABLE user_profiles DROP CONSTRAINT IF EXISTS ck_user_profiles_account_status;
    ALTER TABLE user_profiles DROP COLUMN IF EXISTS account_status,
        DROP COLUMN IF EXISTS status_reason, DROP COLUMN IF EXISTS status_changed_at,
        DROP COLUMN IF EXISTS status_changed_by;
    -- and, only to remove the audit history as well:
    DROP TABLE IF EXISTS user_account_events;
Also re-enable any accounts disabled in Firebase Authentication by hand.

Run from backend/ with the virtual environment activated:
    python -m migrations.user_account_status
"""
from sqlalchemy import inspect, text

from app.database.connection import engine

COLUMNS = {
    "account_status": "VARCHAR(20) DEFAULT 'active'",
    "status_reason": "VARCHAR(500)",
    "status_changed_at": "TIMESTAMP WITHOUT TIME ZONE",
    "status_changed_by": "VARCHAR(128)",
}
CONSTRAINT = "ck_user_profiles_account_status"
CONSTRAINT_SQL = "CHECK (account_status IN ('active', 'suspended', 'removed'))"
INDEX = "ix_user_profiles_account_status"


def main() -> None:
    with engine.begin() as conn:
        print(f"Database: {conn.execute(text('SELECT current_database()')).scalar()}")
        existing = {c["name"] for c in inspect(conn).get_columns("user_profiles")}
        for name, sql in COLUMNS.items():
            if name in existing:
                print(f"· user_profiles.{name} already exists.")
            else:
                conn.execute(text(f"ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS {name} {sql}"))
                print(f"✓ Added user_profiles.{name}.")

        filled = conn.execute(text(
            "UPDATE user_profiles SET account_status = 'active' WHERE account_status IS NULL")).rowcount
        print(f"{'✓' if filled else '·'} Accounts set to 'active' (were NULL): {filled}")
        conn.execute(text("ALTER TABLE user_profiles ALTER COLUMN account_status SET DEFAULT 'active'"))
        conn.execute(text("ALTER TABLE user_profiles ALTER COLUMN account_status SET NOT NULL"))

        constraints = set(conn.execute(text(
            "SELECT conname FROM pg_constraint WHERE conrelid = 'user_profiles'::regclass")).scalars())
        if CONSTRAINT in constraints:
            print(f"· {CONSTRAINT} already exists.")
        else:
            conn.execute(text(f"ALTER TABLE user_profiles ADD CONSTRAINT {CONSTRAINT} {CONSTRAINT_SQL}"))
            print(f"✓ Added {CONSTRAINT}.")

        if INDEX in {i["name"] for i in inspect(conn).get_indexes("user_profiles")}:
            print(f"· {INDEX} already exists.")
        else:
            conn.execute(text(f"CREATE INDEX {INDEX} ON user_profiles (account_status)"))
            print(f"✓ Created {INDEX}.")
    print("Migration complete.")


if __name__ == "__main__":
    main()
