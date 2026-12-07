from uuid import UUID
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.models import AuditLog


async def log_audit_event(
    db: AsyncSession,
    actor_id: UUID | None,
    action: str,
    entity_name: str,
    entity_id: UUID,
    details: dict | None = None
) -> None:
    audit_record = AuditLog(
        user_id=actor_id,
        action=action,
        entity_name=entity_name,
        entity_id=entity_id,
        details=details or {}
    )
    db.add(audit_record)

