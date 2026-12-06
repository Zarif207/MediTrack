"""
AppointmentAttachment — a file a patient uploaded to their appointment
(previous reports, prescriptions, scans).

The bytes live in storage (app.services.storage) at storage_path, a
server-generated "attachments/{appointment_id}/{uuid4}.{ext}". original_name is
a sanitised display name only; it is never used to build a path.
"""
from datetime import datetime

from sqlalchemy import BigInteger, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base


class AppointmentAttachment(Base):
    __tablename__ = "appointment_attachments"

    attachment_id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    appointment_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("appointments.appointment_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    uploaded_by_uid: Mapped[str | None] = mapped_column(
        String(128),
        ForeignKey("user_profiles.firebase_uid", ondelete="SET NULL"),
        nullable=True,
    )
    storage_path: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    original_name: Mapped[str] = mapped_column(String(200), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.now)

    appointment: Mapped["Appointment"] = relationship(back_populates="attachments")
