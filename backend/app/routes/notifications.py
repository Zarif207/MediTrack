"""
The caller's own notifications. Any authenticated account (including 'user').

  GET  /notifications                  newest first; ?unread=true, ?limit=1..50, ?before=<id> to page
  GET  /notifications/unread-counts    {"total": n, "sections": {"/bills": 2, ...}}
  POST /notifications/read-all         mark all read, or only {"section": "/bills"}
  POST /notifications/{id}/read        mark one read

Another account's notification id is 404.
"""
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.auth.ownership import not_found
from app.database.dependencies import get_db
from app.models.notification import Notification
from app.models.user_profile import UserProfile
from app.routes.params import IdPath
from app.services.notification_service import SECTIONS

router = APIRouter(prefix="/notifications", tags=["Notifications"])
CurrentUser = Annotated[UserProfile, Depends(get_current_user)]


class NotificationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    notification_id: int
    kind: str
    title: str
    body: str
    link: str
    section: str
    created_at: datetime
    read_at: datetime | None


class UnreadCounts(BaseModel):
    total: int
    sections: dict[str, int]


class ReadAllRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    section: str | None = None

    @field_validator("section")
    @classmethod
    def _known(cls, value: str | None) -> str | None:
        if value is not None and value not in SECTIONS:
            raise ValueError("Unknown section.")
        return value


@router.get("", response_model=list[NotificationResponse])
def list_notifications(
    current_user: CurrentUser,
    unread: bool = False,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    before: Annotated[int | None, Query(gt=0, le=2**63 - 1)] = None,
    db: Session = Depends(get_db),
):
    stmt = select(Notification).where(Notification.recipient_uid == current_user.firebase_uid)
    if unread:
        stmt = stmt.where(Notification.read_at.is_(None))
    if before is not None:
        stmt = stmt.where(Notification.notification_id < before)
    stmt = stmt.order_by(Notification.created_at.desc(), Notification.notification_id.desc()).limit(limit)
    return db.scalars(stmt).all()


@router.get("/unread-counts", response_model=UnreadCounts)
def unread_counts(current_user: CurrentUser, db: Session = Depends(get_db)):
    rows = db.execute(
        select(Notification.section, func.count())
        .where(Notification.recipient_uid == current_user.firebase_uid, Notification.read_at.is_(None))
        .group_by(Notification.section)
    ).all()
    sections = {section: count for section, count in rows}
    return UnreadCounts(total=sum(sections.values()), sections=sections)


@router.post("/read-all", status_code=status.HTTP_204_NO_CONTENT)
def read_all(current_user: CurrentUser, body: ReadAllRequest | None = None, db: Session = Depends(get_db)):
    stmt = (
        update(Notification)
        .where(Notification.recipient_uid == current_user.firebase_uid, Notification.read_at.is_(None))
        .values(read_at=datetime.now())
    )
    if body is not None and body.section is not None:
        stmt = stmt.where(Notification.section == body.section)
    db.execute(stmt)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{notification_id}/read", response_model=NotificationResponse)
def read_one(notification_id: IdPath, current_user: CurrentUser, db: Session = Depends(get_db)):
    note = db.get(Notification, notification_id)
    if note is None or note.recipient_uid != current_user.firebase_uid:
        raise not_found("Notification")
    if note.read_at is None:
        note.read_at = datetime.now()
        db.commit()
        db.refresh(note)
    return note
