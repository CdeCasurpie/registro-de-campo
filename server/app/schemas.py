from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

TECHNICIAN_ALIAS_PATTERN = r"^[A-Z0-9][A-Z0-9_-]{0,31}$"

ErrorCode = Literal[
    "PDF_GENERATION_FAILED", "PDF_VIEW_FAILED", "LOCAL_SAVE_FAILED",
    "PHOTO_IMPORT_FAILED", "CATALOG_SYNC_FAILED", "AUDIT_SYNC_FAILED",
]


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PairRequest(Payload):
    code: str = Field(pattern=r"^(?:[0-9]{6}|[A-Za-z0-9_-]{24})$")
    expected_alias: str | None = Field(None, pattern=TECHNICIAN_ALIAS_PATTERN)


class Event(Payload):
    id: UUID
    occurred_at: int = Field(strict=True, ge=0, le=2_147_483_647)
    app_version: str = Field(pattern=r"^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(?:-[A-Za-z0-9.-]{1,10})?$")


class ReportSaved(Event):
    kind: Literal["report_saved"]
    report_id: UUID
    revision: int = Field(strict=True, ge=1, le=100_000)
    photo_count: int = Field(strict=True, ge=1, le=12)
    department_id: UUID | None = None
    contractor_id: UUID | None = None


class AppError(Event):
    kind: Literal["app_error"]
    error_code: ErrorCode


class AuditBatch(Payload):
    events: list[Annotated[ReportSaved | AppError, Field(discriminator="kind")]] = Field(
        min_length=1, max_length=50,
    )
