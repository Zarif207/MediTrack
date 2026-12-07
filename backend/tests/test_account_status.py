"""
Blocking (suspend), unblocking, removing and restoring accounts.

A blocked or removed account is refused with 403 on every request — patient
endpoints, staff endpoints, /auth/me and /auth/register — before any role or
permission check. Firebase is mocked: the database is authoritative and the
API keeps working when Firebase cannot be updated.
"""
import firebase_admin
import pytest
from firebase_admin import auth as firebase_auth
from sqlalchemy import func, select

from app.models import Appointment, Notification, Patient, UserAccountEvent, UserProfile
from tests.factories import auth, make_profile

SUSPENDED = "Your account has been suspended. Please contact the hospital."
REMOVED = "This account has been removed."


@pytest.fixture
def firebase(monkeypatch):
    """A configured Firebase Admin SDK whose account calls are recorded."""
    calls = []
    monkeypatch.setattr(firebase_admin, "_apps", {"[DEFAULT]": object()})
    monkeypatch.setattr(firebase_auth, "update_user", lambda uid, **kw: calls.append(("update", uid, kw)))
    monkeypatch.setattr(firebase_auth, "revoke_refresh_tokens", lambda uid: calls.append(("revoke", uid)))
    return calls


def act(client, world, uid, action, reason="Repeated no-shows", actor="admin"):
    body = {"reason": reason} if action in ("suspend", "remove") else None
    return client.post(f"/auth/users/{uid}/{action}", headers=auth(world.uids[actor]), json=body)


def status_of(db, uid):
    db.expire_all()
    return db.get(UserProfile, uid).account_status


def events(db, uid):
    db.expire_all()
    return list(db.scalars(select(UserAccountEvent.action).where(UserAccountEvent.target_uid == uid)
                           .order_by(UserAccountEvent.event_id)))


# Every role, each with an endpoint it can normally use.
ROLE_ENDPOINTS = {
    "patient_a": "/appointments/",            # patient endpoint (allow_patient_or)
    "patient_u": "/patients/me",              # patient-only endpoint (404 until profile, but checked first)
    "doctor": "/medical-records/",
    "receptionist": "/patients/",
    "pharmacist": "/medicines/",
    "accountant": "/bills/",
    "admin2": "/auth/users",                  # an admin endpoint
}


@pytest.fixture
def admin2(db, world):
    make_profile(db, "UID_ADMIN2", "admin", name="Second Admin")
    world.uids["admin2"] = "UID_ADMIN2"
    return "UID_ADMIN2"


@pytest.mark.parametrize("who", list(ROLE_ENDPOINTS))
def test_suspended_account_is_refused_everywhere_then_works_again(client, db, world, firebase, admin2, who):
    uid = world.uids[who]
    path = ROLE_ENDPOINTS[who]
    assert client.get(path, headers=auth(uid)).status_code in (200, 404)

    r = act(client, world, uid, "suspend")
    assert r.status_code == 200, r.text
    assert r.json()["account_status"] == "suspended" and r.json()["firebase_synced"] is True
    assert ("update", uid, {"disabled": True}) in firebase and ("revoke", uid) in firebase

    for method, url in (("get", path), ("get", "/auth/me"), ("post", "/auth/register"), ("get", "/doctors/")):
        r = getattr(client, method)(url, headers=auth(uid))
        assert r.status_code == 403, (url, r.status_code)
        assert r.headers["X-Error-Code"] == "account_suspended"
        assert r.json()["detail"].startswith(SUSPENDED) and "Repeated no-shows" in r.json()["detail"]

    r = act(client, world, uid, "unsuspend")
    assert r.status_code == 200 and r.json()["account_status"] == "active" and r.json()["status_reason"] is None
    assert ("update", uid, {"disabled": False}) in firebase
    assert client.get(path, headers=auth(uid)).status_code in (200, 404)
    assert client.get("/auth/me", headers=auth(uid)).status_code == 200
    assert events(db, uid) == ["suspend", "unsuspend"]


@pytest.mark.parametrize("who", list(ROLE_ENDPOINTS))
def test_removed_account_is_refused_and_never_reprovisioned(client, db, world, firebase, admin2, who):
    uid = world.uids[who]
    assert act(client, world, uid, "remove", reason="Left the hospital").status_code == 200
    profiles = db.scalar(select(func.count()).select_from(UserProfile))

    for method, url in (("get", ROLE_ENDPOINTS[who]), ("get", "/auth/me"), ("post", "/auth/register")):
        r = getattr(client, method)(url, headers=auth(uid))
        assert r.status_code == 403 and r.headers["X-Error-Code"] == "account_removed", (url, r.status_code)
        assert r.json()["detail"] == REMOVED

    db.expire_all()
    assert db.scalar(select(func.count()).select_from(UserProfile)) == profiles
    assert status_of(db, uid) == "removed" and db.get(UserProfile, uid).role != "user"

    assert act(client, world, uid, "restore").status_code == 200
    assert client.get("/auth/me", headers=auth(uid)).status_code == 200


def test_public_endpoint_with_a_blocked_token_is_refused_but_anonymous_works(client, world, firebase):
    act(client, world, world.uids["patient_a"], "suspend")
    assert client.get("/doctors/", headers=auth(world.uids["patient_a"])).status_code == 403
    assert client.get("/doctors/").status_code == 200


def test_remove_keeps_every_record_and_only_unlinks_the_doctor(client, db, world, firebase):
    doc, pat = world.uids["doctor"], world.uids["patient_a"]
    assert act(client, world, doc, "remove").json()["doctor_id"] is None
    r = act(client, world, pat, "remove")
    assert r.status_code == 200 and r.json()["patient_id"] == world.ids["patient_a"]
    db.expire_all()
    assert db.get(Patient, world.ids["patient_a"]) is not None
    assert db.scalar(select(func.count()).select_from(Appointment)) == 2
    # The doctor record is free for another account; restoring does not re-link it.
    r = client.patch(f"/auth/users/{world.uids['doctor2']}/link-doctor", headers=auth(world.uids["admin"]),
                     json={"doctor_id": None})
    assert r.status_code == 200
    assert act(client, world, doc, "restore").json()["doctor_id"] is None
    # A removed account cannot be given a doctor record.
    act(client, world, world.uids["doctor2"], "remove")
    r = client.patch(f"/auth/users/{world.uids['doctor2']}/link-doctor", headers=auth(world.uids["admin"]),
                     json={"doctor_id": world.ids["doctor"]})
    assert r.status_code == 409


def test_reason_is_required_for_block_and_remove(client, world, firebase):
    uid = world.uids["patient_a"]
    for action in ("suspend", "remove"):
        for body in ({}, {"reason": "  x "}, {"reason": "y" * 501}):
            r = client.post(f"/auth/users/{uid}/{action}", headers=auth(world.uids["admin"]), json=body)
            assert r.status_code == 422, (action, body)


def test_cannot_block_or_remove_yourself(client, db, world, firebase):
    me = world.uids["admin"]
    for action in ("suspend", "remove"):
        r = act(client, world, me, action)
        assert r.status_code == 409 and r.json()["detail"] == "You cannot block or remove your own account."
    assert status_of(db, me) == "active" and firebase == []


def test_unknown_account_is_404(client, world, firebase):
    for action in ("suspend", "unsuspend", "remove", "restore"):
        assert act(client, world, "NO_SUCH_UID", action).status_code == 404


def test_idempotent_and_state_rules(client, db, world, firebase):
    uid = world.uids["receptionist"]
    assert act(client, world, uid, "suspend").status_code == 200
    assert act(client, world, uid, "suspend").status_code == 200        # already blocked: no new event
    assert act(client, world, uid, "restore").status_code == 409        # blocked, not removed
    assert act(client, world, uid, "remove").status_code == 200         # blocked → removed is allowed
    r = act(client, world, uid, "suspend")
    assert r.status_code == 409 and "Restore it first" in r.json()["detail"]
    assert act(client, world, uid, "unsuspend").status_code == 409
    assert act(client, world, uid, "remove").status_code == 200         # already removed
    assert act(client, world, uid, "restore").status_code == 200
    assert act(client, world, uid, "unsuspend").status_code == 200      # already active
    assert events(db, uid) == ["suspend", "remove", "restore"]
    assert status_of(db, uid) == "active"


def test_admins_can_block_each_other_but_one_active_admin_always_remains(client, db, world, firebase, admin2):
    assert act(client, world, admin2, "suspend").status_code == 200
    # The suspended admin can no longer act at all.
    r = act(client, world, world.uids["admin"], "suspend", actor="admin2")
    assert r.status_code == 403 and r.headers["X-Error-Code"] == "account_suspended"
    # Demoting the only remaining *active* admin is refused (a suspended one doesn't count).
    r = client.patch(f"/auth/users/{world.uids['admin']}/role", headers=auth(world.uids["admin"]),
                     json={"role": "doctor"})
    assert r.status_code == 409
    # A suspended admin can be demoted: it is not one of the active admins.
    r = client.patch(f"/auth/users/{admin2}/role", headers=auth(world.uids["admin"]), json={"role": "doctor"})
    assert r.status_code == 200


def test_last_active_admin_rule(client, db, world, firebase, admin2, monkeypatch):
    """
    The only way through the API to leave zero active admins would be blocking
    yourself, which is refused first. Make the other admin look like the only
    one left to prove the count check itself holds.
    """
    import app.routes.auth as auth_routes

    monkeypatch.setattr(auth_routes, "_active_admins", lambda db: 1)
    r = act(client, world, admin2, "suspend")
    assert r.status_code == 409 and r.json()["detail"] == "At least one active administrator must remain."
    assert status_of(db, admin2) == "active"
    # Non-admin targets are not affected by the rule.
    assert act(client, world, world.uids["pharmacist"], "suspend").status_code == 200


def test_firebase_failure_still_saves_the_block(client, db, world, monkeypatch):
    monkeypatch.setattr(firebase_admin, "_apps", {"[DEFAULT]": object()})

    def boom(uid, **kw):
        raise firebase_auth.UserNotFoundError("no user")

    monkeypatch.setattr(firebase_auth, "update_user", boom)
    r = act(client, world, world.uids["accountant"], "suspend")
    assert r.status_code == 200 and r.json()["firebase_synced"] is False
    assert status_of(db, world.uids["accountant"]) == "suspended"
    assert client.get("/bills/", headers=auth(world.uids["accountant"])).status_code == 403


def test_firebase_not_configured_still_saves_the_block(client, db, world, monkeypatch):
    monkeypatch.setattr(firebase_admin, "_apps", {})
    r = act(client, world, world.uids["accountant"], "remove")
    assert r.status_code == 200 and r.json()["firebase_synced"] is False
    assert status_of(db, world.uids["accountant"]) == "removed"


def test_history_newest_first_with_actor_name(client, db, world, firebase):
    uid = world.uids["pharmacist"]
    act(client, world, uid, "suspend", reason="First reason")
    act(client, world, uid, "unsuspend")
    act(client, world, uid, "remove", reason="Second reason")
    r = client.get(f"/auth/users/{uid}/events", headers=auth(world.uids["admin"]))
    assert r.status_code == 200
    rows = r.json()
    assert [e["action"] for e in rows] == ["remove", "unsuspend", "suspend"]
    assert rows[0]["reason"] == "Second reason" and rows[0]["actor_uid"] == world.uids["admin"]
    assert rows[0]["actor_name"] == "Test Admin"


def test_user_list_shows_status_and_filters_by_it(client, world, firebase):
    act(client, world, world.uids["pharmacist"], "suspend", reason="Audit pending")
    act(client, world, world.uids["accountant"], "remove")
    admin = auth(world.uids["admin"])
    r = client.get("/auth/users", headers=admin, params={"account_status": "suspended"})
    assert [u["firebase_uid"] for u in r.json()] == [world.uids["pharmacist"]]
    assert r.headers["X-Total-Count"] == "1"
    user = r.json()[0]
    assert user["status_reason"] == "Audit pending" and user["status_changed_at"]
    r = client.get("/auth/users", headers=admin, params={"account_status": "removed"})
    assert [u["firebase_uid"] for u in r.json()] == [world.uids["accountant"]]
    assert client.get("/auth/users", headers=admin, params={"account_status": "gone"}).status_code == 422


def test_other_admins_are_notified_and_blocked_admins_are_not(client, db, world, firebase, admin2):
    make_profile(db, "UID_ADMIN3", "admin", name="Third Admin")
    act(client, world, "UID_ADMIN3", "suspend")
    act(client, world, world.uids["patient_a"], "suspend")
    db.expire_all()
    got = set(db.scalars(select(Notification.recipient_uid).where(Notification.kind == "account_status",
                                                                  Notification.title == "Account blocked")))
    # admin2 hears about both; the acting admin about neither; suspended UID_ADMIN3 not about patient_a.
    assert admin2 in got and world.uids["admin"] not in got
    rows = db.execute(select(Notification.recipient_uid, Notification.body)
                      .where(Notification.kind == "account_status")).all()
    assert not any(uid == "UID_ADMIN3" and "Alice" in body for uid, body in rows)
