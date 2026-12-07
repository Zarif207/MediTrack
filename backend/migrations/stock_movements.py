"""
Safe additive migration — medicine stock history.

Creates table stock_movements (one row per stock change: opening stock,
restock, adjustment, prescribed, prescription edit, returned) with:
  movement_id BIGSERIAL PK
  medicine_id BIGINT NOT NULL → medicines ON DELETE CASCADE
  delta INTEGER NOT NULL, CHECK (delta <> 0)
  balance_after INTEGER NOT NULL, CHECK (balance_after >= 0)
  reason VARCHAR(20) NOT NULL, CHECK (reason IN (...))
  prescription_item_id BIGINT NULL → prescription_items ON DELETE SET NULL
  actor_uid VARCHAR(128) NULL, note VARCHAR(255) NULL
  created_at TIMESTAMP NOT NULL DEFAULT now()
  index ix_stock_movements_medicine_created (medicine_id, created_at)

Existing data: no rows are read or modified. Current stock levels stay as they
are; history starts with the next change.

Idempotent — the table, index and each constraint are created only if
missing. Single transaction. (`python -m migrations` already creates missing
tables from the models first, so there this step normally only confirms.)

Rollback (manual; removes the stock history only — stock levels are unchanged):
    DROP TABLE IF EXISTS stock_movements;

Run from backend/ with the virtual environment activated:
    python -m migrations.stock_movements
"""
from sqlalchemy import inspect, text

from app.database.connection import engine
from app.models.stock_movement import STOCK_REASONS

TABLE_SQL = """
CREATE TABLE IF NOT EXISTS stock_movements (
    movement_id BIGSERIAL PRIMARY KEY,
    medicine_id BIGINT NOT NULL,
    delta INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    reason VARCHAR(20) NOT NULL,
    prescription_item_id BIGINT,
    actor_uid VARCHAR(128),
    note VARCHAR(255),
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT now()
)
"""

REASONS_SQL = ", ".join(f"'{r}'" for r in STOCK_REASONS)
CONSTRAINTS = {
    "ck_stock_movements_delta_nonzero": "CHECK (delta <> 0)",
    "ck_stock_movements_balance_nonnegative": "CHECK (balance_after >= 0)",
    "ck_stock_movements_reason": f"CHECK (reason IN ({REASONS_SQL}))",
    "fk_stock_movements_medicine_id":
        "FOREIGN KEY (medicine_id) REFERENCES medicines (medicine_id) ON DELETE CASCADE",
    "fk_stock_movements_prescription_item_id":
        "FOREIGN KEY (prescription_item_id) REFERENCES prescription_items (prescription_item_id) ON DELETE SET NULL",
}
INDEX = "ix_stock_movements_medicine_created"


def main() -> None:
    with engine.begin() as conn:
        print(f"Database: {conn.execute(text('SELECT current_database()')).scalar()}")
        if "stock_movements" in inspect(conn).get_table_names():
            print("· stock_movements already exists.")
        else:
            conn.execute(text(TABLE_SQL))
            print("✓ Created stock_movements.")
        existing = set(conn.execute(text(
            "SELECT conname FROM pg_constraint WHERE conrelid = 'stock_movements'::regclass")).scalars())
        for name, sql in CONSTRAINTS.items():
            if name in existing:
                print(f"· {name} already exists.")
            else:
                conn.execute(text(f"ALTER TABLE stock_movements ADD CONSTRAINT {name} {sql}"))
                print(f"✓ Added {name}.")
        if INDEX in {i["name"] for i in inspect(conn).get_indexes("stock_movements")}:
            print(f"· {INDEX} already exists.")
        else:
            conn.execute(text(f"CREATE INDEX {INDEX} ON stock_movements (medicine_id, created_at)"))
            print(f"✓ Created {INDEX}.")
    print("Migration complete.")


if __name__ == "__main__":
    main()
