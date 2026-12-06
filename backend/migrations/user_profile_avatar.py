"""
Safe additive migration — profile pictures.

Adds to user_profiles (both nullable):
  avatar_path        VARCHAR(255)  server-generated storage path ("avatars/<uuid4>.<ext>")
  avatar_updated_at  TIMESTAMP     when the picture last changed (lets the app refresh its cached copy)

Existing data: no rows are modified; every account starts without a picture.

Idempotent — each column is added only if missing. Single transaction.

Rollback (manual; stored image files are not removed by this):
    ALTER TABLE user_profiles DROP COLUMN IF EXISTS avatar_path, DROP COLUMN IF EXISTS avatar_updated_at;

Run from backend/ with the virtual environment activated:
    python -m migrations.user_profile_avatar
"""
from sqlalchemy import inspect, text

from app.database.connection import engine

COLUMNS = {
    "avatar_path": "VARCHAR(255)",
    "avatar_updated_at": "TIMESTAMP WITHOUT TIME ZONE",
}


def main() -> None:
    with engine.begin() as conn:
        print(f"Database: {conn.execute(text('SELECT current_database()')).scalar()}")
        existing = {c["name"] for c in inspect(conn).get_columns("user_profiles")}
        for name, sql_type in COLUMNS.items():
            if name in existing:
                print(f"· user_profiles.{name} already exists.")
            else:
                conn.execute(text(f"ALTER TABLE user_profiles ADD COLUMN {name} {sql_type}"))
                print(f"✓ Added user_profiles.{name}.")
    print("Migration complete.")


if __name__ == "__main__":
    main()
