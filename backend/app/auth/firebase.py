"""Firebase Admin SDK initialization."""
import json
import logging
import os

import firebase_admin
from firebase_admin import credentials

from app.core.config import settings

logger = logging.getLogger(__name__)


def initialize_firebase() -> None:
    """
    Initialize the Firebase Admin SDK once per process.

    Development: a missing or unreadable credential is logged and the API keeps
    running; authenticated endpoints then answer 503 instead of crashing.
    Production: the same problem aborts startup so the server never runs
    without working token verification.
    """
    if firebase_admin._apps:
        return

    if os.getenv("FIREBASE_AUTH_EMULATOR_HOST"):
        logger.warning(
            "FIREBASE_AUTH_EMULATOR_HOST is set: ID tokens are NOT signature- or "
            "expiry-checked. Use only for local testing."
        )

    options = {"projectId": settings.firebase_project_id}
    try:
        if settings.firebase_service_account_json:
            cred = credentials.Certificate(json.loads(settings.firebase_service_account_json.get_secret_value()))
            firebase_admin.initialize_app(cred, options)
        elif settings.firebase_service_account_path:
            cred = credentials.Certificate(settings.firebase_service_account_path)
            firebase_admin.initialize_app(cred, options)
        else:
            # Application Default Credentials (e.g. GOOGLE_APPLICATION_CREDENTIALS).
            firebase_admin.initialize_app(options=options)
            logger.warning(
                "FIREBASE_SERVICE_ACCOUNT_PATH is not set; using Application "
                "Default Credentials. Revocation checks require valid credentials."
            )
    except Exception as exc:  # noqa: BLE001 — never log credential contents
        if settings.is_production:
            raise RuntimeError(
                "Firebase Admin SDK could not be initialised. Check the "
                "service-account configuration."
            ) from exc
        logger.error(
            "Firebase Admin SDK could not be initialised (%s). Authenticated "
            "endpoints will return 503 until this is fixed.",
            type(exc).__name__,
        )


def set_account_disabled(uid: str, disabled: bool) -> bool:
    """
    Mirror an administrator's block/unblock to Firebase Authentication.

    Disabling also revokes the account's refresh tokens, so open sessions end at
    the next token refresh; the API refuses the account at once either way,
    because PostgreSQL (user_profiles.account_status) is authoritative.

    Returns False — and never raises — when Firebase is not configured or the
    call fails, so the caller can still commit the database change and tell the
    administrator that Firebase is out of step.
    """
    from firebase_admin import auth as firebase_auth

    if not firebase_admin._apps:
        logger.warning("Firebase is not configured; account %s was not %s there.",
                       uid, "disabled" if disabled else "enabled")
        return False
    try:
        firebase_auth.update_user(uid, disabled=disabled)
        if disabled:
            firebase_auth.revoke_refresh_tokens(uid)
        return True
    except Exception as exc:  # noqa: BLE001 — log the type only, never SDK details
        logger.warning("Firebase could not %s account %s (%s).",
                       "disable" if disabled else "enable", uid, type(exc).__name__)
        return False
