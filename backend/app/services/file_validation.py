"""
Upload checks, made before anything is stored. The type is decided by the
file's first bytes; the client's file name and Content-Type are ignored.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from fastapi import HTTPException, UploadFile, status


@dataclass(frozen=True)
class FileKind:
    ext: str
    content_type: str
    label: str


PDF = FileKind("pdf", "application/pdf", "PDF")
JPEG = FileKind("jpg", "image/jpeg", "JPEG")
PNG = FileKind("png", "image/png", "PNG")
WEBP = FileKind("webp", "image/webp", "WEBP")

DOCUMENT_KINDS = (PDF, JPEG, PNG, WEBP)
IMAGE_KINDS = (JPEG, PNG, WEBP)


def sniff(data: bytes) -> FileKind | None:
    if data.startswith(b"%PDF-"):
        return PDF
    if data.startswith(b"\xff\xd8\xff"):
        return JPEG
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return PNG
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return WEBP
    return None


async def read_upload(file: UploadFile, max_bytes: int, allowed: tuple[FileKind, ...]) -> tuple[bytes, FileKind]:
    """Read at most max_bytes + 1 bytes; 413 if larger, 415 unless the content is an allowed type."""
    data = await file.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"The file is larger than {max_bytes // (1024 * 1024)} MB.",
        )
    if not data:
        raise HTTPException(status_code=422, detail="The file is empty.")
    kind = sniff(data)
    if kind not in allowed:
        names = ", ".join(k.label for k in allowed)
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"This file type is not accepted. Upload a {names} file.",
        )
    return data, kind


_UNSAFE = re.compile(r"[^\w .()\-]+")


def display_name(raw: str | None, kind: FileKind) -> str:
    """A safe name to show and offer on download. Never used as a storage path."""
    name = unicodedata.normalize("NFKC", raw or "")
    name = name.replace("\\", "/").rsplit("/", 1)[-1]  # drop any directory part
    name = _UNSAFE.sub("_", name).strip(" ._")
    stem = name.rsplit(".", 1)[0] if "." in name else name
    stem = stem[: 200 - len(kind.ext) - 1] or "file"
    return f"{stem}.{kind.ext}"
