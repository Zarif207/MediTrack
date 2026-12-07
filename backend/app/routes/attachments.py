"""
Files a patient attaches to their appointment (previous reports, prescriptions, scans).

  POST   /appointments/{id}/attachments   the patient who owns the appointment, while it is
                                          scheduled/confirmed; one file per request, at most 5
  GET    /appointments/{id}/attachments   owner patient, the appointment's doctor, admin
  GET    /attachments/{id}/download       same as list; ?inline=1 asks the browser to display it
  DELETE /attachments/{id}                owner patient while scheduled/confirmed, or admin

Everyone else gets 404, as elsewhere in the API, so ids cannot be probed.
Files are checked by content (PDF, JPEG, PNG, WEBP; at most MAX_UPLOAD_BYTES)
before anything is stored, and stored under a random server-generated name.
"""
import logging
import uuid
from datetime import datetime
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.auth.ownership import not_found, owns_appointment
from app.core.config import settings
from app.database.dependencies import get_db
from app.models.appointment import ACTIVE_STATUSES, Appointment
from app.models.attachment import AppointmentAttachment
from app.models.user_profile import UserProfile
from app.routes.params import IdPath
from app.schemas.attachment import AttachmentResponse
from app.services.file_validation import DOCUMENT_KINDS, display_name, read_upload
from app.services.notification_service import files_uploaded_event
from app.services.storage import get_storage

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Attachments"])

MAX_FILES_PER_APPOINTMENT = 5
CurrentUser = Annotated[UserProfile, Depends(get_current_user)]


def _can_view(user: UserProfile, appointment: Appointment) -> bool:
    """Deny by default: the owning patient, the appointment's linked doctor, or an admin."""
    if user.role in ("patient", "doctor"):
        return owns_appointment(user, appointment)
    return user.role == "admin"


def _appointment_for(db: Session, user: UserProfile, appointment_id: int, *, lock: bool = False) -> Appointment:
    stmt = select(Appointment).where(Appointment.appointment_id == appointment_id)
    if lock:
        stmt = stmt.with_for_update()
    appointment = db.scalars(stmt).first()
    if appointment is None or not _can_view(user, appointment):
        raise not_found("Appointment")
    return appointment


def _attachment_for(db: Session, user: UserProfile, attachment_id: int) -> AppointmentAttachment:
    attachment = db.get(AppointmentAttachment, attachment_id)
    if attachment is None or not _can_view(user, attachment.appointment):
        raise not_found("File")
    return attachment


def _content_disposition(name: str, inline: bool = False) -> str:
    ascii_name = name.encode("ascii", "replace").decode().replace("?", "_").replace('"', "_")
    kind = "inline" if inline else "attachment"
    return f"{kind}; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name)}"


@router.post(
    "/appointments/{appointment_id}/attachments",
    response_model=AttachmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_attachment(
    appointment_id: IdPath,
    current_user: CurrentUser,
    file: Annotated[UploadFile, File()],
    db: Session = Depends(get_db),
):
    if current_user.role != "patient":
        raise not_found("Appointment")
    # The row lock serialises uploads to one appointment, so the limit holds.
    appointment = _appointment_for(db, current_user, appointment_id, lock=True)
    if appointment.status not in ACTIVE_STATUSES:
        raise HTTPException(status_code=409, detail="Files can only be added to an upcoming appointment.")
    count = db.scalar(select(func.count()).select_from(AppointmentAttachment)
                      .where(AppointmentAttachment.appointment_id == appointment_id))
    if count >= MAX_FILES_PER_APPOINTMENT:
        raise HTTPException(
            status_code=409, detail=f"An appointment can have at most {MAX_FILES_PER_APPOINTMENT} files.")

    data, kind = await read_upload(file, settings.max_upload_bytes, DOCUMENT_KINDS)
    path = f"attachments/{appointment_id}/{uuid.uuid4().hex}.{kind.ext}"
    storage = get_storage()
    storage.put(path, data, kind.content_type)

    attachment = AppointmentAttachment(
        appointment_id=appointment_id,
        uploaded_by_uid=current_user.firebase_uid,
        storage_path=path,
        original_name=display_name(file.filename, kind),
        content_type=kind.content_type,
        size_bytes=len(data),
        created_at=datetime.now(),
    )
    db.add(attachment)
    files_uploaded_event(db, appointment, actor_uid=current_user.firebase_uid)
    try:
        db.commit()
    except Exception:
        db.rollback()
        storage.delete(path)  # do not leave an orphaned object behind
        raise
    db.refresh(attachment)
    return attachment


@router.get("/appointments/{appointment_id}/attachments", response_model=list[AttachmentResponse])
def list_attachments(appointment_id: IdPath, current_user: CurrentUser, db: Session = Depends(get_db)):
    return _appointment_for(db, current_user, appointment_id).attachments


@router.get("/attachments/{attachment_id}/download")
def download_attachment(
    attachment_id: IdPath,
    current_user: CurrentUser,
    inline: bool = False,
    db: Session = Depends(get_db),
):
    """`inline=1` only changes Content-Disposition (for the in-app viewer); access rules are identical."""
    attachment = _attachment_for(db, current_user, attachment_id)
    try:
        data, _ = get_storage().get(attachment.storage_path)
    except FileNotFoundError:
        logger.warning("Stored file missing for attachment %s.", attachment.attachment_id)
        raise not_found("File") from None
    return Response(
        content=data,
        # The type recorded at upload, which was decided by the file's content.
        media_type=attachment.content_type,
        headers={
            "Content-Disposition": _content_disposition(attachment.original_name, inline),
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
        },
    )


@router.delete("/attachments/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_attachment(attachment_id: IdPath, current_user: CurrentUser, db: Session = Depends(get_db)):
    attachment = _attachment_for(db, current_user, attachment_id)
    if current_user.role == "patient":
        if attachment.appointment.status not in ACTIVE_STATUSES:
            raise HTTPException(status_code=409, detail="Files on a past or cancelled appointment cannot be removed.")
    elif current_user.role != "admin":
        # The appointment's doctor may read the file but not remove it.
        raise HTTPException(status_code=403, detail="You do not have permission to perform this action.")
    get_storage().delete(attachment.storage_path)
    db.delete(attachment)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
