import re
from datetime import date, datetime
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    EmailStr,
    Field,
    field_validator,
    model_validator,
)

from app.schemas.common import Phone, RequestModel, UpdateModel

BloodGroup = Literal["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]

# ── Identity documents ────────────────────────────────────────────────────────
# Age 18 or over: NID required (10, 13 or 17 digits); birth certificate optional.
# Under 18: birth certificate number required (17 digits); no NID.
# Ages are counted in Bangladesh time: the servers run in UTC.

DHAKA = ZoneInfo("Asia/Dhaka")
ADULT_AGE = 18


def dhaka_today() -> date:
    return datetime.now(DHAKA).date()


def age_on(dob: date, today: date) -> int:
    """Completed years on `today`; a birthday counts from that day."""
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


def identity_problem(dob: date, nid: str | None, birth_certificate_no: str | None) -> str | None:
    """The reason these values break the identity rule, or None when they satisfy it."""
    if age_on(dob, dhaka_today()) >= ADULT_AGE:
        if not nid:
            return "NID is required for patients aged 18 or over."
    else:
        if nid:
            return "Patients under 18 cannot have an NID; record their birth certificate number instead."
        if not birth_certificate_no:
            return "Birth certificate number is required for patients under 18."
    return None


def check_identity(dob: date, nid: str | None, birth_certificate_no: str | None) -> None:
    problem = identity_problem(dob, nid, birth_certificate_no)
    if problem:
        raise ValueError(problem)


def _blank_to_none(value):
    if isinstance(value, str):
        return value.strip() or None
    return value


def _digits(pattern: str, message: str):
    regex = re.compile(pattern)

    def check(value: str | None) -> str | None:
        if value is not None and not regex.fullmatch(value):
            raise ValueError(message)
        return value

    return check


NID = Annotated[
    str | None,
    BeforeValidator(_blank_to_none),
    AfterValidator(_digits(r"[0-9]{10}|[0-9]{13}|[0-9]{17}", "NID must be 10, 13 or 17 digits (numbers only).")),
]
BirthCertificate = Annotated[
    str | None,
    BeforeValidator(_blank_to_none),
    AfterValidator(_digits(r"[0-9]{17}", "Birth certificate number must be exactly 17 digits (numbers only).")),
]


def _check_dob(value: date | None) -> date | None:
    if value is None:
        return value
    if value > date.today():
        raise ValueError("Date of birth cannot be in the future.")
    if value.year < 1900:
        raise ValueError("Date of birth must be after 1900.")
    return value


class _PatientFields(RequestModel):
    """Fields and rules shared by staff registration and patient self-registration."""

    first_name: str = Field(min_length=1, max_length=50)
    last_name: str = Field(min_length=1, max_length=50)
    date_of_birth: date
    gender: str = Field(min_length=1, max_length=20)
    phone: Phone
    address: str | None = Field(default=None, max_length=500)
    blood_group: BloodGroup
    emergency_contact: Phone | None = None
    nid: NID = None
    birth_certificate_no: BirthCertificate = None

    _dob = field_validator("date_of_birth")(_check_dob)

    @model_validator(mode="after")
    def _identity_document(self):
        check_identity(self.date_of_birth, self.nid, self.birth_certificate_no)
        return self


class PatientCreate(_PatientFields):
    email: EmailStr | None = Field(default=None, max_length=150)


class PatientSelfCreate(_PatientFields):
    """
    POST /patients/me. The email comes from the verified account, never the
    body; unknown fields (email, patient_id, firebase_uid, ...) are rejected.
    """

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class PatientSelfUpdate(UpdateModel):
    """
    PATCH /patients/me. Contact details can be changed freely. Blood group, NID
    and birth certificate can be filled in only while they are empty (checked
    in patient_service). Name and date of birth are changed by staff only, so
    they, like any unknown field, are rejected.
    """

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    NON_NULLABLE = ("phone", "blood_group")

    phone: Phone | None = None
    address: str | None = Field(default=None, max_length=500)
    emergency_contact: Phone | None = None
    blood_group: BloodGroup | None = None
    nid: NID = None
    birth_certificate_no: BirthCertificate = None


class PatientUpdate(UpdateModel):
    # blood_group is nullable in the database for patients registered before it
    # was required, but once set it cannot be cleared.
    NON_NULLABLE = ("first_name", "last_name", "date_of_birth", "gender", "phone", "blood_group")

    first_name: str | None = Field(default=None, min_length=1, max_length=50)
    last_name: str | None = Field(default=None, min_length=1, max_length=50)
    date_of_birth: date | None = None
    gender: str | None = Field(default=None, min_length=1, max_length=20)
    phone: Phone | None = None
    email: EmailStr | None = Field(default=None, max_length=150)
    address: str | None = Field(default=None, max_length=500)
    blood_group: BloodGroup | None = None
    emergency_contact: Phone | None = None
    # Checked against the stored values in patient_service.update_patient.
    nid: NID = None
    birth_certificate_no: BirthCertificate = None

    _dob = field_validator("date_of_birth")(_check_dob)


class PatientResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    patient_id: int
    first_name: str
    last_name: str
    date_of_birth: date
    gender: str
    phone: str
    email: str | None
    address: str | None
    blood_group: str | None
    emergency_contact: str | None
    registered_at: datetime
    # None for roles without patients:identity (see routes/patients.py).
    nid: str | None
    birth_certificate_no: str | None
    identity_complete: bool
