"""
Remove leftover test medicines (name starts with "PYTEST_") from a LOCAL
development database.

They were written by an old test module (tests/test_patient_ownership.py,
removed long ago) that used the configured database directly. Today's tests
only ever use the *_test database (tests/conftest.py refuses anything else).

Safety:
  - runs only when APP_ENV is "development" AND the database host is
    localhost / 127.0.0.1 / ::1, or the URL contains the "local-dev" Neon branch;
  - deletes only PYTEST_ medicines that no prescription item references
    (their stock history goes with them via ON DELETE CASCADE);
  - without --yes it only prints what it would delete.

From backend/ with the virtual environment activated:
    python -m scripts.cleanup_local_test_data          # dry run
    python -m scripts.cleanup_local_test_data --yes    # delete
"""
import sys

from sqlalchemy import exists, select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.core.config import settings
from app.database.connection import engine
from app.models import Medicine, PrescriptionItem

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
PREFIX = "PYTEST_"


def refuse(reason: str) -> None:
    sys.exit(f"Refusing to run: {reason}")


def main(argv: list[str]) -> None:
    url = make_url(settings.database_url)
    if settings.app_env != "development":
        refuse(f"APP_ENV is {settings.app_env!r}, not 'development'.")
    if (url.host or "") not in LOCAL_HOSTS and "local-dev" not in settings.database_url:
        refuse(f"database host {url.host!r} is not local and the URL is not the 'local-dev' Neon branch.")
    # Host and database name only: the URL holds a password.
    print(f"Database: {url.database!r} on {url.host!r}")

    pattern = PREFIX.replace("_", r"\_") + "%"
    referenced = exists().where(PrescriptionItem.medicine_id == Medicine.medicine_id)
    with Session(engine) as db:
        candidates = db.scalars(
            select(Medicine).where(Medicine.medicine_name.like(pattern, escape="\\")).order_by(Medicine.medicine_id)
        ).all()
        used = set(db.scalars(
            select(Medicine.medicine_id).where(Medicine.medicine_id.in_([m.medicine_id for m in candidates]), referenced)
        ))
        deletable = [m for m in candidates if m.medicine_id not in used]
        kept = [m for m in candidates if m.medicine_id in used]

        for m in kept:
            print(f"  keep   #{m.medicine_id} {m.medicine_name} (used by a prescription item)")
        for m in deletable:
            print(f"  delete #{m.medicine_id} {m.medicine_name} / {m.generic_name} / {m.manufacturer}")
        if not deletable:
            print("Nothing to delete.")
            return
        if "--yes" not in argv:
            print(f"Dry run: {len(deletable)} medicine(s) would be deleted. Re-run with --yes to delete them.")
            return
        for m in deletable:
            db.delete(m)
        db.commit()
        print(f"Deleted {len(deletable)} medicine(s).")


if __name__ == "__main__":
    main(sys.argv[1:])
