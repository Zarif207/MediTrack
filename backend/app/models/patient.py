from datetime import date, datetime

from sqlalchemy import BigInteger, CheckConstraint, Date, DateTime, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base
from app.schemas.patient import identity_problem


class Patient(Base):
    __tablename__ = "patients"
    __table_args__ = (
        CheckConstraint(
            "blood_group IS NULL OR blood_group IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')",
            name="ck_patients_blood_group",
        ),
        # Identity documents: digits only; each number belongs to one patient.
        UniqueConstraint("nid", name="uq_patients_nid"),
        UniqueConstraint("birth_certificate_no", name="uq_patients_birth_certificate_no"),
        CheckConstraint(
            "nid IS NULL OR nid ~ '^([0-9]{10}|[0-9]{13}|[0-9]{17})$'",
            name="ck_patients_nid_format",
        ),
        CheckConstraint(
            "birth_certificate_no IS NULL OR birth_certificate_no ~ '^[0-9]{17}$'",
            name="ck_patients_birth_cert_format",
        ),
    )

    patient_id: Mapped[int] = mapped_column(
        BigInteger,
        primary_key=True,
    )

    first_name: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
    )

    last_name: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
    )

    date_of_birth: Mapped[date] = mapped_column(
        Date,
        nullable=False,
    )

    gender: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
    )

    phone: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
    )

    email: Mapped[str | None] = mapped_column(
        String(150),
        nullable=True,
        unique=True,
    )

    address: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    # National ID (adults) or birth certificate number (under 18). Nullable so
    # patients registered before these were required keep working; the API
    # enforces the rule on create and whenever DOB or a number is edited.
    nid: Mapped[str | None] = mapped_column(
        String(17),
        nullable=True,
    )

    birth_certificate_no: Mapped[str | None] = mapped_column(
        String(17),
        nullable=True,
    )

    blood_group: Mapped[str | None] = mapped_column(
        String(5),
        nullable=True,
    )

    emergency_contact: Mapped[str | None] = mapped_column(
        String(20),
        nullable=True,
    )

    registered_at: Mapped[datetime] = mapped_column(
        DateTime,
        nullable=False,
    )

    appointments: Mapped[list["Appointment"]] = relationship(
        back_populates="patient",
    )

    bills: Mapped[list["Bill"]] = relationship(
        back_populates="patient",
    )

    # ── Read-only values exposed in API responses ────────────────────────────
    @property
    def identity_complete(self) -> bool:
        """True when the patient has the identity document their age requires."""
        return identity_problem(self.date_of_birth, self.nid, self.birth_certificate_no) is None
