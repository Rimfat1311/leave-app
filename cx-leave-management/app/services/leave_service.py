import secrets
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from uuid import UUID
from fastapi import HTTPException, status
from sqlalchemy import and_, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from app.core.database import for_update
from app.models.enums import (
    ApplicationStatus, ApprovalStage, ApprovalStatus, DeferredLedgerStatus, TransactionType, UserRole
)
from app.models.models import (
    DeferredLeaveLedger, Employee, LeaveApplication, LeaveApproval, LeaveBalance,
    LeaveBalanceTransaction, LeaveType, PublicHoliday, User
)
from app.services.audit_service import log_audit_event


async def calculate_working_days(db: AsyncSession, start_date: date, end_date: date) -> Decimal:
    """Calculates days excluding Saturdays, Sundays, and recorded Public Holidays."""
    if start_date > end_date:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Start date cannot be after end date"
        )

    stmt = select(PublicHoliday.holiday_date).where(
        PublicHoliday.holiday_date.between(start_date, end_date),
        PublicHoliday.is_published.is_(True)
    )
    result = await db.execute(stmt)
    holiday_set = {row[0] for row in result.fetchall()}

    total_days = Decimal("0.0")
    curr = start_date
    one_day = timedelta(days=1)

    while curr <= end_date:
        # 5 is Saturday, 6 is Sunday
        if curr.weekday() < 5 and curr not in holiday_set:
            total_days += Decimal("1.0")
        curr += one_day

    return total_days


async def check_overlapping_leave(
    db: AsyncSession,
    employee_id: UUID,
    start_date: date,
    end_date: date,
    exclude_application_id: UUID | None = None
) -> None:
    """Ensures employee has no conflicting leave overlapping this date range."""
    blocking_statuses = [
        ApplicationStatus.SUBMITTED,
        ApplicationStatus.SUPERVISOR_APPROVED,
        ApplicationStatus.ADMIN_APPROVED
    ]
    query = select(LeaveApplication).where(
        LeaveApplication.employee_id == employee_id,
        LeaveApplication.status.in_(blocking_statuses),
        or_(
            and_(LeaveApplication.start_date <= start_date, LeaveApplication.end_date >= start_date),
            and_(LeaveApplication.start_date <= end_date, LeaveApplication.end_date >= end_date),
            and_(LeaveApplication.start_date >= start_date, LeaveApplication.end_date <= end_date)
        )
    )
    if exclude_application_id:
        query = query.where(LeaveApplication.id != exclude_application_id)

    result = await db.execute(query)
    overlapping = result.scalars().first()
    if overlapping:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Overlapping leave request found: {overlapping.application_number} from {overlapping.start_date} to {overlapping.end_date}"
        )


async def submit_leave_application(
    db: AsyncSession,
    employee: Employee,
    leave_type_id: UUID,
    start_date: date,
    end_date: date,
    reason: str,
    current_user: User,
    is_deferred_leave: bool = False,
    deferred_ledger_id: UUID | None = None,
) -> LeaveApplication:
    # 1. Fetch Leave Type
    leave_type = await db.get(LeaveType, leave_type_id)
    if not leave_type or not leave_type.is_active:
        raise HTTPException(status_code=404, detail="Leave type not found or inactive")

    # 2. Calculate actual business days
    working_days = await calculate_working_days(db, start_date, end_date)
    if working_days <= Decimal("0"):
        raise HTTPException(
            status_code=400,
            detail="The selected date range contains no working days (all weekends or public holidays)"
        )

    # 3. Lock Employee row to serialize concurrent submissions from the same employee, then check overlaps
    await db.execute(for_update(select(Employee).where(Employee.id == employee.id), db))
    await check_overlapping_leave(db, employee.id, start_date, end_date)

    # 4. Check & Lock Balance (ordinary LeaveBalance OR separate DeferredLeaveLedger)
    target_year = start_date.year
    balance = None
    deferred_ledger = None

    if is_deferred_leave:
        if not deferred_ledger_id:
            raise HTTPException(status_code=400, detail="deferred_ledger_id is required when applying for deferred leave.")
        from app.services.quarterly_leave_service import get_quarter_bounds
        ledger_stmt = for_update(
            select(DeferredLeaveLedger).where(
                DeferredLeaveLedger.id == deferred_ledger_id,
                DeferredLeaveLedger.employee_id == employee.id,
            ),
            db,
        )
        deferred_ledger = (await db.execute(ledger_stmt)).scalar_one_or_none()
        if not deferred_ledger:
            raise HTTPException(status_code=404, detail="Approved deferred leave balance not found.")
        if deferred_ledger.status != DeferredLedgerStatus.ACTIVE:
            raise HTTPException(
                status_code=400,
                detail=f"Deferred leave balance is {deferred_ledger.status.value} and cannot be used.",
            )
        valid_start, valid_end = get_quarter_bounds(deferred_ledger.valid_year, deferred_ledger.valid_quarter)
        if start_date < valid_start or end_date > valid_end:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Deferred days from Q{deferred_ledger.source_quarter} {deferred_ledger.source_year} "
                    f"can only be used in Q{deferred_ledger.valid_quarter} {deferred_ledger.valid_year} "
                    f"({valid_start} to {valid_end})."
                ),
            )
        if deferred_ledger.remaining_days < float(working_days):
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Insufficient deferred leave balance. Requested: {working_days}, "
                    f"Available: {deferred_ledger.remaining_days}"
                ),
            )
        deferred_ledger.pending_days = Decimal(str(deferred_ledger.pending_days or 0)) + Decimal(str(working_days))
    else:
        balance_stmt = select(LeaveBalance).where(
            LeaveBalance.employee_id == employee.id,
            LeaveBalance.leave_type_id == leave_type_id,
            LeaveBalance.year == target_year
        )
        balance_stmt = for_update(balance_stmt, db)

        balance_res = await db.execute(balance_stmt)
        balance = balance_res.scalar_one_or_none()

        if not balance:
            raise HTTPException(
                status_code=400,
                detail=f"No leave balance allocated for {leave_type.name} in year {target_year}"
            )

        if balance.remaining_days < float(working_days):
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient leave balance. Requested: {working_days}, Available: {balance.remaining_days}"
            )

        # 6. Reserve pending days atomically
        curr_pending = Decimal(str(balance.pending_days or 0))
        balance.pending_days = curr_pending + Decimal(str(working_days))

    # 5. Check team capacity for advisory warning (does not block submission)
    from app.services.capacity_service import check_team_capacity
    capacity_check = await check_team_capacity(db, employee.id, start_date, end_date)
    capacity_warning = capacity_check.get("warning_message") if capacity_check else None

    app_number = f"LV-{target_year}-{secrets.token_hex(4).upper()}"
    application = LeaveApplication(
        application_number=app_number,
        employee_id=employee.id,
        leave_type_id=leave_type_id,
        start_date=start_date,
        end_date=end_date,
        total_days=working_days,
        reason=reason,
        status=ApplicationStatus.SUBMITTED,
        capacity_warning=capacity_warning,
        is_deferred_leave=is_deferred_leave,
        deferred_ledger_id=deferred_ledger.id if deferred_ledger else None,
    )
    db.add(application)
    await db.flush()

    # 7. Audit transaction for ordinary leave reservation
    if balance is not None:
        txn = LeaveBalanceTransaction(
            balance_id=balance.id,
            transaction_type=TransactionType.RESERVATION,
            days=working_days,
            reason=f"Held pending approval for {app_number}",
            reference_id=application.id,
            performed_by=current_user.id
        )
        db.add(txn)

    # 7. Create Supervisor Approval Ticket if employee has supervisor
    if employee.supervisor_id:
        approval_ticket = LeaveApproval(
            application_id=application.id,
            stage=ApprovalStage.SUPERVISOR,
            approver_id=employee.supervisor_id,
            status=ApprovalStatus.PENDING
        )
        db.add(approval_ticket)

    await log_audit_event(
        db, current_user.id, "SUBMIT_APPLICATION", "LeaveApplication",
        application.id, {"days": float(working_days), "app_no": app_number}
    )

    from app.services.coverage_service import ensure_coverage_for_application
    await ensure_coverage_for_application(db, application, employee, created_by=current_user.id)

    # Notify supervisor & HR admins immediately on submission (without duplicating capacity-warning alerts)
    if capacity_warning:
        from app.services.notification_service import notify_supervisor_of_capacity_warning
        await notify_supervisor_of_capacity_warning(
            db=db,
            application=application,
            employee=employee,
            warning_message=capacity_warning
        )
    else:
        from app.services.notification_service import notify_approvers_of_leave_submission
        await notify_approvers_of_leave_submission(
            db=db,
            application=application,
            employee=employee,
            leave_type_name=leave_type.name,
        )

    await db.commit()
    return application


async def process_approval_action(
    db: AsyncSession,
    application_id: UUID,
    approver_user: User,
    action: ApprovalStatus,
    comments: str | None,
    override_capacity: bool = False,
    override_justification: str | None = None
) -> LeaveApplication:
    # Lock application row first so concurrent approvals/rejections cannot race
    stmt = for_update(
        select(LeaveApplication).where(LeaveApplication.id == application_id).options(
            selectinload(LeaveApplication.approvals),
            selectinload(LeaveApplication.leave_type),
            selectinload(LeaveApplication.employee)
        ),
        db,
    )
    result = await db.execute(stmt)
    app = result.scalar_one_or_none()

    if not app:
        raise HTTPException(status_code=404, detail="Leave application not found")

    if app.status not in [ApplicationStatus.SUBMITTED, ApplicationStatus.SUPERVISOR_APPROVED]:
        raise HTTPException(status_code=400, detail=f"Cannot act on application in state: {app.status.value}")

    approver_employee = (
        await db.execute(select(Employee).where(Employee.user_id == approver_user.id))
    ).scalar_one_or_none()

    # Lock Leave Balance or Deferred Ledger for accurate transaction processing
    balance = None
    deferred_ledger = None
    if app.is_deferred_leave and app.deferred_ledger_id:
        l_stmt = for_update(
            select(DeferredLeaveLedger).where(DeferredLeaveLedger.id == app.deferred_ledger_id),
            db,
        )
        deferred_ledger = (await db.execute(l_stmt)).scalar_one_or_none()
        if not deferred_ledger:
            raise HTTPException(status_code=400, detail="Deferred leave ledger record not found.")
    else:
        balance_stmt = select(LeaveBalance).where(
            LeaveBalance.employee_id == app.employee_id,
            LeaveBalance.leave_type_id == app.leave_type_id,
            LeaveBalance.year == app.start_date.year
        )
        balance_stmt = for_update(balance_stmt, db)
        b_res = await db.execute(balance_stmt)
        balance = b_res.scalar_one_or_none()

        if not balance:
            raise HTTPException(
                status_code=400,
                detail=f"Leave balance record not found for year {app.start_date.year}"
            )

    # REJECTION FLOW
    if action == ApprovalStatus.REJECTED:
        if app.status == ApplicationStatus.SUBMITTED:
            is_supervisor = (approver_employee and app.employee and app.employee.supervisor_id == approver_employee.id)
            is_admin = (approver_user.role == UserRole.ADMIN)
            if not (is_supervisor or is_admin):
                raise HTTPException(status_code=403, detail="You are not authorized to reject this application")
        elif app.status == ApplicationStatus.SUPERVISOR_APPROVED:
            if approver_user.role != UserRole.ADMIN:
                raise HTTPException(status_code=403, detail="Only Admins can reject after supervisor approval")

        if not comments:
            raise HTTPException(status_code=400, detail="Rejection comment is required")

        expected_status = app.status
        claim_res = await db.execute(
            update(LeaveApplication)
            .where(LeaveApplication.id == app.id, LeaveApplication.status == expected_status)
            .values(status=ApplicationStatus.REJECTED, rejection_reason=comments)
        )
        if claim_res.rowcount == 0:
            await db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This leave application has already been processed by another reviewer.",
            )
        app.status = ApplicationStatus.REJECTED
        app.rejection_reason = comments

        # Release reserved pending days back to remaining
        if deferred_ledger is not None:
            curr_pending = Decimal(str(deferred_ledger.pending_days or 0))
            deferred_ledger.pending_days = max(Decimal("0.0"), curr_pending - Decimal(str(app.total_days)))
        elif balance is not None:
            curr_pending = Decimal(str(balance.pending_days or 0))
            balance.pending_days = max(Decimal("0.0"), curr_pending - Decimal(str(app.total_days)))

            reversal_txn = LeaveBalanceTransaction(
                balance_id=balance.id,
                transaction_type=TransactionType.REVERSAL,
                days=app.total_days,
                reason=f"Application {app.application_number} rejected: {comments}",
                reference_id=app.id,
                performed_by=approver_user.id
            )
            db.add(reversal_txn)

        # Mark pending approval stages
        for stage in app.approvals:
            if stage.status == ApprovalStatus.PENDING:
                stage.status = ApprovalStatus.REJECTED
                stage.comments = comments
                stage.actioned_at = datetime.now(timezone.utc)

        from app.services.coverage_service import cancel_coverage_for_application
        await cancel_coverage_for_application(db, app.id)

        await log_audit_event(
            db,
            approver_user.id,
            "REJECT_APPLICATION",
            "LeaveApplication",
            app.id,
            {
                "application_number": app.application_number,
                "reason": comments,
                "days": float(app.total_days),
            }
        )
        await db.commit()

        from app.services.notification_service import notify_leave_decision
        maker_name = (
            f"{approver_employee.first_name} {approver_employee.last_name}".strip()
            if approver_employee else approver_user.email
        )
        await notify_leave_decision(
            db=db,
            application=app,
            employee=app.employee,
            decision_label="Rejected",
            decision_maker_name=maker_name,
            leave_type_name=app.leave_type.name if app.leave_type else "Leave",
            remarks=comments,
        )
        await db.commit()
        return app

    # APPROVAL FLOW
    if action == ApprovalStatus.APPROVED:
        expected_status = app.status

        # Stage 1: Supervisor Approval
        if expected_status == ApplicationStatus.SUBMITTED:
            # Check permission: Approver must be the assigned supervisor or an Admin
            is_supervisor = (approver_employee and app.employee.supervisor_id == approver_employee.id)
            is_admin = (approver_user.role == UserRole.ADMIN)

            if not (is_supervisor or is_admin):
                raise HTTPException(status_code=403, detail="You are not authorized to approve as supervisor")

            next_status = (
                ApplicationStatus.SUPERVISOR_APPROVED
                if app.leave_type.requires_admin_final_approval
                else ApplicationStatus.ADMIN_APPROVED
            )
            claim_res = await db.execute(
                update(LeaveApplication)
                .where(LeaveApplication.id == app.id, LeaveApplication.status == expected_status)
                .values(status=next_status)
            )
            if claim_res.rowcount == 0:
                await db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This leave application has already been processed by another reviewer.",
                )

            # Atomic team capacity validation under database lock AFTER role & claim checks
            from app.services.capacity_service import validate_approval_capacity_with_lock
            try:
                await validate_approval_capacity_with_lock(
                    db=db,
                    application=app,
                    approver_user=approver_user,
                    override=override_capacity,
                    justification=override_justification
                )
            except HTTPException:
                await db.rollback()
                raise

            # Update supervisor approval record
            found_stage = False
            for stage in app.approvals:
                if stage.stage == ApprovalStage.SUPERVISOR and stage.status == ApprovalStatus.PENDING:
                    stage.status = ApprovalStatus.APPROVED
                    stage.comments = comments
                    stage.actioned_at = datetime.now(timezone.utc)
                    found_stage = True

            if not found_stage and approver_employee:
                stage_ticket = LeaveApproval(
                    application_id=app.id,
                    stage=ApprovalStage.SUPERVISOR,
                    approver_id=approver_employee.id,
                    status=ApprovalStatus.APPROVED,
                    comments=comments,
                    actioned_at=datetime.now(timezone.utc)
                )
                db.add(stage_ticket)

            app.status = next_status
            if next_status == ApplicationStatus.ADMIN_APPROVED:
                # Direct approval: Finalize deduction
                if deferred_ledger is not None:
                    curr_pending = Decimal(str(deferred_ledger.pending_days or 0))
                    curr_used = Decimal(str(deferred_ledger.used_days or 0))
                    deferred_ledger.pending_days = max(Decimal("0.0"), curr_pending - Decimal(str(app.total_days)))
                    deferred_ledger.used_days = curr_used + Decimal(str(app.total_days))
                    if deferred_ledger.remaining_days <= 0:
                        deferred_ledger.status = DeferredLedgerStatus.EXHAUSTED
                elif balance is not None:
                    curr_pending = Decimal(str(balance.pending_days or 0))
                    curr_used = Decimal(str(balance.used_days or 0))
                    balance.pending_days = max(Decimal("0.0"), curr_pending - Decimal(str(app.total_days)))
                    balance.used_days = curr_used + Decimal(str(app.total_days))
                    deduction_txn = LeaveBalanceTransaction(
                        balance_id=balance.id,
                        transaction_type=TransactionType.DEDUCTION,
                        days=app.total_days,
                        reason=f"Approved leave {app.application_number}",
                        reference_id=app.id,
                        performed_by=approver_user.id
                    )
                    db.add(deduction_txn)

        # Stage 2: Admin Final Approval
        elif expected_status == ApplicationStatus.SUPERVISOR_APPROVED:
            if approver_user.role != UserRole.ADMIN:
                raise HTTPException(status_code=403, detail="Only Admins can perform final leave authorization")

            claim_res = await db.execute(
                update(LeaveApplication)
                .where(LeaveApplication.id == app.id, LeaveApplication.status == expected_status)
                .values(status=ApplicationStatus.ADMIN_APPROVED)
            )
            if claim_res.rowcount == 0:
                await db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This leave application has already been processed by another reviewer.",
                )

            from app.services.capacity_service import validate_approval_capacity_with_lock
            try:
                await validate_approval_capacity_with_lock(
                    db=db,
                    application=app,
                    approver_user=approver_user,
                    override=override_capacity,
                    justification=override_justification
                )
            except HTTPException:
                await db.rollback()
                raise

            app.status = ApplicationStatus.ADMIN_APPROVED
            # Exactly once deduction
            if deferred_ledger is not None:
                curr_pending = Decimal(str(deferred_ledger.pending_days or 0))
                curr_used = Decimal(str(deferred_ledger.used_days or 0))
                deferred_ledger.pending_days = max(Decimal("0.0"), curr_pending - Decimal(str(app.total_days)))
                deferred_ledger.used_days = curr_used + Decimal(str(app.total_days))
                if deferred_ledger.remaining_days <= 0:
                    deferred_ledger.status = DeferredLedgerStatus.EXHAUSTED
            elif balance is not None:
                curr_pending = Decimal(str(balance.pending_days or 0))
                curr_used = Decimal(str(balance.used_days or 0))
                balance.pending_days = max(Decimal("0.0"), curr_pending - Decimal(str(app.total_days)))
                balance.used_days = curr_used + Decimal(str(app.total_days))

            final_approval_record = LeaveApproval(
                application_id=app.id,
                stage=ApprovalStage.ADMIN,
                approver_id=approver_employee.id if approver_employee else app.employee_id,
                status=ApprovalStatus.APPROVED,
                comments=comments,
                actioned_at=datetime.now(timezone.utc)
            )
            db.add(final_approval_record)

            if balance is not None:
                deduction_txn = LeaveBalanceTransaction(
                    balance_id=balance.id,
                    transaction_type=TransactionType.DEDUCTION,
                    days=app.total_days,
                    reason=f"Final authorization for {app.application_number}",
                    reference_id=app.id,
                    performed_by=approver_user.id
                )
                db.add(deduction_txn)

        await log_audit_event(
            db,
            approver_user.id,
            "APPROVE_APPLICATION",
            "LeaveApplication",
            app.id,
            {
                "application_number": app.application_number,
                "status": app.status.value,
                "days": float(app.total_days),
            }
        )
        await db.commit()

        from app.services.notification_service import notify_leave_decision
        maker_name = (
            f"{approver_employee.first_name} {approver_employee.last_name}".strip()
            if approver_employee else approver_user.email
        )
        decision_label = (
            "Approved" if app.status == ApplicationStatus.ADMIN_APPROVED
            else "Forwarded to HR Admin (Supervisor Approved)"
        )
        await notify_leave_decision(
            db=db,
            application=app,
            employee=app.employee,
            decision_label=decision_label,
            decision_maker_name=maker_name,
            leave_type_name=app.leave_type.name if app.leave_type else "Leave",
            remarks=comments,
        )
        await db.commit()
        return app

    raise HTTPException(status_code=400, detail="Invalid approval action")


async def allocate_leave_balances_for_employee(
    db: AsyncSession,
    employee_id: UUID,
    year: int,
    admin_user_id: UUID | None = None,
    leave_type_id: UUID | None = None
) -> list[LeaveBalance]:
    """
    Allocates leave balances for an employee based strictly on configured leave policies.
    Uses leave_type.annual_days directly from the policy.
    Idempotent: if a balance record already exists for (employee_id, leave_type_id, year), preserves it.
    """
    stmt = select(LeaveType).where(LeaveType.is_active == True)
    if leave_type_id:
        stmt = stmt.where(LeaveType.id == leave_type_id)

    res = await db.execute(stmt)
    active_types = res.scalars().all()

    # Determine actor for the initial balance transaction
    actor_id = admin_user_id
    if not actor_id:
        emp = await db.get(Employee, employee_id)
        if emp:
            actor_id = emp.user_id

    for lt in active_types:
        bal_stmt = select(LeaveBalance).where(
            LeaveBalance.employee_id == employee_id,
            LeaveBalance.leave_type_id == lt.id,
            LeaveBalance.year == year
        )
        bal_res = await db.execute(bal_stmt)
        existing_bal = bal_res.scalar_one_or_none()

        if not existing_bal:
            policy_days = Decimal(str(lt.annual_days or 0))
            new_bal = LeaveBalance(
                employee_id=employee_id,
                leave_type_id=lt.id,
                year=year,
                opening_balance=policy_days,
                accrued_days=Decimal("0.0"),
                used_days=Decimal("0.0"),
                pending_days=Decimal("0.0"),
                carry_forward_days=Decimal("0.0")
            )
            db.add(new_bal)
            await db.flush()

            txn = LeaveBalanceTransaction(
                balance_id=new_bal.id,
                transaction_type=TransactionType.OPENING,
                days=policy_days,
                reason=f"Annual policy allocation for {year} based on {lt.name} ({lt.annual_days} days)",
                performed_by=actor_id
            )
            db.add(txn)

    await db.commit()

    final_stmt = select(LeaveBalance).where(
        LeaveBalance.employee_id == employee_id,
        LeaveBalance.year == year
    ).options(selectinload(LeaveBalance.leave_type))
    final_res = await db.execute(final_stmt)
    return list(final_res.scalars().all())


async def allocate_leave_balances_for_all(
    db: AsyncSession,
    year: int,
    admin_user_id: UUID | None = None,
    leave_type_id: UUID | None = None
) -> tuple[int, list[LeaveBalance]]:
    """
    Allocates leave balances for all active employees for a given year based on configured leave policies.
    """
    emp_stmt = (
        select(Employee)
        .join(User, Employee.user_id == User.id)
        .where(User.is_active.is_(True))
    )
    emp_res = await db.execute(emp_stmt)
    all_employees = emp_res.scalars().all()

    total_allocated = 0
    all_balances = []
    for emp in all_employees:
        bals = await allocate_leave_balances_for_employee(
            db=db,
            employee_id=emp.id,
            year=year,
            admin_user_id=admin_user_id,
            leave_type_id=leave_type_id
        )
        total_allocated += 1
        all_balances.extend(bals)

    if admin_user_id:
        await log_audit_event(
            db,
            admin_user_id,
            "BULK_ALLOCATE_BALANCES",
            "LeaveBalance",
            admin_user_id,
            {"year": year, "employees_allocated": total_allocated}
        )
        await db.commit()

    return total_allocated, all_balances


async def cancel_or_withdraw_application(
    db: AsyncSession,
    application_id: UUID,
    employee: Employee,
    user: User,
    target_status: ApplicationStatus = ApplicationStatus.CANCELLED,
) -> LeaveApplication:
    """Atomically cancels or withdraws an unfinalized leave application and releases pending reservations."""
    app_res = await db.execute(
        for_update(
            select(LeaveApplication)
            .where(LeaveApplication.id == application_id)
            .options(selectinload(LeaveApplication.leave_type)),
            db,
        )
    )
    app = app_res.scalar_one_or_none()
    if not app or app.employee_id != employee.id:
        raise HTTPException(status_code=404, detail="Application not found")

    if app.status not in [ApplicationStatus.SUBMITTED, ApplicationStatus.SUPERVISOR_APPROVED]:
        raise HTTPException(
            status_code=400,
            detail="Cannot cancel or withdraw application after final HR approval or already closed",
        )

    expected_status = app.status
    claim_res = await db.execute(
        update(LeaveApplication)
        .where(LeaveApplication.id == app.id, LeaveApplication.status == expected_status)
        .values(status=target_status)
    )
    if claim_res.rowcount == 0:
        await db.rollback()
        raise HTTPException(status_code=409, detail="Application state changed concurrently. Please refresh.")

    if app.is_deferred_leave and app.deferred_ledger_id:
        l_stmt = for_update(select(DeferredLeaveLedger).where(DeferredLeaveLedger.id == app.deferred_ledger_id), db)
        ledger = (await db.execute(l_stmt)).scalar_one_or_none()
        if ledger:
            curr_pending = Decimal(str(ledger.pending_days or 0))
            ledger.pending_days = max(Decimal("0.0"), curr_pending - Decimal(str(app.total_days)))
    else:
        target_year = app.start_date.year
        bal_stmt = for_update(
            select(LeaveBalance).where(
                LeaveBalance.employee_id == employee.id,
                LeaveBalance.leave_type_id == app.leave_type_id,
                LeaveBalance.year == target_year,
            ),
            db,
        )
        balance = (await db.execute(bal_stmt)).scalar_one_or_none()
        if balance:
            curr_pending = Decimal(str(balance.pending_days or 0))
            balance.pending_days = max(Decimal("0.0"), curr_pending - Decimal(str(app.total_days)))
            verb = "withdrawn" if target_status == ApplicationStatus.WITHDRAWN else "cancelled"
            db.add(
                LeaveBalanceTransaction(
                    balance_id=balance.id,
                    transaction_type=TransactionType.REVERSAL,
                    days=app.total_days,
                    reason=f"Application {app.application_number} {verb} by employee",
                    reference_id=app.id,
                    performed_by=user.id,
                )
            )

    app.status = target_status
    from app.services.coverage_service import cancel_coverage_for_application
    await cancel_coverage_for_application(db, app.id)
    audit_action = "WITHDRAW_APPLICATION" if target_status == ApplicationStatus.WITHDRAWN else "CANCEL_APPLICATION"
    await log_audit_event(
        db,
        user.id,
        audit_action,
        "LeaveApplication",
        app.id,
        {"application_number": app.application_number, "days_released": float(app.total_days)},
    )
    await db.commit()

    from app.services.notification_service import notify_leave_cancelled
    await notify_leave_cancelled(
        db=db,
        application=app,
        employee=employee,
        leave_type_name=app.leave_type.name if app.leave_type else "Leave",
        action_label="Withdrawn" if target_status == ApplicationStatus.WITHDRAWN else "Cancelled",
    )
    await db.commit()
    return app


