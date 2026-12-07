"""Files patients attach to their appointments: validation, storage and who may see them."""
import pytest
from sqlalchemy import func, select

from app.core.config import settings
from app.models import AppointmentAttachment
from tests.factories import auth, future_weekday

PDF = b"%PDF-1.7\n%synthetic test document\n"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64
WEBP = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"\x00" * 64
EXE = b"MZ\x90\x00" + b"\x00" * 64


@pytest.fixture
def appt(client, world):
    r = client.post("/appointments/book", headers=auth(world.uids["patient_a"]), json={
        "doctor_id": world.ids["doctor"], "appointment_date": future_weekday(7).isoformat(),
        "appointment_time": "10:00"})
    assert r.status_code == 201, r.text
    return r.json()["appointment_id"]


def upload(client, uid, appointment_id, data=PDF, name="report.pdf", content_type="application/pdf"):
    return client.post(f"/appointments/{appointment_id}/attachments", headers=auth(uid),
                       files={"file": (name, data, content_type)})


def stored_files(root):
    return sorted(p for p in root.rglob("*") if p.is_file() and not p.name.endswith(".type"))


# ── Upload ────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("data,name,ctype", [
    (PDF, "report.pdf", "application/pdf"), (PNG, "scan.png", "image/png"),
    (JPEG, "photo.jpg", "image/jpeg"), (WEBP, "x.webp", "image/webp"),
])
def test_patient_uploads_accepted_types(client, world, appt, local_storage, data, name, ctype):
    r = upload(client, world.uids["patient_a"], appt, data, name, ctype)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["content_type"] == ctype and body["size_bytes"] == len(data) and body["original_name"] == name
    assert "storage_path" not in body
    assert len(stored_files(local_storage)) == 1


def test_type_comes_from_content_not_name_or_header(client, world, appt):
    r = upload(client, world.uids["patient_a"], appt, PNG, "notes.pdf", "application/pdf")
    assert r.status_code == 201
    assert r.json()["content_type"] == "image/png" and r.json()["original_name"] == "notes.png"


def test_exe_renamed_pdf_is_415_and_nothing_stored(client, db, world, appt, local_storage):
    r = upload(client, world.uids["patient_a"], appt, EXE, "report.pdf", "application/pdf")
    assert r.status_code == 415
    assert stored_files(local_storage) == []
    assert db.scalar(select(func.count()).select_from(AppointmentAttachment)) == 0


def test_oversize_is_413_and_nothing_stored(client, world, appt, local_storage):
    data = PDF + b"0" * (settings.max_upload_bytes + 1 - len(PDF))
    assert len(data) == settings.max_upload_bytes + 1
    assert upload(client, world.uids["patient_a"], appt, data).status_code == 413
    assert stored_files(local_storage) == []
    exact = data[:-1]
    assert upload(client, world.uids["patient_a"], appt, exact).status_code == 201


def test_empty_file_is_rejected(client, world, appt):
    assert upload(client, world.uids["patient_a"], appt, b"").status_code == 422


def test_sixth_file_is_409(client, world, appt):
    for _ in range(5):
        assert upload(client, world.uids["patient_a"], appt).status_code == 201
    r = upload(client, world.uids["patient_a"], appt)
    assert r.status_code == 409 and "at most 5" in r.json()["detail"]


def test_cancelled_or_past_appointment_upload_is_409(client, world, appt):
    client.post(f"/appointments/{appt}/cancel", headers=auth(world.uids["patient_a"]))
    assert upload(client, world.uids["patient_a"], appt).status_code == 409
    # appt_a is completed.
    assert upload(client, world.uids["patient_a"], world.ids["appt_a"]).status_code == 409


@pytest.mark.parametrize("name", ["../../etc/passwd.pdf", "..\\..\\win.pdf", "/abs/path/x.pdf",
                                  "a\x00b.pdf", "<script>.pdf", "x" * 400 + ".pdf"])
def test_client_filename_never_reaches_the_storage_path(client, db, world, appt, local_storage, name):
    r = upload(client, world.uids["patient_a"], appt, PDF, name)
    assert r.status_code == 201, r.text
    row = db.get(AppointmentAttachment, r.json()["attachment_id"])
    assert row.storage_path.startswith(f"attachments/{appt}/") and ".." not in row.storage_path
    assert "/" not in row.original_name and "\\" not in row.original_name and len(row.original_name) <= 200
    files = stored_files(local_storage)
    assert len(files) == 1 and files[0].is_relative_to(local_storage)


@pytest.mark.parametrize("role", ["patient_b", "patient_u", "doctor", "admin", "receptionist", "accountant",
                                  "pharmacist", "user"])
def test_only_the_owning_patient_may_upload(client, world, appt, role):
    assert upload(client, world.uids[role], appt).status_code in (403, 404)


def test_unauthenticated_is_401(client, world, appt):
    assert client.post(f"/appointments/{appt}/attachments", files={"file": ("a.pdf", PDF)}).status_code == 401
    assert client.get(f"/appointments/{appt}/attachments").status_code == 401
    assert client.get("/attachments/1/download").status_code == 401


def test_db_failure_after_storing_removes_the_object(client, world, appt, local_storage, monkeypatch):
    from sqlalchemy.orm import Session

    def boom(self):
        raise RuntimeError("simulated commit failure")

    monkeypatch.setattr(Session, "commit", boom)
    r = upload(client, world.uids["patient_a"], appt)
    assert r.status_code == 500
    assert stored_files(local_storage) == []


# ── List and download ─────────────────────────────────────────────────────────

@pytest.mark.parametrize("role,allowed", [
    ("patient_a", True), ("doctor", True), ("admin", True),
    ("patient_b", False), ("patient_u", False), ("doctor2", False), ("doctor_unlinked", False),
    ("receptionist", False), ("accountant", False), ("pharmacist", False), ("user", False),
])
def test_who_may_list_and_download(client, world, appt, role, allowed):
    aid = upload(client, world.uids["patient_a"], appt, PDF, "lab results.pdf").json()["attachment_id"]
    listed = client.get(f"/appointments/{appt}/attachments", headers=auth(world.uids[role]))
    got = client.get(f"/attachments/{aid}/download", headers=auth(world.uids[role]))
    if allowed:
        assert listed.status_code == 200 and [a["attachment_id"] for a in listed.json()] == [aid]
        assert got.status_code == 200 and got.content == PDF
    else:
        assert listed.status_code == 404 and got.status_code == 404


def test_download_headers(client, world, appt):
    aid = upload(client, world.uids["patient_a"], appt, PDF, "lab results.pdf").json()["attachment_id"]
    r = client.get(f"/attachments/{aid}/download", headers=auth(world.uids["doctor"]))
    assert r.headers["content-type"] == "application/pdf"
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["cache-control"] == "private, no-store"
    assert r.headers["content-disposition"].startswith('attachment; filename="lab results.pdf"')


@pytest.mark.parametrize("role,allowed", [
    ("patient_a", True), ("doctor", True), ("admin", True),
    ("patient_b", False), ("doctor2", False), ("doctor_unlinked", False), ("receptionist", False),
])
def test_inline_view_has_the_same_access_rules(client, world, appt, role, allowed):
    aid = upload(client, world.uids["patient_a"], appt, PNG, "scan.png", "image/png").json()["attachment_id"]
    r = client.get(f"/attachments/{aid}/download?inline=1", headers=auth(world.uids[role]))
    if not allowed:
        assert r.status_code == 404
        return
    assert r.status_code == 200 and r.content == PNG
    assert r.headers["content-type"] == "image/png"
    assert r.headers["content-disposition"].startswith('inline; filename="scan.png"')
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["cache-control"] == "private, no-store"


def test_inline_flag_is_the_only_difference(client, world, appt):
    aid = upload(client, world.uids["patient_a"], appt, PDF, "lab.pdf").json()["attachment_id"]
    h = auth(world.uids["patient_a"])
    assert client.get(f"/attachments/{aid}/download?inline=0", headers=h).headers[
        "content-disposition"].startswith("attachment;")
    assert client.get(f"/attachments/{aid}/download?inline=1", headers=h).headers[
        "content-disposition"].startswith("inline;")
    assert client.get(f"/attachments/{aid}/download?inline=1").status_code == 401


def test_unicode_name_is_safe_in_the_header(client, world, appt):
    aid = upload(client, world.uids["patient_a"], appt, PDF, "রিপোর্ট.pdf").json()["attachment_id"]
    r = client.get(f"/attachments/{aid}/download", headers=auth(world.uids["patient_a"]))
    assert r.status_code == 200 and "filename*=UTF-8''" in r.headers["content-disposition"]


def test_unknown_ids_are_404(client, world):
    h = auth(world.uids["admin"])
    assert client.get("/appointments/999999/attachments", headers=h).status_code == 404
    assert client.get("/attachments/999999/download", headers=h).status_code == 404
    assert client.delete("/attachments/999999", headers=h).status_code == 404


def test_missing_stored_object_is_404(client, world, appt, local_storage):
    aid = upload(client, world.uids["patient_a"], appt).json()["attachment_id"]
    for f in local_storage.rglob("*"):
        if f.is_file():
            f.unlink()
    assert client.get(f"/attachments/{aid}/download", headers=auth(world.uids["patient_a"])).status_code == 404


# ── Delete ────────────────────────────────────────────────────────────────────

def test_owner_deletes_while_upcoming(client, world, appt, local_storage):
    aid = upload(client, world.uids["patient_a"], appt).json()["attachment_id"]
    assert client.delete(f"/attachments/{aid}", headers=auth(world.uids["patient_a"])).status_code == 204
    assert stored_files(local_storage) == []
    assert client.get(f"/appointments/{appt}/attachments", headers=auth(world.uids["patient_a"])).json() == []


def test_owner_cannot_delete_after_cancellation_but_admin_can(client, world, appt, local_storage):
    aid = upload(client, world.uids["patient_a"], appt).json()["attachment_id"]
    client.post(f"/appointments/{appt}/cancel", headers=auth(world.uids["patient_a"]))
    assert client.delete(f"/attachments/{aid}", headers=auth(world.uids["patient_a"])).status_code == 409
    assert client.delete(f"/attachments/{aid}", headers=auth(world.uids["admin"])).status_code == 204
    assert stored_files(local_storage) == []


@pytest.mark.parametrize("role,code", [
    ("doctor", 403), ("patient_b", 404), ("doctor2", 404), ("receptionist", 404), ("accountant", 404),
    ("pharmacist", 404),
])
def test_others_cannot_delete(client, world, appt, local_storage, role, code):
    aid = upload(client, world.uids["patient_a"], appt).json()["attachment_id"]
    assert client.delete(f"/attachments/{aid}", headers=auth(world.uids[role])).status_code == code
    assert len(stored_files(local_storage)) == 1


def test_deleting_the_appointment_removes_its_files(client, world, appt, local_storage):
    upload(client, world.uids["patient_a"], appt)
    assert client.delete(f"/appointments/{appt}", headers=auth(world.uids["admin"])).status_code == 204
    assert stored_files(local_storage) == []


# ── Storage layer ─────────────────────────────────────────────────────────────

@pytest.mark.parametrize("path", ["../x/0123456789abcdef0123456789abcdef.pdf", "attachments/../../etc.pdf",
                                  "/etc/passwd", "attachments/1/evil.pdf", "attachments/1/" + "a" * 32])
def test_local_storage_rejects_unsafe_paths(local_storage, path):
    from app.services.storage import LocalStorage

    with pytest.raises(ValueError):
        LocalStorage(local_storage).put(path, b"x", "application/pdf")


def test_vercel_blob_backend_uses_private_access(monkeypatch):
    """The production backend calls the SDK with private access; no network in tests."""
    from vercel.blob import sync as blob

    from app.services.storage import VercelBlobStorage

    calls = []
    monkeypatch.setattr(blob, "put_blob", lambda path, data, **kw: calls.append(("put", path, kw)))
    monkeypatch.setattr(blob, "delete_blob", lambda path, **kw: calls.append(("delete", path)))
    path = "attachments/1/" + "0" * 32 + ".pdf"
    VercelBlobStorage().put(path, PDF, "application/pdf")
    VercelBlobStorage().delete(path)
    assert calls[0] == ("put", path, {"access": "private", "content_type": "application/pdf",
                                      "add_random_suffix": False, "allow_overwrite": False})
    assert calls[1] == ("delete", path)
