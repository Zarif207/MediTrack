"""
UserAccountEvent — audit trail of administrators blocking, unblocking,
removing and restoring accounts.

Neither UID is a foreign key, on purpose: an audit row must never be dropped or
rewritten because of what later happens to either account.
"""
from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, Index, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base

ACCOUNT_ACTIONS = ("suspend", "unsuspend", "remove", "restore")


class UserAccountEvent(Base):
    __tablename__ = "user_account_events"
    __table_args__ = (
        CheckConstraint(
            "action IN ('suspend', 'unsuspend', 'remove', 'restore')",
            name="ck_user_account_events_action",
        ),
        Index("ix_user_account_events_target_created", "target_uid", "created_at"),
    )

    event_id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    target_uid: Mapped[str] = mapped_column(String(128), nullable=False)
    actor_uid: Mapped[str | None] = mapped_column(String(128), nullable=True)
    action: Mapped[str] = mapped_column(String(20), nullable=False)
    reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, server_default=func.now())
