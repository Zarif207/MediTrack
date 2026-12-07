"""
One change to a medicine's stock: who/what changed it, by how much, and the
balance afterwards. Written only by app.services.stock_service.
"""
from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base

STOCK_REASONS = ("initial", "restock", "adjustment", "prescribed", "prescription_edit", "returned")


class StockMovement(Base):
    __tablename__ = "stock_movements"
    __table_args__ = (
        CheckConstraint("delta <> 0", name="ck_stock_movements_delta_nonzero"),
        CheckConstraint("balance_after >= 0", name="ck_stock_movements_balance_nonnegative"),
        CheckConstraint(
            "reason IN (" + ", ".join(f"'{r}'" for r in STOCK_REASONS) + ")",
            name="ck_stock_movements_reason",
        ),
        Index("ix_stock_movements_medicine_created", "medicine_id", "created_at"),
    )

    movement_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    # Deleting a medicine (allowed only when no prescription uses it) removes its history.
    medicine_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("medicines.medicine_id", ondelete="CASCADE", name="fk_stock_movements_medicine_id"),
        nullable=False,
    )
    delta: Mapped[int] = mapped_column(Integer, nullable=False)
    balance_after: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str] = mapped_column(String(20), nullable=False)
    prescription_item_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("prescription_items.prescription_item_id", ondelete="SET NULL",
                   name="fk_stock_movements_prescription_item_id"),
        nullable=True,
    )
    actor_uid: Mapped[str | None] = mapped_column(String(128), nullable=True)
    note: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, server_default=func.now())
