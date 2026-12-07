from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.common import PositiveId, RequestModel, UpdateModel
from app.schemas.prescription_item import MAX_ITEMS_PER_REQUEST, PrescriptionItemLine, unique_medicines


class PrescriptionCreate(RequestModel):
    record_id: PositiveId
    instructions: str | None = Field(default=None, max_length=2000)
    # Optional medicines, saved in the same transaction as the prescription.
    items: list[PrescriptionItemLine] = Field(default_factory=list, max_length=MAX_ITEMS_PER_REQUEST)

    _unique = field_validator("items")(unique_medicines)


class PrescriptionUpdate(UpdateModel):
    instructions: str | None = Field(default=None, max_length=2000)


class PrescriptionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    prescription_id: int
    record_id: int
    prescription_date: datetime
    instructions: str | None
    patient_id: int | None = None
    patient_name: str | None = None
    item_count: int | None = None
