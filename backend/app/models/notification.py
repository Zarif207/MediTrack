"""
Notification — an in-app message for one account.

Rows are added in the same transaction as the event they describe, so an event
that rolls back leaves no notification. `section` is the sidebar path whose
unread badge the row counts towards; opening that page marks them read.
"""
from datetime import datetime

from sqlalchemy import BigInteger, DateTime, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (
        Index("ix_notifications_recipient_unread", "recipient_uid", "read_at"),
        Index("ix_notifications_recipient_created", "recipient_uid", "created_at"),
    )

    notification_id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    recipient_uid: Mapped[str] = mapped_column(
        String(128),
        ForeignKey("user_profiles.firebase_uid", ondelete="CASCADE"),
        nullable=False,
    )
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    body: Mapped[str] = mapped_column(String(500), nullable=False)
    link: Mapped[str] = mapped_column(String(200), nullable=False)
    section: Mapped[str] = mapped_column(String(40), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.now)
    read_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=None)
