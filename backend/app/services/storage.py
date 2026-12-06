"""
File storage for uploads (appointment attachments, profile pictures).

Objects are addressed by a server-generated path such as
"attachments/12/<uuid4>.pdf"; client-supplied names never reach a path.

  LocalStorage       development and tests: files under settings.local_storage_dir.
  VercelBlobStorage  production: a PRIVATE Vercel Blob store. Credentials (OIDC +
                     BLOB_STORE_ID on Vercel, or BLOB_READ_WRITE_TOKEN) are read by
                     the SDK from the environment and are never logged here.

Missing objects raise FileNotFoundError from get().
"""
from __future__ import annotations

import re
from pathlib import Path
from typing import Protocol

from app.core.config import settings

# Server-generated paths only: lower-case folders, then a file name with an extension.
_SAFE_PATH = re.compile(r"[a-z]+(/[0-9]+)?/[0-9a-f]{32}\.[a-z0-9]{2,5}")


def _check_path(path: str) -> str:
    if not _SAFE_PATH.fullmatch(path):
        raise ValueError("Invalid storage path.")
    return path


class Storage(Protocol):
    def put(self, path: str, data: bytes, content_type: str) -> None: ...
    def get(self, path: str) -> tuple[bytes, str]: ...
    def delete(self, path: str) -> None: ...


class LocalStorage:
    """Files on local disk. The content type is kept in a sidecar file."""

    def __init__(self, root: Path):
        self.root = Path(root).resolve()

    def _file(self, path: str) -> Path:
        target = (self.root / _check_path(path)).resolve()
        if not target.is_relative_to(self.root):
            raise ValueError("Invalid storage path.")
        return target

    def put(self, path: str, data: bytes, content_type: str) -> None:
        target = self._file(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        target.with_name(target.name + ".type").write_text(content_type)

    def get(self, path: str) -> tuple[bytes, str]:
        target = self._file(path)
        if not target.is_file():
            raise FileNotFoundError(path)
        type_file = target.with_name(target.name + ".type")
        content_type = type_file.read_text() if type_file.is_file() else "application/octet-stream"
        return target.read_bytes(), content_type

    def delete(self, path: str) -> None:
        target = self._file(path)
        target.unlink(missing_ok=True)
        target.with_name(target.name + ".type").unlink(missing_ok=True)


class VercelBlobStorage:
    """A private Vercel Blob store (vercel-blob >= 0.5.0)."""

    def put(self, path: str, data: bytes, content_type: str) -> None:
        from vercel.blob import sync as blob

        blob.put_blob(_check_path(path), data, access="private", content_type=content_type,
                      add_random_suffix=False, allow_overwrite=False)

    def get(self, path: str) -> tuple[bytes, str]:
        from vercel.blob import sync as blob

        # BlobNotFoundError is a FileNotFoundError.
        result = blob.get_blob(_check_path(path), access="private")
        return result.body, result.metadata.content_type or "application/octet-stream"

    def delete(self, path: str) -> None:
        from vercel.blob import sync as blob

        blob.delete_blob(_check_path(path))  # a missing object is not an error


def get_storage() -> Storage:
    if settings.storage_backend == "vercel_blob":
        return VercelBlobStorage()
    return LocalStorage(settings.local_storage_dir)
