"""
`python -m migrations` against the isolated test database: it upgrades an
older schema without touching rows, and is a no-op on a current one.
"""
from datetime import datetime

from sqlalchemy import inspect, text

from app.database.connection import engine
from migrations.__main__ import main as migrate


def _schema():
    insp = inspect(engine)
    indexes = {i["name"] for t in insp.get_table_names() for i in insp.get_indexes(t)}
    with engine.connect() as conn:
        constraints = set(conn.execute(text("SELECT conname FROM pg_constraint")).scalars())
    return set(insp.get_table_names()), {c["name"] for c in insp.get_columns("user_profiles")}, indexes, constraints


IDENTITY_CONSTRAINTS = {"uq_patients_nid", "uq_patients_birth_certificate_no",
                        "ck_patients_nid_format", "ck_patients_birth_cert_format"}


def _patient_columns():
    return {c["name"] for c in inspect(engine).get_columns("patients")}


def test_current_schema_is_a_no_op_and_repeatable(capsys):
    before = _schema()
    migrate()
    migrate()
    assert _schema() == before
    assert "Schema is up to date." in capsys.readouterr().out


def test_upgrades_an_older_schema_and_keeps_rows():
    current = _schema()
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO user_profiles (firebase_uid, role, created_at) VALUES ('MIGRATE_KEEP', 'admin', :t),"
            " ('MIGRATE_OLD_USER', 'user', :t)"),
            {"t": datetime.now()})
        # Roll the schema back to before doctor links, ownership guards and Stripe.
        conn.execute(text("DROP TABLE stripe_events, bill_payments, appointment_attachments, notifications, "
                          "stock_movements, user_account_events"))
        conn.execute(text("ALTER TABLE user_profiles DROP COLUMN account_status, DROP COLUMN status_reason, "
                          "DROP COLUMN status_changed_at, DROP COLUMN status_changed_by"))
        conn.execute(text("ALTER TABLE user_profiles DROP COLUMN doctor_id"))
        conn.execute(text("DROP INDEX uq_appointments_doctor_active_slot"))
        conn.execute(text("ALTER TABLE user_profiles DROP CONSTRAINT ck_user_profiles_role"))
        conn.execute(text("ALTER TABLE patients DROP CONSTRAINT ck_patients_blood_group"))
        conn.execute(text("ALTER TABLE patients DROP COLUMN nid, DROP COLUMN birth_certificate_no"))
        conn.execute(text("ALTER TABLE user_profiles DROP CONSTRAINT uq_user_profiles_patient_id"))
        conn.execute(text("ALTER TABLE user_profiles DROP COLUMN avatar_path, DROP COLUMN avatar_updated_at"))

    migrate()

    assert _schema() == current
    assert "ck_patients_blood_group" in _schema()[3]
    assert {"nid", "birth_certificate_no"} <= _patient_columns()
    assert IDENTITY_CONSTRAINTS <= _schema()[3]
    assert "uq_user_profiles_patient_id" in _schema()[3]
    assert {"appointment_attachments", "notifications", "stock_movements", "user_account_events"} <= _schema()[0]
    assert {"account_status", "status_reason", "status_changed_at", "status_changed_by"} <= _schema()[1]
    assert {"avatar_path", "avatar_updated_at"} <= _schema()[1]
    with engine.connect() as conn:
        assert conn.execute(text(
            "SELECT role FROM user_profiles WHERE firebase_uid = 'MIGRATE_KEEP'")).scalar() == "admin"
        assert conn.execute(text(
            "SELECT role FROM user_profiles WHERE firebase_uid = 'MIGRATE_OLD_USER'")).scalar() == "patient"
        # Existing accounts come back active.
        assert set(conn.execute(text("SELECT account_status FROM user_profiles")).scalars()) == {"active"}


def test_blood_group_check_stops_on_invalid_rows_without_changes(capsys):
    import pytest

    from migrations import patient_blood_group_check

    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE patients DROP CONSTRAINT ck_patients_blood_group"))
        pid = conn.execute(text("""
            INSERT INTO patients (first_name, last_name, date_of_birth, gender, phone, blood_group, registered_at)
            VALUES ('Legacy', 'Row', '1980-01-01', 'Male', '+10000000099', 'A', :t) RETURNING patient_id
        """), {"t": datetime.now()}).scalar()
    try:
        with pytest.raises(SystemExit):
            patient_blood_group_check.main()
        assert f"ids [{pid}]" in capsys.readouterr().out
        assert "ck_patients_blood_group" not in _schema()[3]
        with engine.connect() as conn:
            assert conn.execute(text("SELECT blood_group FROM patients WHERE patient_id = :id"),
                                {"id": pid}).scalar() == "A"
    finally:
        with engine.begin() as conn:
            conn.execute(text("UPDATE patients SET blood_group = 'A+' WHERE patient_id = :id"), {"id": pid})
        patient_blood_group_check.main()
    assert "ck_patients_blood_group" in _schema()[3]


def test_identity_docs_reports_missing_documents_and_stops_on_bad_rows(capsys):
    import pytest

    from migrations import patient_identity_docs

    with engine.begin() as conn:
        conn.execute(text("""
            INSERT INTO patients (first_name, last_name, date_of_birth, gender, phone, registered_at) VALUES
            ('Old', 'Adult', '1980-01-01', 'Male', '+10000000097', :t),
            ('Old', 'Child', '2020-01-01', 'Female', '+10000000098', :t)
        """), {"t": datetime.now()})
    patient_identity_docs.main()
    assert "missing their required document: 2 (1 adult(s)" in capsys.readouterr().out

    # Columns that already hold invalid values: report the ids and change nothing.
    with engine.begin() as conn:
        for name in IDENTITY_CONSTRAINTS:
            conn.execute(text(f"ALTER TABLE patients DROP CONSTRAINT {name}"))
        ids = conn.execute(text("SELECT patient_id FROM patients ORDER BY patient_id")).scalars().all()
        conn.execute(text("UPDATE patients SET nid = '12AB' WHERE patient_id = :id"), {"id": ids[0]})
    try:
        with pytest.raises(SystemExit):
            patient_identity_docs.main()
        assert f"invalid format: ids [{ids[0]}]" in capsys.readouterr().out
        assert not IDENTITY_CONSTRAINTS & _schema()[3]
    finally:
        with engine.begin() as conn:
            conn.execute(text("UPDATE patients SET nid = NULL WHERE patient_id = :id"), {"id": ids[0]})
        patient_identity_docs.main()
    assert IDENTITY_CONSTRAINTS <= _schema()[3]


def test_patient_link_uniqueness_stops_on_shared_files_without_changes(capsys):
    import pytest

    from migrations import user_profile_patient_unique

    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE user_profiles DROP CONSTRAINT uq_user_profiles_patient_id"))
        pid = conn.execute(text("""
            INSERT INTO patients (first_name, last_name, date_of_birth, gender, phone, registered_at)
            VALUES ('Shared', 'File', '1980-01-01', 'Male', '+10000000096', :t) RETURNING patient_id
        """), {"t": datetime.now()}).scalar()
        conn.execute(text("""
            INSERT INTO user_profiles (firebase_uid, role, patient_id, created_at) VALUES
            ('MIG_A', 'patient', :p, :t), ('MIG_B', 'patient', :p, :t)
        """), {"p": pid, "t": datetime.now()})
    try:
        with pytest.raises(SystemExit):
            user_profile_patient_unique.main()
        assert f"patient file {pid} is linked to 2 accounts: ['MIG_A', 'MIG_B']" in capsys.readouterr().out
        assert "uq_user_profiles_patient_id" not in _schema()[3]
        with engine.connect() as conn:
            assert conn.execute(text("SELECT count(*) FROM user_profiles WHERE patient_id = :p"),
                                {"p": pid}).scalar() == 2
    finally:
        with engine.begin() as conn:
            conn.execute(text("UPDATE user_profiles SET patient_id = NULL WHERE firebase_uid = 'MIG_B'"))
        user_profile_patient_unique.main()
    assert "uq_user_profiles_patient_id" in _schema()[3]
    user_profile_patient_unique.main()  # idempotent
    assert "already exists" in capsys.readouterr().out


def test_user_role_to_patient_moves_only_user_accounts_and_is_idempotent(capsys):
    from migrations import user_role_to_patient

    with engine.begin() as conn:
        conn.execute(text("""
            INSERT INTO user_profiles (firebase_uid, role, created_at) VALUES
            ('MIG_U1', 'user', :t), ('MIG_U2', 'user', :t), ('MIG_DOC', 'doctor', :t), ('MIG_ADM', 'admin', :t)
        """), {"t": datetime.now()})
    user_role_to_patient.main()
    assert "moved from 'user' to 'patient': 2" in capsys.readouterr().out
    with engine.connect() as conn:
        roles = dict(conn.execute(text(
            "SELECT firebase_uid, role FROM user_profiles WHERE firebase_uid LIKE 'MIG_%'")).all())
    assert roles == {"MIG_U1": "patient", "MIG_U2": "patient", "MIG_DOC": "doctor", "MIG_ADM": "admin"}
    user_role_to_patient.main()
    assert "moved from 'user' to 'patient': 0" in capsys.readouterr().out
    # 'user' stays a valid role in the check constraint for old rows.
    assert "ck_user_profiles_role" in _schema()[3]
    with engine.begin() as conn:
        conn.execute(text("UPDATE user_profiles SET role = 'user' WHERE firebase_uid = 'MIG_U1'"))


STOCK_CONSTRAINTS = {"ck_stock_movements_delta_nonzero", "ck_stock_movements_balance_nonnegative",
                     "ck_stock_movements_reason", "fk_stock_movements_medicine_id",
                     "fk_stock_movements_prescription_item_id", "stock_movements_pkey"}


def test_stock_movements_rollback_rerun_and_idempotent(capsys):
    from migrations import stock_movements

    before = _schema()
    assert STOCK_CONSTRAINTS <= before[3] and "ix_stock_movements_medicine_created" in before[2]
    # Keep a stock level to prove the step never touches existing medicine rows.
    with engine.begin() as conn:
        conn.execute(text("""INSERT INTO medicines (medicine_name, generic_name, dosage_form, strength, manufacturer,
                             unit_price, stock_quantity) VALUES ('Mig', 'Mig', 'Tablet', '1mg', 'Co', 1, 42)"""))
        # Documented rollback.
        conn.execute(text("DROP TABLE IF EXISTS stock_movements"))
    assert "stock_movements" not in _schema()[0]

    stock_movements.main()  # re-run after rollback
    out = capsys.readouterr().out
    assert "✓ Created stock_movements." in out and "✓ Created ix_stock_movements_medicine_created." in out
    assert _schema() == before
    with engine.connect() as conn:
        assert conn.execute(text("SELECT stock_quantity FROM medicines WHERE medicine_name = 'Mig'")).scalar() == 42
        # The recreated checks are enforced.
        import pytest
        from sqlalchemy.exc import IntegrityError
        mid = conn.execute(text("SELECT medicine_id FROM medicines WHERE medicine_name = 'Mig'")).scalar()
        with pytest.raises(IntegrityError):
            conn.execute(text("INSERT INTO stock_movements (medicine_id, delta, balance_after, reason) "
                              "VALUES (:m, 1, 1, 'gift')"), {"m": mid})
        conn.rollback()

    stock_movements.main()  # second run: nothing to do
    out = capsys.readouterr().out
    assert "✓" not in out and "· stock_movements already exists." in out
    assert _schema() == before


def test_vercel_build_skips_migrations_unless_requested(monkeypatch, capsys):
    import migrations.__main__ as runner
    from migrations import vercel_build

    calls = []
    monkeypatch.setattr(runner, "main", lambda: calls.append("migrated"))
    monkeypatch.delenv("MIGRATE", raising=False)
    monkeypatch.setenv("VERCEL_ENV", "production")
    vercel_build.main()
    assert calls == [] and "skipped" in capsys.readouterr().out


def test_vercel_build_refuses_a_mismatched_environment(monkeypatch):
    import pytest

    import migrations.__main__ as runner
    from migrations import vercel_build

    monkeypatch.setattr(runner, "main", lambda: pytest.fail("must not migrate"))
    monkeypatch.setenv("MIGRATE", "production")
    monkeypatch.setenv("VERCEL_TARGET_ENV", "preview")
    with pytest.raises(SystemExit, match="Refusing"):
        vercel_build.main()


def test_vercel_build_migrates_the_named_environment(monkeypatch):
    import migrations.__main__ as runner
    from migrations import vercel_build

    calls = []
    monkeypatch.setattr(runner, "main", lambda: calls.append("migrated"))
    monkeypatch.setenv("MIGRATE", "production")
    monkeypatch.setenv("VERCEL_TARGET_ENV", "production")
    vercel_build.main()
    assert calls == ["migrated"]


def test_vercel_build_inspect_reports_and_stops_without_migrating(monkeypatch, capsys):
    import pytest

    import migrations.__main__ as runner
    from migrations import vercel_build

    monkeypatch.setattr(runner, "main", lambda: pytest.fail("must not migrate"))
    monkeypatch.setenv("MIGRATE", "inspect")
    monkeypatch.setenv("VERCEL_TARGET_ENV", "production")
    with pytest.raises(SystemExit, match="Inspection only"):
        vercel_build.main()
    out = capsys.readouterr().out
    assert repr(engine.url.database) in out and "user_profiles:" in out


ACCOUNT_STATUS_COLUMNS = {"account_status", "status_reason", "status_changed_at", "status_changed_by"}


def test_user_account_status_rollback_rerun_and_idempotent(capsys):
    from migrations import user_account_status

    before = _schema()
    assert ACCOUNT_STATUS_COLUMNS <= before[1]
    assert "ck_user_profiles_account_status" in before[3] and "ix_user_profiles_account_status" in before[2]
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO user_profiles (firebase_uid, role, created_at) VALUES ('MIG_ACCT', 'doctor', :t)"),
                     {"t": datetime.now()})
        # Documented rollback (the audit table is kept; only its own DROP is optional).
        conn.execute(text("DROP INDEX IF EXISTS ix_user_profiles_account_status"))
        conn.execute(text("ALTER TABLE user_profiles DROP CONSTRAINT IF EXISTS ck_user_profiles_account_status"))
        conn.execute(text("ALTER TABLE user_profiles DROP COLUMN IF EXISTS account_status, "
                          "DROP COLUMN IF EXISTS status_reason, DROP COLUMN IF EXISTS status_changed_at, "
                          "DROP COLUMN IF EXISTS status_changed_by"))
    assert not ACCOUNT_STATUS_COLUMNS & _schema()[1]

    user_account_status.main()  # re-run after rollback
    out = capsys.readouterr().out
    assert "✓ Added user_profiles.account_status." in out and "✓ Created ix_user_profiles_account_status." in out
    assert _schema() == before
    with engine.connect() as conn:
        row = conn.execute(text("SELECT role, account_status FROM user_profiles WHERE firebase_uid = 'MIG_ACCT'")).one()
        assert tuple(row) == ("doctor", "active")
        import pytest
        from sqlalchemy.exc import IntegrityError
        with pytest.raises(IntegrityError):
            conn.execute(text("UPDATE user_profiles SET account_status = 'deleted' WHERE firebase_uid = 'MIG_ACCT'"))
        conn.rollback()
        with pytest.raises(IntegrityError):
            conn.execute(text("UPDATE user_profiles SET account_status = NULL WHERE firebase_uid = 'MIG_ACCT'"))
        conn.rollback()

    # A column left nullable by an interrupted run is backfilled and tightened.
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE user_profiles ALTER COLUMN account_status DROP NOT NULL"))
        conn.execute(text("UPDATE user_profiles SET account_status = NULL WHERE firebase_uid = 'MIG_ACCT'"))
    user_account_status.main()
    assert "✓ Accounts set to 'active' (were NULL): 1" in capsys.readouterr().out

    user_account_status.main()  # second run: nothing to do
    out = capsys.readouterr().out
    assert "✓" not in out and "· user_profiles.account_status already exists." in out
    assert _schema() == before
