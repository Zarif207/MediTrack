from collections import Counter
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.common import PositiveId, RequestModel, UpdateModel


class PrescriptionItemCreate(RequestModel):
    prescription_id: PositiveId
    medicine_id: PositiveId
    dosage: str = Field(min_length=1, max_length=50)
    frequency: str = Field(min_length=1, max_length=100)
    duration: str = Field(min_length=1, max_length=50)
    quantity: int = Field(gt=0, le=10_000)


class PrescriptionItemUpdate(UpdateModel):
    NON_NULLABLE = ("dosage", "frequency", "duration", "quantity")

    dosage: str | None = Field(default=None, min_length=1, max_length=50)
    frequency: str | None = Field(default=None, min_length=1, max_length=100)
    duration: str | None = Field(default=None, min_length=1, max_length=50)
    quantity: int | None = Field(default=None, gt=0, le=10_000)


class PrescriptionItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    prescription_item_id: int
    prescription_id: int
    medicine_id: int
    dosage: str
    frequency: str
    duration: str
    quantity: int
    medicine_name: str | None = None
    medicine_strength: str | None = None
    medicine_form: str | None = None
    patient_name: str | None = None
    prescription_date: datetime | None = None


# ── Several medicines at once ─────────────────────────────────────────────────

MAX_ITEMS_PER_REQUEST = 20


class PrescriptionItemLine(RequestModel):
    """One medicine line; same limits as PrescriptionItemCreate, without prescription_id."""

    medicine_id: PositiveId
    dosage: str = Field(min_length=1, max_length=50)
    frequency: str = Field(min_length=1, max_length=100)
    duration: str = Field(min_length=1, max_length=50)
    quantity: int = Field(gt=0, le=10_000)


def unique_medicines(lines: list[PrescriptionItemLine]) -> list[PrescriptionItemLine]:
    """Reject a request that lists the same medicine twice."""
    repeated = sorted(m for m, n in Counter(line.medicine_id for line in lines).items() if n > 1)
    if repeated:
        ids = ", ".join(f"#{m}" for m in repeated)
        raise ValueError(f"Each medicine can be listed only once (repeated: medicine {ids}).")
    return lines


class PrescriptionItemBulkCreate(RequestModel):
    prescription_id: PositiveId
    items: list[PrescriptionItemLine] = Field(min_length=1, max_length=MAX_ITEMS_PER_REQUEST)

    _unique = field_validator("items")(unique_medicines)
