from uuid import UUID
from pydantic import BaseModel
from app.models.enums import ApprovalStatus


class ApprovalActionRequest(BaseModel):
    status: ApprovalStatus
    comments: str | None = None
    override_capacity: bool = False
    override_justification: str | None = None

