from datetime import datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.common import RequestModel, UpdateModel


class MedicineCreate(RequestModel):
    medicine_name: str = Field(min_length=1, max_length=150)
    generic_name: str = Field(min_length=1, max_length=150)
    dosage_form: str = Field(min_length=1, max_length=50)
    strength: str = Field(min_length=1, max_length=50)
    manufacturer: str = Field(min_length=1, max_length=150)
    unit_price: Decimal = Field(ge=0, max_digits=10, decimal_places=2)
    stock_quantity: int = Field(ge=0, le=1_000_000, description="Initial stock (recorded as an 'initial' movement)")


class MedicineUpdate(UpdateModel):
    """Details only. Stock changes go through POST /medicines/{id}/stock or prescriptions."""

    @model_validator(mode="before")
    @classmethod
    def _no_stock(cls, data):
        if isinstance(data, dict) and "stock_quantity" in data:
            raise ValueError("Stock cannot be set here. Use Restock or Adjust (POST /medicines/{id}/stock).")
        return data

    NON_NULLABLE = (
        "medicine_name", "generic_name", "dosage_form", "strength",
        "manufacturer", "unit_price",
    )

    medicine_name: str | None = Field(default=None, min_length=1, max_length=150)
    generic_name: str | None = Field(default=None, min_length=1, max_length=150)
    dosage_form: str | None = Field(default=None, min_length=1, max_length=50)
    strength: str | None = Field(default=None, min_length=1, max_length=50)
    manufacturer: str | None = Field(default=None, min_length=1, max_length=150)
    unit_price: Decimal | None = Field(
        default=None, ge=0, max_digits=10, decimal_places=2
    )


class MedicineResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    medicine_id: int
    medicine_name: str
    generic_name: str
    dosage_form: str
    strength: str
    manufacturer: str
    unit_price: Decimal
    stock_quantity: int
    is_low_stock: bool


class StockChangeRequest(RequestModel):
    """Restock (adds units) or adjustment (a correction either way; stock still cannot go below 0)."""

    model_config = ConfigDict(extra="forbid")

    change: int = Field(ge=-1_000_000, le=1_000_000)
    reason: Literal["restock", "adjustment"]
    note: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def _valid_change(self):
        if self.change == 0:
            raise ValueError("change must not be 0.")
        if self.reason == "restock" and self.change < 0:
            raise ValueError("A restock must add units (change > 0). Use an adjustment to remove units.")
        return self


class StockMovementResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    movement_id: int
    medicine_id: int
    delta: int
    balance_after: int
    reason: str
    prescription_item_id: int | None
    actor_uid: str | None
    actor_name: str | None = None
    note: str | None
    created_at: datetime
