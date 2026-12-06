"""Profile pictures: every role sets its own; only admins can fetch someone else's."""
import pytest

from app.core.config import settings
from app.models import UserProfile
from tests.factories import auth

PNG = b"\x89PNG\r\n\x1a\n" + b"\x01" * 64
JPEG = b"\xff\xd8\xff\xe0" + b"\x02" * 64
WEBP = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"\x03" * 64
GIF = b"GIF89a" + b"\x00" * 64
PDF = b"%PDF-1.7\n" + b"\x00" * 64

ROLES = ["user", "patient_a", "admin", "receptionist", "doctor", "pharmacist", "accountant"]


def put(client, uid, data=PNG, name="me.png", ctype="image/png"):
    return client.put("/auth/me/avatar", headers=auth(uid), files={"file": (name, data, ctype)})


def stored(root):
    return sorted(p for p in root.rglob("*") if p.is_file() and not p.name.endswith(".type"))


@pytest.mark.parametrize("role", ROLES)
def test_each_role_can_set_replace_and_delete_its_own(client, db, world, local_storage, role):
    uid = world.uids[role]
    r = put(client, uid)
    assert r.status_code == 200, r.text
    assert r.json()["has_avatar"] is True and r.json()["avatar_updated_at"]
    assert "avatar_path" not in r.json()
    got = client.get("/auth/me/avatar", headers=auth(uid))
    assert got.status_code == 200 and got.content == PNG and got.headers["content-type"] == "image/png"

    first = stored(local_storage)
    assert put(client, uid, JPEG, "new.jpg", "image/jpeg").status_code == 200
    assert client.get("/auth/me/avatar", headers=auth(uid)).content == JPEG
    second = stored(local_storage)
    assert len(second) == 1 and second != first  # the old object was deleted

    r = client.delete("/auth/me/avatar", headers=auth(uid))
    assert r.status_code == 200 and r.json()["has_avatar"] is False
    assert stored(local_storage) == []
    assert client.get("/auth/me/avatar", headers=auth(uid)).status_code == 404


def test_webp_is_accepted(client, world):
    assert put(client, world.uids["doctor"], WEBP, "x.webp", "image/webp").status_code == 200


@pytest.mark.parametrize("data,name,ctype", [
    (GIF, "a.gif", "image/gif"), (PDF, "a.pdf", "application/pdf"), (GIF, "renamed.png", "image/png"),
])
def test_non_images_are_415(client, world, local_storage, data, name, ctype):
    assert put(client, world.uids["admin"], data, name, ctype).status_code == 415
    assert stored(local_storage) == []


def test_oversize_is_413(client, world, local_storage):
    data = PNG + b"\x00" * (settings.max_avatar_bytes + 1 - len(PNG))
    assert put(client, world.uids["admin"], data).status_code == 413
    assert stored(local_storage) == []
    assert put(client, world.uids["admin"], data[:-1]).status_code == 200


def test_image_headers(client, world):
    put(client, world.uids["patient_a"])
    r = client.get("/auth/me/avatar", headers=auth(world.uids["patient_a"]))
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["cache-control"] == "private, no-store"


def test_me_reports_has_avatar(client, world):
    uid = world.uids["receptionist"]
    assert client.get("/auth/me", headers=auth(uid)).json()["has_avatar"] is False
    put(client, uid)
    me = client.get("/auth/me", headers=auth(uid)).json()
    assert me["has_avatar"] is True and "avatar_path" not in me


@pytest.mark.parametrize("role", ["user", "patient_b", "receptionist", "doctor", "pharmacist", "accountant"])
def test_others_cannot_fetch_someone_elses_picture(client, world, role):
    put(client, world.uids["patient_a"])
    r = client.get(f"/auth/users/{world.uids['patient_a']}/avatar", headers=auth(world.uids[role]))
    assert r.status_code == 403
    # /auth/me/avatar always means the caller's own picture.
    own = client.get("/auth/me/avatar", headers=auth(world.uids[role]))
    assert own.status_code == 404


def test_admin_can_fetch_any_picture(client, world):
    put(client, world.uids["patient_a"])
    r = client.get(f"/auth/users/{world.uids['patient_a']}/avatar", headers=auth(world.uids["admin"]))
    assert r.status_code == 200 and r.content == PNG
    assert r.headers["cache-control"] == "private, no-store"
    assert client.get(f"/auth/users/{world.uids['patient_b']}/avatar",
                      headers=auth(world.uids["admin"])).status_code == 404
    assert client.get("/auth/users/NOPE/avatar", headers=auth(world.uids["admin"])).status_code == 404


def test_admin_user_list_shows_has_avatar_only(client, world):
    put(client, world.uids["doctor"])
    rows = {u["firebase_uid"]: u for u in client.get("/auth/users", headers=auth(world.uids["admin"])).json()}
    assert rows[world.uids["doctor"]]["has_avatar"] is True
    assert rows[world.uids["pharmacist"]]["has_avatar"] is False
    assert all("avatar_path" not in u for u in rows.values())


def test_unauthenticated_is_401(client):
    assert client.put("/auth/me/avatar", files={"file": ("a.png", PNG, "image/png")}).status_code == 401
    assert client.get("/auth/me/avatar").status_code == 401
    assert client.delete("/auth/me/avatar").status_code == 401


def test_failed_save_removes_the_new_object(client, db, world, local_storage, monkeypatch):
    from sqlalchemy.orm import Session

    monkeypatch.setattr(Session, "commit", lambda self: (_ for _ in ()).throw(RuntimeError("boom")))
    assert put(client, world.uids["admin"]).status_code == 500
    assert stored(local_storage) == []
    monkeypatch.undo()
    db.expire_all()
    assert db.get(UserProfile, world.uids["admin"]).avatar_path is None
