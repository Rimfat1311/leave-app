import re
import re
from uuid import UUID
from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from decimal import Decimal
from app.api.deps import get_current_employee, get_current_user
from app.core.database import for_update, get_db
from app.models.enums import ApplicationStatus, TransactionType, UserRole
from app.models.models import (
    DeferredLeaveLedger,
    Employee,
    LeaveApplication,
    LeaveBalance,
    LeaveBalanceTransaction,
    LeaveDocument,
    User,
)
from app.schemas.leave import (
    CalculateDaysRequest, CalculateDaysResponse,
    LeaveApplicationCreate, LeaveApplicationResponse
)
from app.services.audit_service import log_audit_event
from app.services.leave_service import (
    calculate_working_days,
    cancel_or_withdraw_application,
    submit_leave_application,
)
from app.services.storage_service import (
    load_document_bytes,
    read_and_validate_upload,
    save_document_bytes,
)

router = APIRouter(prefix="/leave-applications", tags=["Leave Applications"])


@router.post("/calculate-days", response_model=CalculateDaysResponse)
async def calculate_days_api(
    payload: CalculateDaysRequest,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(get_current_user)
):
    days = await calculate_working_days(db, payload.start_date, payload.end_date)
    return CalculateDaysResponse(
        start_date=payload.start_date,
        end_date=payload.end_date,
        business_days=days
    )


@router.post("", response_model=LeaveApplicationResponse, status_code=status.HTTP_201_CREATED)
async def submit_application(
    payload: LeaveApplicationCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    employee: Employee = Depends(get_current_employee)
):
    app = await submit_leave_application(
        db=db,
        employee=employee,
        leave_type_id=payload.leave_type_id,
        start_date=payload.start_date,
        end_date=payload.end_date,
        reason=payload.reason,
        current_user=current_user,
        is_deferred_leave=payload.is_deferred_leave,
        deferred_ledger_id=payload.deferred_ledger_id,
    )
    stmt = select(LeaveApplication).where(LeaveApplication.id == app.id).options(
        selectinload(LeaveApplication.approvals)
    )
    res = await db.execute(stmt)
    return res.scalar_one()


@router.get("/my-applications", response_model=list[LeaveApplicationResponse])
async def get_my_applications(
    db: AsyncSession = Depends(get_db),
    employee: Employee = Depends(get_current_employee)
):
    stmt = select(LeaveApplication).where(
        LeaveApplication.employee_id == employee.id
    ).options(
        selectinload(LeaveApplication.approvals)
    ).order_by(LeaveApplication.created_at.desc())
    res = await db.execute(stmt)
    return res.scalars().all()


@router.get("/{application_id}", response_model=LeaveApplicationResponse)
async def get_application_by_id(
    application_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    stmt = select(LeaveApplication).where(
        LeaveApplication.id == application_id
    ).options(
        selectinload(LeaveApplication.approvals),
        selectinload(LeaveApplication.employee)
    )
    res = await db.execute(stmt)
    app = res.scalar_one_or_none()

    if not app:
        raise HTTPException(status_code=404, detail="Leave application not found")

    is_owner = current_user.employee and current_user.employee.id == app.employee_id
    is_admin = current_user.role == UserRole.ADMIN
    is_supervisor = (
        current_user.employee
        and app.employee.supervisor_id == current_user.employee.id
    )

    if not (is_owner or is_admin or is_supervisor):
        raise HTTPException(status_code=403, detail="Access denied")

    return app


@router.post("/{application_id}/upload-document")
async def upload_document(
    application_id: UUID,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    employee: Employee = Depends(get_current_employee)
):
    app = await db.get(LeaveApplication, application_id)
    if not app or app.employee_id != employee.id:
        raise HTTPException(status_code=404, detail="Leave application not found")

    raw_name, safe_name, content = await read_and_validate_upload(file)
    mime_type = file.content_type or "application/octet-stream"
    stored_filename, storage_backend, storage_key, file_path = await save_document_bytes(
        application_id=application_id,
        safe_name=safe_name,
        content=content,
        mime_type=mime_type,
    )
    file_size = len(content)

    doc = LeaveDocument(
        application_id=app.id,
        original_name=raw_name,
        stored_filename=stored_filename,
        file_path=file_path,
        storage_backend=storage_backend,
        storage_key=storage_key,
        file_size=file_size,
        mime_type=mime_type,
    )
    db.add(doc)
    await db.commit()
    await db.refresh(doc)
    return {
        "id": str(doc.id),
        "message": "Document uploaded successfully",
        "filename": raw_name,
        "file_size": file_size,
    }


@router.get("/{application_id}/documents")
async def list_application_documents(
    application_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    stmt = select(LeaveApplication).where(LeaveApplication.id == application_id).options(
        selectinload(LeaveApplication.employee)
    )
    res = await db.execute(stmt)
    app = res.scalar_one_or_none()
    if not app:
        raise HTTPException(status_code=404, detail="Leave application not found")

    is_owner = current_user.employee and current_user.employee.id == app.employee_id
    is_admin = current_user.role == UserRole.ADMIN
    is_supervisor = current_user.employee and app.employee and app.employee.supervisor_id == current_user.employee.id
    if not (is_owner or is_admin or is_supervisor):
        raise HTTPException(status_code=403, detail="Access denied")

    doc_res = await db.execute(select(LeaveDocument).where(LeaveDocument.application_id == application_id))
    docs = doc_res.scalars().all()
    return [
        {
            "id": str(d.id),
            "original_name": d.original_name,
            "file_size": d.file_size,
            "mime_type": d.mime_type,
            "uploaded_at": d.uploaded_at,
        }
        for d in docs
    ]


@router.get("/documents/{document_id}/download")
async def download_application_document(
    document_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    doc = await db.get(LeaveDocument, document_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")

    stmt = select(LeaveApplication).where(LeaveApplication.id == doc.application_id).options(
        selectinload(LeaveApplication.employee)
    )
    res = await db.execute(stmt)
    app = res.scalar_one_or_none()
    if not app:
        raise HTTPException(status_code=404, detail="Leave application not found")

    is_owner = current_user.employee and current_user.employee.id == app.employee_id
    is_admin = current_user.role == UserRole.ADMIN
    is_supervisor = current_user.employee and app.employee and app.employee.supervisor_id == current_user.employee.id
    if not (is_owner or is_admin or is_supervisor):
        raise HTTPException(status_code=403, detail="Access denied")

    content = await load_document_bytes(doc)
    safe_download_name = re.sub(r'[\r\n"]', "", doc.original_name or "document")
    return Response(
        content=content,
        media_type=doc.mime_type or "application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_download_name}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.post("/{application_id}/cancel")
async def cancel_application(
    application_id: UUID,
    db: AsyncSession = Depends(get_db),
    employee: Employee = Depends(get_current_employee),
    user: User = Depends(get_current_user)
):
    await cancel_or_withdraw_application(
        db=db,
        application_id=application_id,
        employee=employee,
        user=user,
        target_status=ApplicationStatus.CANCELLED,
    )
    return {"message": "Leave application cancelled successfully"}


@router.post("/{application_id}/withdraw")
async def withdraw_application(
    application_id: UUID,
    db: AsyncSession = Depends(get_db),
    employee: Employee = Depends(get_current_employee),
    user: User = Depends(get_current_user),
):
    await cancel_or_withdraw_application(
        db=db,
        application_id=application_id,
        employee=employee,
        user=user,
        target_status=ApplicationStatus.WITHDRAWN,
    )
    return {"message": "Leave application withdrawn successfully"}

