"""
In-app notifications.

Every helper only db.add()s rows: the caller's existing commit saves the event
and its notifications together, and a rollback discards both. The person who
caused an event is never notified about it (pass actor_uid).

Bodies are short summaries for a badge and a list: never secrets, payment
details or clinical text (no diagnoses, symptoms, notes or medicine names).
"""
from __future__ import annotations

from collections.abc import Iterable
from datetime import date, datetime, time

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.appointment import Appointment
from app.models.medicine import LOW_STOCK_LIMIT
from app.models.notification import Notification
from app.models.user_profile import UserProfile

# Sidebar paths a notification can count towards (frontend config/navigation.js).
SECTIONS = frozenset({
    "/appointments", "/patients", "/medical-records", "/prescriptions", "/prescription-items",
    "/medicines", "/bills", "/admin/users", "/patient/book-appointment", "/dashboard",
})


def notify(
    db: Session,
    uids: Iterable[str | None],
    *,
    kind: str,
    title: str,
    body: str,
    section: str,
    link: str | None = None,
    actor_uid: str | None = None,
) -> None:
    """One row per distinct recipient, skipping the actor."""
    if section not in SECTIONS:
        raise ValueError(f"Unknown notification section: {section}")
    now = datetime.now()
    for uid in dict.fromkeys(u for u in uids if u and u != actor_uid):
        db.add(Notification(
            recipient_uid=uid, kind=kind, title=title[:120], body=body[:500],
            link=link or section, section=section, created_at=now,
        ))


# ── Recipient lookups ─────────────────────────────────────────────────────────

def role_uids(db: Session, role: str) -> list[str]:
    """Active accounts with this role; suspended or removed accounts are not notified."""
    return list(db.scalars(select(UserProfile.firebase_uid).where(
        UserProfile.role == role, UserProfile.account_status == "active")))


def patient_file_uids(db: Session, patient_id: int | None) -> list[str]:
    """The patient-role account linked to this patient file, if any."""
    if patient_id is None:
        return []
    return list(db.scalars(select(UserProfile.firebase_uid).where(
        UserProfile.patient_id == patient_id, UserProfile.role == "patient")))


def doctor_uids(db: Session, doctor_id: int | None) -> list[str]:
    """The doctor-role account linked to this doctor record, if any."""
    if doctor_id is None:
        return []
    return list(db.scalars(select(UserProfile.firebase_uid).where(
        UserProfile.doctor_id == doctor_id, UserProfile.role == "doctor")))


def appointment_patient_uids(db: Session, appointment: Appointment) -> list[str]:
    """The patient account behind an appointment: the file's account and/or the booking account."""
    uids = patient_file_uids(db, appointment.patient_id)
    if appointment.firebase_uid:
        booker = db.get(UserProfile, appointment.firebase_uid)
        if booker is not None and booker.role == "patient":
            uids.append(booker.firebase_uid)
    return uids


# The helpers the plan names, for single-audience events.

def notify_user(db: Session, uid: str, **kw) -> None:
    notify(db, [uid], **kw)


def notify_role(db: Session, role: str, **kw) -> None:
    notify(db, role_uids(db, role), **kw)


def notify_patient_file(db: Session, patient_id: int | None, **kw) -> None:
    notify(db, patient_file_uids(db, patient_id), **kw)


def notify_doctor(db: Session, doctor_id: int | None, **kw) -> None:
    notify(db, doctor_uids(db, doctor_id), **kw)


# ── Wording helpers ───────────────────────────────────────────────────────────

def when(d: date, t: time) -> str:
    return f"{d:%a %d %b %Y} at {t:%H:%M}"


def doctor_label(appointment: Appointment) -> str:
    doc = appointment.doctor
    return f"Dr. {doc.first_name} {doc.last_name}" if doc else "your doctor"


def patient_label(appointment: Appointment) -> str:
    if appointment.patient is not None:
        return f"{appointment.patient.first_name} {appointment.patient.last_name}"
    if appointment.booker is not None:
        return appointment.booker.display_name or "A patient"
    return "A patient"


# ── Appointment events ────────────────────────────────────────────────────────

def appointment_event(db: Session, appointment: Appointment, *, kind: str, verb: str,
                      actor_uid: str | None) -> None:
    """Booked / cancelled / rescheduled / status changed: patient account, doctor, receptionists."""
    slot = when(appointment.appointment_date, appointment.appointment_time)
    doctor = doctor_label(appointment)
    notify(db, appointment_patient_uids(db, appointment), kind=kind, actor_uid=actor_uid,
           title=f"Appointment {verb}", body=f"Your appointment with {doctor} on {slot} was {verb}.",
           section="/appointments")
    staff = doctor_uids(db, appointment.doctor_id) + role_uids(db, "receptionist")
    notify(db, staff, kind=kind, actor_uid=actor_uid, title=f"Appointment {verb}",
           body=f"{patient_label(appointment)} with {doctor} on {slot} was {verb}.", section="/appointments")


# ── Account events ────────────────────────────────────────────────────────────

ROLE_NAMES = {
    "user": "No access", "patient": "Patient", "doctor": "Doctor", "pharmacist": "Pharmacist",
    "receptionist": "Receptionist", "accountant": "Accountant", "admin": "Administrator",
}


def signup_event(db: Session, profile: UserProfile) -> None:
    who = profile.display_name or profile.email or "Someone"
    notify(db, role_uids(db, "admin"), kind="signup", actor_uid=profile.firebase_uid,
           title="New patient account", body=f"{who} signed up as a patient.",
           section="/admin/users")


def role_event(db: Session, profile: UserProfile, *, actor_uid: str | None) -> None:
    """Tell the account its access changed. Becoming a patient needs no notice: it is the default."""
    if profile.role == "patient":
        return
    notify(db, [profile.firebase_uid], kind="role_changed", actor_uid=actor_uid,
           title="Your access changed", body=f"Your role is now {ROLE_NAMES.get(profile.role, profile.role)}.",
           section="/dashboard")


_ACCOUNT_VERBS = {"suspend": "blocked", "unsuspend": "unblocked", "remove": "removed", "restore": "restored"}


def account_status_event(db: Session, profile: UserProfile, *, action: str, actor_uid: str | None) -> None:
    """Tell the other administrators that an account was blocked, unblocked, removed or restored."""
    who = profile.display_name or profile.email or profile.firebase_uid
    admins = [uid for uid in role_uids(db, "admin") if uid not in (actor_uid, profile.firebase_uid)]
    notify(db, admins, kind="account_status", actor_uid=actor_uid,
           title=f"Account {_ACCOUNT_VERBS[action]}",
           body=f"{who} ({ROLE_NAMES.get(profile.role, profile.role)}) was {_ACCOUNT_VERBS[action]}.",
           section="/admin/users")


def profile_completed_event(db: Session, profile: UserProfile, patient) -> None:
    notify(db, role_uids(db, "admin") + role_uids(db, "receptionist"), kind="profile_completed",
           actor_uid=profile.firebase_uid, title="Patient profile completed",
           body=f"{patient.first_name} {patient.last_name} completed their patient profile (#{patient.patient_id}).",
           section="/patients")


# ── Clinical and billing events ───────────────────────────────────────────────

def files_uploaded_event(db: Session, appointment: Appointment, *, actor_uid: str | None) -> None:
    notify(db, doctor_uids(db, appointment.doctor_id), kind="files_uploaded", actor_uid=actor_uid,
           title="New patient file",
           body=f"{patient_label(appointment)} added a file to their appointment on "
                f"{when(appointment.appointment_date, appointment.appointment_time)}.",
           section="/appointments")


def medical_record_event(db: Session, appointment: Appointment, *, actor_uid: str | None) -> None:
    notify(db, appointment_patient_uids(db, appointment), kind="medical_record", actor_uid=actor_uid,
           title="New visit record",
           body=f"{doctor_label(appointment)} added a record for your visit on {appointment.appointment_date:%d %b %Y}.",
           section="/medical-records")


def prescription_event(db: Session, appointment: Appointment, prescription_id: int, *, added_medicines: bool,
                       actor_uid: str | None) -> None:
    """New prescription, or medicines added to one: the patient account and pharmacists."""
    doctor = doctor_label(appointment)
    if added_medicines:
        mine = ("Medicines added", f"{doctor} added medicines to your prescription #{prescription_id}.")
        theirs = ("Medicines added", f"Medicines were added to prescription #{prescription_id} for "
                                     f"{patient_label(appointment)}.")
    else:
        mine = ("New prescription", f"{doctor} wrote you a prescription (#{prescription_id}).")
        theirs = ("New prescription", f"{doctor} wrote prescription #{prescription_id} for {patient_label(appointment)}.")
    notify(db, appointment_patient_uids(db, appointment), kind="prescription", actor_uid=actor_uid,
           title=mine[0], body=mine[1], section="/prescriptions")
    notify(db, role_uids(db, "pharmacist"), kind="prescription", actor_uid=actor_uid,
           title=theirs[0], body=theirs[1], section="/prescription-items")


def bill_event(db: Session, bill, appointment: Appointment, *, created: bool, actor_uid: str | None) -> None:
    """Bill issued or changed: the patient account and accountants. No amounts or payment details."""
    verb = "issued" if created else "updated"
    on = f"{appointment.appointment_date:%d %b %Y}"
    notify(db, appointment_patient_uids(db, appointment), kind="bill", actor_uid=actor_uid,
           title=f"Bill {verb}", body=f"A bill for your visit on {on} was {verb}.", section="/bills")
    notify(db, role_uids(db, "accountant"), kind="bill", actor_uid=actor_uid,
           title=f"Bill {verb}", body=f"A bill for {patient_label(appointment)} (visit on {on}) was {verb}.",
           section="/bills")


def bill_paid_event(db: Session, bill, appointment: Appointment) -> None:
    """A payment Stripe confirmed: the patient account, accountants and admins."""
    notify(db, appointment_patient_uids(db, appointment), kind="bill_paid",
           title="Payment received", body=f"Thank you. Your payment for bill #{bill.bill_id} was received.",
           section="/bills")
    notify(db, role_uids(db, "accountant") + role_uids(db, "admin"), kind="bill_paid",
           title="Bill paid online", body=f"Bill #{bill.bill_id} for {patient_label(appointment)} was paid online.",
           section="/bills")


LOW_STOCK = LOW_STOCK_LIMIT  # one shared limit, defined with the Medicine model


def low_stock_event(db: Session, medicine, *, actor_uid: str | None) -> None:
    if medicine.stock_quantity is None or medicine.stock_quantity > LOW_STOCK:
        return
    notify(db, role_uids(db, "pharmacist") + role_uids(db, "admin"), kind="low_stock", actor_uid=actor_uid,
           title="Low stock",
           body=f"{medicine.medicine_name} {medicine.strength}: {medicine.stock_quantity} left.",
           section="/medicines")
