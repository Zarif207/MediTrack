"""
UserProfile — maps a Firebase UID to a role stored in PostgreSQL.

Role hierarchy:
  user          — default role for new registrations. Cannot access patient or
                  staff endpoints. Admin must assign a specific role.
  patient       — can book appointments and access own health data (when linked).
  doctor        — clinical staff.
  pharmacist    — pharmacy staff.
  receptionist  — reception/scheduling staff.
  accountant    — billing staff.
  admin         — system administrator with full management access.

Design notes:
- We do NOT store passwords. Firebase handles authentication.
- firebase_uid is the primary key (the string UID Firebase assigns).
- role is application-level and authoritative; the client cannot self-promote.
- patient_id is a nullable, unique FK to patients.patient_id. It is set when a
  patient-role account completes its own patient profile (POST /patients/me).
- display_name and email are cached from the Firebase token for display only.
- account_status is set by an administrator: 'suspended' and 'removed' accounts
  are refused on every request (app.auth.dependencies.get_current_user).
  'removed' is a soft delete — the row, the patient file and all history stay.
"""
from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, String, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base


VALID_ROLES = frozenset({
    "user",           # retired default (no permissions); kept valid for old rows
    "patient",        # can book appointments, view own health data when linked
    "admin",
    "receptionist",
    "doctor",
    "pharmacist",
    "accountant",
})

ACCOUNT_STATUSES = ("active", "suspended", "removed")

# Roles that have patient-level access to health endpoints
PATIENT_ROLES = frozenset({"patient"})

# Roles considered "staff" (can access most management endpoints)
STAFF_ROLES = frozenset({"admin", "receptionist", "doctor", "pharmacist", "accountant"})


class UserProfile(Base):
    __tablename__ = "user_profiles"
    __table_args__ = (
        CheckConstraint(
            "role IN ('user', 'patient', 'admin', 'receptionist', "
            "'doctor', 'pharmacist', 'accountant')",
            name="ck_user_profiles_role",
        ),
        # One account per patient file.
        UniqueConstraint("patient_id", name="uq_user_profiles_patient_id"),
        CheckConstraint(
            "account_status IN ('active', 'suspended', 'removed')",
            name="ck_user_profiles_account_status",
        ),
        Index("ix_user_profiles_account_status", "account_status"),
    )

    firebase_uid: Mapped[str] = mapped_column(
        String(128),
        primary_key=True,
        comment="Firebase Authentication UID — never a password",
    )

    role: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="patient",
        comment=(
            "Application role: user|patient|admin|receptionist|"
            "doctor|pharmacist|accountant"
        ),
    )

    patient_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("patients.patient_id", ondelete="SET NULL"),
        nullable=True,
        default=None,
        comment="FK to patients.patient_id — set when the patient completes their own profile",
    )

    # Which doctor record a doctor-role account acts as. Set by an admin only;
    # a doctor account without it can access no appointments or clinical data.
    doctor_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("doctors.doctor_id", ondelete="SET NULL"),
        nullable=True,
        unique=True,
        default=None,
        comment="FK to doctors.doctor_id — set by admin only, never by the user",
    )

    display_name: Mapped[str | None] = mapped_column(
        String(200),
        nullable=True,
        comment="Cached from Firebase token for display only",
    )

    email: Mapped[str | None] = mapped_column(
        String(200),
        nullable=True,
        comment="Cached from Firebase token for display only",
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime,
        nullable=False,
        default=datetime.now,
    )

    # Profile picture: a server-generated storage path, never sent to clients.
    avatar_path: Mapped[str | None] = mapped_column(String(255), nullable=True, default=None)
    avatar_updated_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=None)

    # Set by an administrator (POST /auth/users/{uid}/suspend|unsuspend|remove|restore).
    account_status: Mapped[str] = mapped_column(
        String(20), nullable=False, default="active", server_default=text("'active'"),
        comment="active | suspended | removed — anything but active is refused on every request",
    )
    status_reason: Mapped[str | None] = mapped_column(String(500), nullable=True, default=None)
    status_changed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=None)
    # The admin's UID. No FK: the audit value must survive whatever happens to that account.
    status_changed_by: Mapped[str | None] = mapped_column(String(128), nullable=True, default=None)

    @property
    def is_active(self) -> bool:
        return self.account_status == "active"

    @property
    def has_avatar(self) -> bool:
        return self.avatar_path is not None

    patient: Mapped["Patient | None"] = relationship(
        "Patient",
        foreign_keys=[patient_id],
        uselist=False,
    )
