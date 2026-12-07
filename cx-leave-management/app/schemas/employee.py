from datetime import date
from uuid import UUID
from pydantic import BaseModel, ConfigDict, EmailStr, field_validator
from app.core.security import validate_password_strength
from app.models.enums import UserRole


class EmployeeCreate(BaseModel):
    email: EmailStr
    password: str
    first_name: str
    last_name: str
    employee_code: str
    hire_date: date
    role: UserRole = UserRole.CALL_CENTER
    team_id: UUID | None = None
    supervisor_id: UUID | None = None
    external_user_id: str | None = None
    external_employee_id: str | None = None

    @field_validator("password")
    @classmethod
    def check_password_strength(cls, value: str) -> str:
        return validate_password_strength(value)


class EmployeeUpdate(BaseModel):
    email: EmailStr | None = None
    first_name: str | None = None
    last_name: str | None = None
    hire_date: date | None = None
    role: UserRole | None = None
    team_id: UUID | None = None
    supervisor_id: UUID | None = None


class EmployeeResponse(BaseModel):
    id: UUID
    user_id: UUID
    employee_code: str
    first_name: str
    last_name: str
    hire_date: date
    team_id: UUID | None = None
    supervisor_id: UUID | None = None
    email: str | None = None
    role: UserRole | None = None
    is_active: bool | None = None

    model_config = ConfigDict(from_attributes=True)

