from datetime import datetime

from pydantic import BaseModel, ConfigDict


class AttachmentResponse(BaseModel):
    """Metadata only; the storage path is never exposed."""

    model_config = ConfigDict(from_attributes=True)

    attachment_id: int
    appointment_id: int
    original_name: str
    content_type: str
    size_bytes: int
    created_at: datetime
