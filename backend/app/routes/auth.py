"""
Auth / user-profile routes.

Authenticated (any role):
    POST  /auth/register                 — create or return the caller's profile.
                                           The UID and email come from the verified
                                           ID token; new profiles get role 'patient'.
    GET   /auth/me                       — the caller's profile and permissions.
    POST  /auth/me/refresh               — same as GET /auth/me (kept for clients).
    PATCH /auth/me                       — change the caller's display name only.
    PUT   /auth/me/avatar                — set or replace the caller's profile picture
                                           (JPEG/PNG/WEBP, checked by content, at most 2 MB).
    GET   /auth/me/avatar                — the caller's picture.
    DELETE /auth/me/avatar               — remove it.

Admin only (users:manage):
    GET   /auth/users                    — one page of profiles (skip/limit ≤ 100, q, role,
                                           account_status); X-Total-Count has the total.
    PATCH /auth/users/{uid}/role         — set a user's role (staff roles are given here).
    PATCH /auth/users/{uid}/link-doctor  — link/unlink an account and a doctor record.
    GET   /auth/users/{uid}/avatar       — a user's profile picture.
    POST  /auth/users/{uid}/suspend      — block an account {reason}.
    POST  /auth/users/{uid}/unsuspend    — unblock it.
    POST  /auth/users/{uid}/remove       — soft-delete an account {reason}.
    POST  /auth/users/{uid}/restore      — undo a remove.
    GET   /auth/users/{uid}/events       — block/remove history, newest first.

Blocking and removing: the account is refused with 403 on every request
(app.auth.dependencies), and is disabled in Firebase with its refresh tokens
revoked. Removing is a soft delete: the profile row, patient file, appointments,
records, prescriptions, bills, payments and attachments all stay; only the
doctor link is cleared so the doctor record can be given to another account.
There is no hard delete.

Every new account is a patient straight away. Patient files are not linked by an
administrator: the patient creates their own file with POST /patients/me, which
links it to their account.
"""
import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, HTTPException, Path, Response, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.dependencies import (
    ensure_active,
    get_current_user,
    require_permission,
    verify_firebase_token,
)
from app.auth.firebase import set_account_disabled
from app.auth.permissions import permissions_for
from app.core.config import settings
from app.database.dependencies import get_db
from app.models.doctor import Doctor
from app.models.user_account_event import UserAccountEvent
from app.models.user_profile import UserProfile
from app.routes.params import Limit, SearchQuery, Skip
from app.services.file_validation import IMAGE_KINDS, read_upload
from app.services.notification_service import account_status_event, role_event, signup_event
from app.services.paging import clean_q, page_of, search_clause, set_total
from app.services.storage import get_storage

router = APIRouter(prefix="/auth", tags=["Auth"])

Role = Literal["user", "patient", "doctor", "pharmacist", "receptionist", "accountant", "admin"]
Uid = Annotated[str, Path(min_length=1, max_length=128)]


# ── Schemas ───────────────────────────────────────────────────────────────────

class UserProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    firebase_uid: str
    role: str
    display_name: str | None
    email: str | None
    patient_id: int | None
    doctor_id: int | None = None
    created_at: datetime | None = None
    # The storage path itself is never exposed.
    has_avatar: bool = False
    avatar_updated_at: datetime | None = None
    account_status: str = "active"
    status_reason: str | None = None
    status_changed_at: datetime | None = None


class MeResponse(UserProfileResponse):
    permissions: list[str]


class RegisterRequest(BaseModel):
    """Optional body. Any firebase_uid / role / patient_id sent here is ignored."""

    model_config = ConfigDict(str_strip_whitespace=True)

    display_name: str | None = Field(default=None, max_length=200)


class RoleUpdateRequest(BaseModel):
    role: Role


class LinkDoctorRequest(BaseModel):
    doctor_id: int | None = Field(default=None, gt=0, le=2**63 - 1)


class StatusReasonRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    reason: str = Field(min_length=3, max_length=500)


class AccountStatusResponse(UserProfileResponse):
    # False when Firebase was not updated (not configured, or the call failed).
    # The database change is saved either way and is what the API enforces.
    firebase_synced: bool


class AccountEventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    event_id: int
    target_uid: str
    actor_uid: str | None
    actor_name: str | None = None
    action: str
    reason: str | None
    created_at: datetime


class DisplayNameUpdateRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    display_name: str | None = Field(default=None, max_length=200)


def _me(profile: UserProfile) -> MeResponse:
    return MeResponse(
        **UserProfileResponse.model_validate(profile).model_dump(),
        permissions=permissions_for(profile.role),
    )


# ── Self-service ──────────────────────────────────────────────────────────────

@router.post(
    "/register",
    response_model=MeResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create or return the caller's profile",
)
def register(
    response: Response,
    claims: Annotated[dict, Depends(verify_firebase_token)],
    body: RegisterRequest | None = None,
    db: Session = Depends(get_db),
):
    """
    Called by the frontend after Firebase sign-up / sign-in. Idempotent.
    Never changes an existing role or patient link.
    """
    uid = claims["uid"]
    profile = db.get(UserProfile, uid)
    if profile is not None:
        # A suspended or removed account is refused here too (this endpoint uses
        # the token directly), and is never re-created as a fresh patient.
        ensure_active(profile)
    requested_name = (body.display_name if body else None) or claims.get("name")

    if profile is None:
        profile = UserProfile(
            firebase_uid=uid,
            role="patient",
            display_name=requested_name or None,
            email=claims.get("email"),
            created_at=datetime.now(),
        )
        db.add(profile)
        signup_event(db, profile)
        db.commit()
        db.refresh(profile)
        return _me(profile)

    response.status_code = status.HTTP_200_OK
    changed = False
    if claims.get("email") and profile.email != claims["email"]:
        profile.email = claims["email"]
        changed = True
    if requested_name and not profile.display_name:
        profile.display_name = requested_name
        changed = True
    if changed:
        db.commit()
        db.refresh(profile)
    return _me(profile)


@router.get("/me", response_model=MeResponse)
def get_me(current_user: Annotated[UserProfile, Depends(get_current_user)]):
    return _me(current_user)


@router.post("/me/refresh", response_model=MeResponse)
def refresh_me(current_user: Annotated[UserProfile, Depends(get_current_user)]):
    return _me(current_user)


@router.patch("/me", response_model=MeResponse)
def update_me(
    body: DisplayNameUpdateRequest,
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    db: Session = Depends(get_db),
):
    current_user.display_name = body.display_name or None
    db.commit()
    db.refresh(current_user)
    return _me(current_user)


# ── Profile picture ───────────────────────────────────────────────────────────

_IMAGE_HEADERS = {"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"}
_IMAGE_TYPES = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}


def _avatar_response(profile: UserProfile | None) -> Response:
    if profile is None or profile.avatar_path is None:
        raise HTTPException(status_code=404, detail="No profile picture.")
    try:
        data, _ = get_storage().get(profile.avatar_path)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="No profile picture.") from None
    # The type follows from the extension chosen at upload, which came from the content.
    media_type = _IMAGE_TYPES.get(profile.avatar_path.rsplit(".", 1)[-1], "application/octet-stream")
    return Response(content=data, media_type=media_type, headers=_IMAGE_HEADERS)


@router.put("/me/avatar", response_model=MeResponse)
async def set_my_avatar(
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    file: Annotated[UploadFile, File()],
    db: Session = Depends(get_db),
):
    data, kind = await read_upload(file, settings.max_avatar_bytes, IMAGE_KINDS)
    storage = get_storage()
    new_path = f"avatars/{uuid.uuid4().hex}.{kind.ext}"
    storage.put(new_path, data, kind.content_type)
    old_path = current_user.avatar_path
    current_user.avatar_path = new_path
    current_user.avatar_updated_at = datetime.now()
    try:
        db.commit()
    except Exception:
        db.rollback()
        storage.delete(new_path)
        raise
    if old_path:
        storage.delete(old_path)
    db.refresh(current_user)
    return _me(current_user)


@router.delete("/me/avatar", response_model=MeResponse)
def delete_my_avatar(
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    db: Session = Depends(get_db),
):
    old_path = current_user.avatar_path
    current_user.avatar_path = None
    current_user.avatar_updated_at = datetime.now()
    db.commit()
    if old_path:
        get_storage().delete(old_path)
    db.refresh(current_user)
    return _me(current_user)


@router.get("/me/avatar")
def get_my_avatar(current_user: Annotated[UserProfile, Depends(get_current_user)]):
    return _avatar_response(current_user)


# ── Administration ────────────────────────────────────────────────────────────

AdminUser = Annotated[UserProfile, Depends(require_permission("users:manage"))]


AccountStatus = Literal["active", "suspended", "removed"]


@router.get("/users", response_model=list[UserProfileResponse])
def list_users(
    response: Response,
    _: AdminUser,
    skip: Skip = 0,
    limit: Limit = 100,
    q: SearchQuery = None,
    role: Role | None = None,
    account_status: AccountStatus | None = None,
    db: Session = Depends(get_db),
):
    """X-Total-Count: matching profiles. `q`: name, email or UID."""
    stmt = select(UserProfile)
    if role is not None:
        stmt = stmt.where(UserProfile.role == role)
    if account_status is not None:
        stmt = stmt.where(UserProfile.account_status == account_status)
    q = clean_q(q)
    if q:
        stmt = stmt.where(search_clause(q, [UserProfile.display_name, UserProfile.email, UserProfile.firebase_uid]))
    rows, total = page_of(db, stmt, pk=UserProfile.firebase_uid,
                          order_by=(UserProfile.created_at, UserProfile.firebase_uid), skip=skip, limit=limit)
    set_total(response, total)
    return rows


@router.get("/users/{uid}/avatar", summary="Admin: a user's profile picture")
def get_user_avatar(uid: Uid, _: AdminUser, db: Session = Depends(get_db)):
    return _avatar_response(db.get(UserProfile, uid))


@router.patch(
    "/users/{uid}/role",
    response_model=UserProfileResponse,
    summary="Admin: assign a role to a user",
)
def set_user_role(
    uid: Uid,
    body: RoleUpdateRequest,
    admin: AdminUser,
    db: Session = Depends(get_db),
):
    profile = db.get(UserProfile, uid)
    if profile is None:
        raise HTTPException(status_code=404, detail="User profile not found.")

    if profile.role == "admin" and body.role != "admin":
        if profile.firebase_uid == admin.firebase_uid:
            raise HTTPException(
                status_code=409,
                detail="You cannot remove your own administrator role.",
            )
        if profile.account_status == "active" and _active_admins(db) <= 1:
            raise HTTPException(
                status_code=409,
                detail="At least one administrator must remain.",
            )

    old_role = profile.role
    profile.role = body.role

    # Returning an account to the default role removes its clinical-record link.
    # The patient record and all history are preserved.
    if old_role == "patient" and body.role == "user":
        profile.patient_id = None

    if body.role != old_role:
        role_event(db, profile, actor_uid=admin.firebase_uid)
    db.commit()
    db.refresh(profile)
    return profile


@router.patch(
    "/users/{uid}/link-doctor",
    response_model=UserProfileResponse,
    summary="Admin: link (or unlink) a Firebase account to a doctor record",
)
def link_doctor(
    uid: Uid,
    body: LinkDoctorRequest,
    _: AdminUser,
    db: Session = Depends(get_db),
):
    """
    Sets user_profiles.doctor_id. A doctor-role account can read and write only
    the appointments and clinical records of the doctor it is linked to; until
    it is linked it can access none. Nothing is linked automatically by email.
    """
    profile = db.get(UserProfile, uid)
    if profile is None:
        raise HTTPException(status_code=404, detail="User profile not found.")

    if body.doctor_id is not None:
        if profile.account_status == "removed":
            raise HTTPException(status_code=409, detail="This account has been removed. Restore it first.")
        if db.get(Doctor, body.doctor_id) is None:
            raise HTTPException(status_code=404, detail="Doctor not found.")
        other = db.scalars(
            select(UserProfile).where(
                UserProfile.doctor_id == body.doctor_id,
                UserProfile.firebase_uid != uid,
            )
        ).first()
        if other is not None:
            raise HTTPException(
                status_code=409,
                detail="This doctor record is already linked to another account.",
            )

    profile.doctor_id = body.doctor_id
    db.commit()
    db.refresh(profile)
    return profile


# ── Blocking and removing accounts ────────────────────────────────────────────

def _active_admins(db: Session) -> int:
    """
    Active administrators, with their rows locked so two admins cannot block
    each other at the same moment and leave nobody able to manage accounts.
    """
    return len(db.scalars(
        select(UserProfile.firebase_uid)
        .where(UserProfile.role == "admin", UserProfile.account_status == "active")
        .order_by(UserProfile.firebase_uid)
        .with_for_update()
    ).all())


# action → (state it moves to, states it may start from)
_TRANSITIONS = {
    "suspend": ("suspended", {"active"}),
    "unsuspend": ("active", {"suspended"}),
    "remove": ("removed", {"active", "suspended"}),
    "restore": ("active", {"removed"}),
}
_WRONG_STATE = {
    ("suspend", "removed"): "This account has been removed. Restore it first.",
    ("unsuspend", "removed"): "This account has been removed. Restore it first.",
    ("restore", "suspended"): "This account is blocked, not removed. Unblock it instead.",
}


def _change_status(db: Session, uid: str, action: str, admin: UserProfile, reason: str | None) -> AccountStatusResponse:
    target, allowed_from = _TRANSITIONS[action]
    # Lock the active admins first, always in UID order, then the target row:
    # one lock order for every request, so concurrent blocks cannot deadlock.
    active_admins = _active_admins(db) if target != "active" else None
    profile = db.scalars(
        select(UserProfile).where(UserProfile.firebase_uid == uid).with_for_update()
    ).first()
    if profile is None:
        raise HTTPException(status_code=404, detail="User profile not found.")

    if profile.account_status == target:
        # Already done (e.g. a retried request): no new event. Firebase is synced
        # again, so a retry also repairs a sync that failed the first time.
        db.rollback()
        synced = set_account_disabled(uid, disabled=target != "active")
        return AccountStatusResponse(**UserProfileResponse.model_validate(profile).model_dump(),
                                     firebase_synced=synced)

    if profile.account_status not in allowed_from:
        raise HTTPException(status_code=409, detail=_WRONG_STATE.get(
            (action, profile.account_status), "That change is not possible for this account."))

    if target != "active":
        if uid == admin.firebase_uid:
            raise HTTPException(status_code=409, detail="You cannot block or remove your own account.")
        if profile.role == "admin" and profile.account_status == "active" and active_admins <= 1:
            raise HTTPException(status_code=409, detail="At least one active administrator must remain.")

    now = datetime.now()
    profile.account_status = target
    profile.status_reason = reason if target != "active" else None
    profile.status_changed_at = now
    profile.status_changed_by = admin.firebase_uid
    if action == "remove":
        # Free the doctor record for another account. The doctor and patient
        # rows themselves, and every record that points at them, are untouched.
        profile.doctor_id = None
    db.add(UserAccountEvent(target_uid=uid, actor_uid=admin.firebase_uid, action=action,
                            reason=reason, created_at=now))
    account_status_event(db, profile, action=action, actor_uid=admin.firebase_uid)
    db.commit()
    db.refresh(profile)

    # After the commit: the database is authoritative, Firebase follows.
    synced = set_account_disabled(uid, disabled=target != "active")
    return AccountStatusResponse(**UserProfileResponse.model_validate(profile).model_dump(),
                                 firebase_synced=synced)


@router.post("/users/{uid}/suspend", response_model=AccountStatusResponse, summary="Admin: block an account")
def suspend_user(uid: Uid, body: StatusReasonRequest, admin: AdminUser, db: Session = Depends(get_db)):
    """The account is refused on every request until unblocked. Its data is untouched."""
    return _change_status(db, uid, "suspend", admin, body.reason)


@router.post("/users/{uid}/unsuspend", response_model=AccountStatusResponse, summary="Admin: unblock an account")
def unsuspend_user(uid: Uid, admin: AdminUser, db: Session = Depends(get_db)):
    return _change_status(db, uid, "unsuspend", admin, None)


@router.post("/users/{uid}/remove", response_model=AccountStatusResponse, summary="Admin: remove an account")
def remove_user(uid: Uid, body: StatusReasonRequest, admin: AdminUser, db: Session = Depends(get_db)):
    """
    Soft delete: the account can no longer sign in; its patient file and all
    clinical and billing history are kept. Only the doctor link is cleared.
    """
    return _change_status(db, uid, "remove", admin, body.reason)


@router.post("/users/{uid}/restore", response_model=AccountStatusResponse, summary="Admin: restore a removed account")
def restore_user(uid: Uid, admin: AdminUser, db: Session = Depends(get_db)):
    """The account can sign in again. A doctor link cleared by the removal is not restored."""
    return _change_status(db, uid, "restore", admin, None)


@router.get("/users/{uid}/events", response_model=list[AccountEventResponse],
            summary="Admin: an account's block/remove history")
def user_events(uid: Uid, _: AdminUser, skip: Skip = 0, limit: Limit = 50, db: Session = Depends(get_db)):
    if db.get(UserProfile, uid) is None:
        raise HTTPException(status_code=404, detail="User profile not found.")
    rows = db.execute(
        select(UserAccountEvent, UserProfile.display_name, UserProfile.email)
        .outerjoin(UserProfile, UserProfile.firebase_uid == UserAccountEvent.actor_uid)
        .where(UserAccountEvent.target_uid == uid)
        .order_by(UserAccountEvent.created_at.desc(), UserAccountEvent.event_id.desc())
        .offset(skip).limit(limit)
    ).all()
    return [
        AccountEventResponse.model_validate(event).model_copy(update={"actor_name": name or email})
        for event, name, email in rows
    ]
