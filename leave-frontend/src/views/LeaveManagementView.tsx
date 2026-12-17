import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Calendar,
  Check,
  CheckCircle,
  CheckSquare,
  Download,
  Edit2,
  Flag,
  Paperclip,
  Plus,
  RefreshCw,
  Scale,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { leaveService } from '../services/api';
import { AdminQuarterlyComplianceTab } from '../components/AdminQuarterlyComplianceTab';
import type {
  ApplicationDocument,
  AuditLog,
  CapacityForecastReport,
  Employee,
  LeaveApplication,
  LeaveType,
  LeaveUtilizationReport,
  PublicHoliday,
  Team,
  TeamCoverageSummary,
} from '../types';

export type ManagementSubTab =
  | 'approvals'
  | 'calendar'
  | 'team-capacity'
  | 'employees'
  | 'holidays'
  | 'leave-types'
  | 'adjust-balance'
  | 'quarterly'
  | 'reports'
  | 'audit-logs';

interface LeaveManagementViewProps {
  initialSubTab?: ManagementSubTab;
}

export const LeaveManagementView: React.FC<LeaveManagementViewProps> = ({
  initialSubTab = 'approvals',
}) => {
  const { role, user } = useAuth();
  const isAdmin = role === 'ADMIN';
  const isSupervisorOrAdmin = role === 'SUPERVISOR' || role === 'ADMIN';

  // Default to calendar for call center staff if not privileged
  const effectiveInitialTab: ManagementSubTab =
    !isSupervisorOrAdmin && initialSubTab === 'approvals' ? 'calendar' : initialSubTab;

  const [activeTab, setActiveTab] = useState<ManagementSubTab>(effectiveInitialTab);
  const [loading, setLoading] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(
    null
  );

  // 1. Approvals State
  const [pendingApps, setPendingApps] = useState<LeaveApplication[]>([]);
  const [modalApp, setModalApp] = useState<LeaveApplication | null>(null);
  const [modalDocs, setModalDocs] = useState<ApplicationDocument[]>([]);
  const [modalAction, setModalAction] = useState<'APPROVED' | 'REJECTED'>('APPROVED');
  const [comment, setComment] = useState<string>('');
  const [processingAction, setProcessingAction] = useState<boolean>(false);

  useEffect(() => {
    if (modalApp) {
      leaveService
        .getApplicationDocuments(modalApp.id)
        .then(setModalDocs)
        .catch(() => setModalDocs([]));
    } else {
      setModalDocs([]);
    }
  }, [modalApp]);

  // 2. Team Calendar State
  const [calendarEvents, setCalendarEvents] = useState<any[]>([]);
  const [calStartDate, setCalStartDate] = useState('2026-11-01');
  const [calEndDate, setCalEndDate] = useState('2026-11-30');

  // 3. Team Directory State
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [isNewEmpModal, setIsNewEmpModal] = useState<boolean>(false);
  const [empEmail, setEmpEmail] = useState<string>('');
  const [empPass, setEmpPass] = useState<string>('');
  const [empFirst, setEmpFirst] = useState<string>('');
  const [empLast, setEmpLast] = useState<string>('');
  const [empCode, setEmpCode] = useState<string>('');
  const [empRole, setEmpRole] = useState<'CALL_CENTER' | 'SUPERVISOR' | 'ADMIN'>('CALL_CENTER');
  const [empTeamId, setEmpTeamId] = useState<string>('');
  const [empSupervisor, setEmpSupervisor] = useState<string>('');
  const [empHireDate, setEmpHireDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [creatingEmp, setCreatingEmp] = useState<boolean>(false);

  // Edit Employee Modal State
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [editEmpEmail, setEditEmpEmail] = useState<string>('');
  const [editEmpFirst, setEditEmpFirst] = useState<string>('');
  const [editEmpLast, setEditEmpLast] = useState<string>('');
  const [editEmpRole, setEditEmpRole] = useState<'CALL_CENTER' | 'SUPERVISOR' | 'ADMIN'>('CALL_CENTER');
  const [editEmpTeamId, setEditEmpTeamId] = useState<string>('');
  const [editEmpSupervisor, setEditEmpSupervisor] = useState<string>('');
  const [updatingEmp, setUpdatingEmp] = useState<boolean>(false);

  // Delete Employee Modal State
  const [deletingEmp, setDeletingEmp] = useState<Employee | null>(null);
  const [deleteConflictMsg, setDeleteConflictMsg] = useState<string | null>(null);
  const [deletingLoading, setDeletingLoading] = useState<boolean>(false);

  // 4. Public Holidays State
  const [holidays, setHolidays] = useState<PublicHoliday[]>([]);
  const [isNewHolidayModal, setIsNewHolidayModal] = useState<boolean>(false);
  const [holidayName, setHolidayName] = useState<string>('');
  const [holidayDate, setHolidayDate] = useState<string>('');
  const [holidayRecurring, setHolidayRecurring] = useState<boolean>(false);

  // 5. Leave Policies State
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);

  // 6. Balance Adjustment State
  const [adjEmpId, setAdjEmpId] = useState<string>('');
  const [adjTypeId, setAdjTypeId] = useState<string>('');
  const [adjDays, setAdjDays] = useState<string>('5.0');
  const [adjYear, setAdjYear] = useState<number>(new Date().getFullYear());
  const [adjReason, setAdjReason] = useState<string>('Performance award credit');
  const [submittingAdj, setSubmittingAdj] = useState<boolean>(false);

  // Policy Allocation State
  const [allocScope, setAllocScope] = useState<'ALL' | 'SPECIFIC'>('ALL');
  const [allocEmpId, setAllocEmpId] = useState<string>('');
  const [allocYear, setAllocYear] = useState<number>(new Date().getFullYear());
  const [submittingAlloc, setSubmittingAlloc] = useState<boolean>(false);

  // 7. Utilization Reports State
  const [reports, setReports] = useState<LeaveUtilizationReport[]>([]);

  // 8. Audit Trail State
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // 9. Team Capacity & Continuity State
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamCoverages, setTeamCoverages] = useState<TeamCoverageSummary[]>([]);
  const [editingTeam, setEditingTeam] = useState<Team | null>(null);
  const [editMaxLeave, setEditMaxLeave] = useState<number>(1);
  const [editMinStaff, setEditMinStaff] = useState<number>(1);
  const [editIsActive, setEditIsActive] = useState<boolean>(true);
  const [savingCapacity, setSavingCapacity] = useState<boolean>(false);

  // 10. Capacity Forecasting State (Phase 9)
  const [forecastHorizon, setForecastHorizon] = useState<30 | 60 | 90>(30);
  const [forecastData, setForecastData] = useState<CapacityForecastReport | null>(null);
  const [loadingForecast, setLoadingForecast] = useState<boolean>(false);

  // Capacity Override in Approvals Modal
  const [overrideConflict, setOverrideConflict] = useState<string | null>(null);
  const [overrideJustification, setOverrideJustification] = useState<string>('');

  // Initial Data Fetch
  const loadApprovals = async () => {
    try {
      const data = await leaveService.getPendingApprovals();
      setPendingApps(data);
    } catch (e) {
      console.error(e);
    }
  };

  const loadCalendar = async () => {
    try {
      const data = await leaveService.getTeamCalendar(calStartDate, calEndDate);
      setCalendarEvents(data);
    } catch (e) {
      console.error(e);
    }
  };

  const loadDirectoryAndTypes = async () => {
    try {
      const [emps, types, tList] = await Promise.all([
        leaveService.getEmployees(),
        leaveService.getLeaveTypes(),
        leaveService.getTeams().catch(() => []),
      ]);
      setEmployees(emps);
      setLeaveTypes(types);
      if (tList.length > 0) setTeams(tList);
      if (emps.length > 0 && !adjEmpId) setAdjEmpId(emps[0].id);
      if (types.length > 0 && !adjTypeId) setAdjTypeId(types[0].id);
    } catch (e) {
      console.error(e);
    }
  };

  const loadHolidays = async () => {
    try {
      const data = await leaveService.getPublicHolidays();
      setHolidays(data);
    } catch (e) {
      console.error(e);
    }
  };

  const loadReportsAndAudit = async () => {
    try {
      const [reps, logs] = await Promise.all([
        leaveService.getUtilizationReports(),
        leaveService.getAuditLogs(50),
      ]);
      setReports(reps);
      setAuditLogs(logs);
    } catch (e) {
      console.error(e);
    }
  };

  const loadForecast = async (horizon: 30 | 60 | 90) => {
    setLoadingForecast(true);
    try {
      const data = await leaveService.getCapacityForecast(horizon);
      setForecastData(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingForecast(false);
    }
  };

  const loadTeamCapacity = async () => {
    try {
      const [tList, covList] = await Promise.all([
        leaveService.getTeams(),
        leaveService.getTeamOperationalCoverage().catch(() => []),
      ]);
      setTeams(tList);
      setTeamCoverages(covList);
      await loadForecast(forecastHorizon);
    } catch (e) {
      console.error(e);
    }
  };

  const reloadActiveData = async () => {
    setLoading(true);
    setStatusMsg(null);
    try {
      if (activeTab === 'approvals') await loadApprovals();
      if (activeTab === 'calendar') await loadCalendar();
      if (activeTab === 'team-capacity') await loadTeamCapacity();
      if (activeTab === 'employees' || activeTab === 'adjust-balance' || activeTab === 'leave-types') {
        await loadDirectoryAndTypes();
      }
      if (activeTab === 'holidays') await loadHolidays();
      if (activeTab === 'reports' || activeTab === 'audit-logs') await loadReportsAndAudit();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    reloadActiveData();
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === 'calendar') {
      loadCalendar();
    }
  }, [calStartDate, calEndDate]);

  const extractErrorMessage = (err: any, fallback: string): string => {
    const detail = err?.response?.data?.detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) {
      return detail
        .map((d: any) => {
          const field = Array.isArray(d?.loc) ? d.loc.slice(1).join('.') : '';
          return field ? `${field}: ${d?.msg || 'Invalid value'}` : (d?.msg || 'Validation error');
        })
        .join('; ');
    }
    return fallback;
  };

  // Handle Approval Action
  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalApp) return;

    if (modalAction === 'REJECTED' && !comment.trim()) {
      setStatusMsg({ type: 'error', text: 'A comment is required when declining an application.' });
      return;
    }

    if (overrideConflict && !overrideJustification.trim()) {
      setStatusMsg({ type: 'error', text: 'A business justification is required for authorizing a capacity override.' });
      return;
    }

    setProcessingAction(true);
    try {
      await leaveService.takeApprovalAction(
        modalApp.id,
        modalAction,
        comment,
        overrideConflict ? true : false,
        overrideConflict ? overrideJustification : undefined
      );
      setStatusMsg({
        type: 'success',
        text: `Application ${modalApp.application_number} has been ${modalAction.toLowerCase()} successfully!${overrideConflict ? ' (Authorized with capacity override exception)' : ''
          }`,
      });
      setModalApp(null);
      setComment('');
      setOverrideConflict(null);
      setOverrideJustification('');
      loadApprovals();
    } catch (err: any) {
      if (err.response?.status === 409 && modalAction === 'APPROVED') {
        setOverrideConflict(extractErrorMessage(err, 'Team capacity exceeded.'));
      } else {
        setStatusMsg({
          type: 'error',
          text: extractErrorMessage(err, 'Failed to process approval action.'),
        });
      }
    } finally {
      setProcessingAction(false);
    }
  };

  // Handle Team Capacity Configuration Update
  const handleSaveCapacity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTeam) return;

    setSavingCapacity(true);
    setStatusMsg(null);
    try {
      const updated = await leaveService.updateTeamCapacity(editingTeam.id, {
        max_concurrent_leave: editMaxLeave,
        min_active_staff: editMinStaff,
        is_capacity_active: editIsActive,
      });
      setStatusMsg({
        type: 'success',
        text: `Capacity configuration updated for ${updated.name}: Max Leave = ${updated.max_concurrent_leave}, Min Staff = ${updated.min_active_staff}`,
      });
      setEditingTeam(null);
      loadTeamCapacity();
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to update team capacity configuration.'),
      });
    } finally {
      setSavingCapacity(false);
    }
  };

  // Handle Balance Adjustment
  const handleAdjustBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjEmpId || !adjTypeId || !adjDays || !adjReason) {
      setStatusMsg({ type: 'error', text: 'Please fill in all adjustment fields.' });
      return;
    }

    setSubmittingAdj(true);
    setStatusMsg(null);
    try {
      const res = await leaveService.adjustBalance({
        employee_id: adjEmpId,
        leave_type_id: adjTypeId,
        days: parseFloat(adjDays),
        year: adjYear,
        reason: adjReason,
      });
      setStatusMsg({
        type: 'success',
        text: `${res.message} (New Available Balance: ${res.new_remaining} days)`,
      });
      setAdjReason('Performance award credit');
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to record balance adjustment.'),
      });
    } finally {
      setSubmittingAdj(false);
    }
  };

  // Handle Policy Entitlements Allocation
  const handleAllocatePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingAlloc(true);
    setStatusMsg(null);
    try {
      const res = await leaveService.allocateBalances({
        employee_id: allocScope === 'SPECIFIC' && allocEmpId ? allocEmpId : undefined,
        year: allocYear,
      });
      setStatusMsg({
        type: 'success',
        text: res.message,
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to allocate policy balances.'),
      });
    } finally {
      setSubmittingAlloc(false);
    }
  };

  // Handle Create Employee
  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    setCreatingEmp(true);
    try {
      await leaveService.createEmployee({
        email: empEmail.trim(),
        password: empPass,
        first_name: empFirst.trim(),
        last_name: empLast.trim(),
        employee_code: empCode.trim() || `EMP-${Math.floor(1000 + Math.random() * 9000)}`,
        hire_date: empHireDate || new Date().toISOString().split('T')[0],
        role: empRole,
        team_id: empTeamId || null,
        supervisor_id: empSupervisor || null,
      });
      setStatusMsg({
        type: 'success',
        text: `Employee account created for ${empFirst} ${empLast} (${empEmail}). Welcome email dispatched!`,
      });
      setIsNewEmpModal(false);
      setEmpEmail('');
      setEmpPass('');
      setEmpFirst('');
      setEmpLast('');
      setEmpCode('');
      setEmpTeamId('');
      setEmpSupervisor('');
      loadDirectoryAndTypes();
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to create employee profile.'),
      });
    } finally {
      setCreatingEmp(false);
    }
  };

  const openEditEmployee = (emp: Employee) => {
    setEditingEmp(emp);
    setEditEmpEmail(emp.email || '');
    setEditEmpFirst(emp.first_name);
    setEditEmpLast(emp.last_name);
    setEditEmpRole(emp.role || 'CALL_CENTER');
    setEditEmpTeamId(emp.team_id || '');
    setEditEmpSupervisor(emp.supervisor_id || '');
  };

  const handleUpdateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmp) return;
    setStatusMsg(null);
    setUpdatingEmp(true);
    try {
      await leaveService.updateEmployee(editingEmp.id, {
        email: editEmpEmail.trim() || undefined,
        first_name: editEmpFirst.trim(),
        last_name: editEmpLast.trim(),
        role: editEmpRole,
        team_id: editEmpTeamId || null,
        supervisor_id: editEmpSupervisor || null,
      });
      setStatusMsg({
        type: 'success',
        text: `Updated profile for ${editEmpFirst} ${editEmpLast} (${editEmpEmail}).`,
      });
      setEditingEmp(null);
      loadDirectoryAndTypes();
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to update employee profile.'),
      });
    } finally {
      setUpdatingEmp(false);
    }
  };

  const handleToggleEmpStatus = async (emp: Employee) => {
    setStatusMsg(null);
    try {
      const res = await leaveService.toggleEmployeeStatus(emp.id);
      setStatusMsg({ type: 'success', text: res.message });
      loadDirectoryAndTypes();
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to change employee status.'),
      });
    }
  };

  const handleDeleteEmployee = async (force = false) => {
    if (!deletingEmp) return;
    setStatusMsg(null);
    setDeletingLoading(true);
    try {
      const res = await leaveService.deleteEmployee(deletingEmp.id, force);
      setStatusMsg({ type: 'success', text: res.message });
      setDeletingEmp(null);
      setDeleteConflictMsg(null);
      loadDirectoryAndTypes();
    } catch (err: any) {
      if (err?.response?.status === 409 && !force) {
        setDeleteConflictMsg(
          extractErrorMessage(
            err,
            'This employee has historical leave or approval records. Deactivate instead or force permanent delete.'
          )
        );
      } else {
        setStatusMsg({
          type: 'error',
          text: extractErrorMessage(err, 'Failed to permanently delete employee.'),
        });
        setDeletingEmp(null);
        setDeleteConflictMsg(null);
      }
    } finally {
      setDeletingLoading(false);
    }
  };

  const handleDeactivateInstead = async () => {
    if (!deletingEmp) return;
    const targetEmp = deletingEmp;
    setDeletingEmp(null);
    setDeleteConflictMsg(null);
    await handleToggleEmpStatus(targetEmp);
  };

  // Handle Create Holiday
  const handleCreateHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    try {
      await leaveService.createPublicHoliday({
        name: holidayName,
        holiday_date: holidayDate,
        is_recurring: holidayRecurring,
      });
      setStatusMsg({
        type: 'success',
        text: `Public holiday "${holidayName}" added successfully!`,
      });
      setIsNewHolidayModal(false);
      setHolidayName('');
      setHolidayDate('');
      loadHolidays();
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to register public holiday.'),
      });
    }
  };

  return (
    <div className="space-y-6 w-full min-w-0">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">Leave Management</h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Role-based administration workspace for leave approvals, team coverage, policies, and audit logs.
          </p>
        </div>

        <button
          onClick={reloadActiveData}
          className="self-start sm:self-auto shrink-0 flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:scale-95 transition"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Data</span>
        </button>
      </div>

      {statusMsg && (
        <div
          className={`flex items-center gap-2.5 rounded-xl border p-4 text-xs font-medium break-words ${statusMsg.type === 'error'
            ? 'border-red-200 bg-red-50 text-red-800'
            : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
        >
          {statusMsg.type === 'error' ? (
            <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
          ) : (
            <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0" />
          )}
          <span className="min-w-0">{statusMsg.text}</span>
        </div>
      )}

      {/* Secondary Responsive Navigation Bar inside Page 4 */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3">
        {isSupervisorOrAdmin && (
          <button
            onClick={() => setActiveTab('approvals')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${activeTab === 'approvals'
              ? 'bg-red-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
              }`}
          >
            <CheckSquare className="h-4 w-4" />
            <span>Approvals</span>
            {pendingApps.length > 0 && (
              <span
                className={`ml-1 rounded-full px-1.5 py-0.2 text-[10px] font-bold ${activeTab === 'approvals'
                  ? 'bg-white text-red-600'
                  : 'bg-red-600 text-white'
                  }`}
              >
                {pendingApps.length}
              </span>
            )}
          </button>
        )}

        <button
          onClick={() => setActiveTab('calendar')}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${activeTab === 'calendar'
            ? 'bg-red-600 text-white shadow-sm'
            : 'text-slate-600 hover:bg-slate-100'
            }`}
        >
          <Calendar className="h-4 w-4" />
          <span>Team Schedule</span>
        </button>

        {isSupervisorOrAdmin && (
          <button
            onClick={() => setActiveTab('team-capacity')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${activeTab === 'team-capacity'
              ? 'bg-red-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
              }`}
          >
            <ShieldAlert className="h-4 w-4" />
            <span>Team Capacity</span>
          </button>
        )}

        {isSupervisorOrAdmin && (
          <button
            onClick={() => setActiveTab('employees')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${activeTab === 'employees'
              ? 'bg-red-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
              }`}
          >
            <Users className="h-4 w-4" />
            <span>Team Directory</span>
          </button>
        )}

        <button
          onClick={() => setActiveTab('holidays')}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${activeTab === 'holidays'
            ? 'bg-red-600 text-white shadow-sm'
            : 'text-slate-600 hover:bg-slate-100'
            }`}
        >
          <Flag className="h-4 w-4" />
          <span>Public Holidays</span>
        </button>

        {isAdmin && (
          <button
            onClick={() => setActiveTab('leave-types')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${activeTab === 'leave-types'
              ? 'bg-red-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
              }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>Leave Policies</span>
          </button>
        )}

        {isSupervisorOrAdmin && (
          <button
            onClick={() => setActiveTab('adjust-balance')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${activeTab === 'adjust-balance'
              ? 'bg-red-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
              }`}
          >
            <Scale className="h-4 w-4" />
            <span>Balance Adjustments</span>
          </button>
        )}

        {isSupervisorOrAdmin && (
          <button
            onClick={() => setActiveTab('quarterly')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${activeTab === 'quarterly'
              ? 'bg-red-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
              }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>Quarterly Compliance</span>
          </button>
        )}

        {isSupervisorOrAdmin && (
          <button
            onClick={() => setActiveTab('reports')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${activeTab === 'reports'
              ? 'bg-red-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
              }`}
          >
            <BarChart3 className="h-4 w-4" />
            <span>Utilization Reports</span>
          </button>
        )}

        {isAdmin && (
          <button
            onClick={() => setActiveTab('audit-logs')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${activeTab === 'audit-logs'
              ? 'bg-red-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
              }`}
          >
            <ShieldCheck className="h-4 w-4" />
            <span>Audit Trail</span>
          </button>
        )}
      </div>

      {/* SUBVIEW 1: APPROVALS */}
      {activeTab === 'approvals' && isSupervisorOrAdmin && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900">Pending Leave Approvals</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Review and action leave applications from customer support agents and direct reports.
              </p>
            </div>
            <span className="self-start sm:self-auto shrink-0 rounded-full bg-red-50 text-red-700 px-3 py-1 text-xs font-bold border border-red-200">
              {pendingApps.length} Pending Actions
            </span>
          </div>

          {loading ? (
            <div className="p-12 text-center text-xs text-slate-500">Loading pending requests...</div>
          ) : pendingApps.length === 0 ? (
            <div className="p-12 text-center text-slate-500">
              <CheckCircle className="h-10 w-10 text-emerald-500 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-800">Inbox Zero</p>
              <p className="text-xs text-slate-500 mt-1">
                All submitted leave requests have been reviewed and actioned.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {pendingApps.map((app) => (
                <div key={app.id} className="p-4 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4 hover:bg-slate-50/70 transition">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-red-600 bg-red-50 px-2 py-0.5 rounded border border-red-200">
                        {app.application_number}
                      </span>
                      <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                        {app.status.replace('_', ' ')}
                      </span>
                    </div>

                    <div className="text-sm font-bold text-slate-900 break-all">
                      Employee ID: {app.employee_id}
                    </div>

                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2 sm:gap-3 break-words">
                      <span>📅 {app.start_date} to {app.end_date}</span>
                      <span>•</span>
                      <span className="font-bold text-red-600">{app.total_days} Working Days</span>
                      <span>•</span>
                      <span className="italic break-words">"{app.reason}"</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      onClick={() => {
                        setModalApp(app);
                        setModalAction('APPROVED');
                        setComment('');
                      }}
                      className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 shadow-sm transition"
                    >
                      <Check className="h-4 w-4" />
                      <span>Authorize</span>
                    </button>
                    <button
                      onClick={() => {
                        setModalApp(app);
                        setModalAction('REJECTED');
                        setComment('');
                      }}
                      className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-4 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 transition"
                    >
                      <X className="h-4 w-4" />
                      <span>Decline</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUBVIEW 2: TEAM SCHEDULE / CALENDAR */}
      {activeTab === 'calendar' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-6 shadow-sm">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Users className="h-5 w-5 text-red-600 shrink-0" />
                Team Coverage & Leave Schedule
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Monitor customer experience staffing levels and detect overlapping leave requests.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={calStartDate}
                onChange={(e) => setCalStartDate(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800"
              />
              <span className="text-xs text-slate-500">to</span>
              <input
                type="date"
                value={calEndDate}
                onChange={(e) => setCalEndDate(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800"
              />
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            {loading ? (
              <div className="p-12 text-center text-xs text-slate-500">Loading schedule...</div>
            ) : calendarEvents.length === 0 ? (
              <div className="p-12 text-center text-slate-500">
                <Calendar className="h-10 w-10 text-slate-400 mx-auto mb-2" />
                <p className="text-sm font-bold text-slate-800">No scheduled leaves in this date window</p>
                <p className="text-xs text-slate-500 mt-1">Full team support presence active.</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {calendarEvents.map((ev, idx) => (
                  <div key={idx} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-red-600 bg-red-50 px-2 py-0.5 rounded border border-red-200 shrink-0">
                          {ev.status}
                        </span>
                        <span className="text-sm font-bold text-slate-900 break-all">
                          Employee: {ev.employee_id}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2 sm:gap-3">
                        <span>📅 {ev.start_date} to {ev.end_date}</span>
                        <span>•</span>
                        <strong className="text-slate-800">{ev.days} working days</strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBVIEW: TEAM CAPACITY & CONTINUITY CONTROL */}
      {activeTab === 'team-capacity' && isSupervisorOrAdmin && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-amber-500 to-indigo-600" />
            <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900">CX Team Capacity & Continuity Control</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Live operational staffing limits, concurrent leave thresholds, and business continuity thresholds for HBM Customer Experience teams.
                </p>
              </div>
            </div>

            <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-6">
              {teams.map((t) => {
                const cov = teamCoverages.find((c) => c.team_id === t.id);
                return (
                  <div
                    key={t.id}
                    className={`rounded-2xl border p-4 sm:p-5 space-y-4 transition-all min-w-0 ${cov?.has_shortage_today
                      ? 'border-amber-300 bg-amber-50/40 shadow-sm'
                      : 'border-slate-200 bg-slate-50/50 hover:shadow-md'
                      }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-base font-black text-slate-900 tracking-tight break-words">{t.name}</h4>
                          <span className="rounded-md bg-slate-200 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700 shrink-0">
                            {t.code}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {t.members?.length || 0} departmental member{t.members?.length === 1 ? '' : 's'}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${t.is_capacity_active
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-600'
                          }`}
                      >
                        {t.is_capacity_active ? 'Active Rules' : 'Inactive'}
                      </span>
                    </div>

                    {/* Operational Limits */}
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div className="rounded-xl border border-slate-200 bg-white p-3 text-center">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Max Leave</span>
                        <div className="text-xl font-black text-slate-900 mt-0.5">
                          {t.max_concurrent_leave}
                        </div>
                        <span className="text-[10px] text-slate-500">simultaneous</span>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white p-3 text-center">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Min Duty</span>
                        <div className="text-xl font-black text-slate-900 mt-0.5">
                          {t.min_active_staff}
                        </div>
                        <span className="text-[10px] text-slate-500">active staff</span>
                      </div>
                    </div>

                    {/* Today Coverage Metrics */}
                    {cov && (
                      <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2 text-xs">
                        <div className="flex items-center justify-between text-slate-600">
                          <span>Staff Available Today:</span>
                          <strong className="text-slate-900">{cov.available_today} / {cov.total_members}</strong>
                        </div>
                        <div className="flex items-center justify-between text-slate-600">
                          <span>On Approved Leave Today:</span>
                          <strong className={cov.on_leave_today > 0 ? 'text-amber-600' : 'text-slate-900'}>
                            {cov.on_leave_today}
                          </strong>
                        </div>
                        {cov.has_shortage_today && (
                          <div className="flex items-center gap-1.5 text-amber-700 bg-amber-100/80 rounded-lg p-2 font-bold text-[11px]">
                            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                            <span>Staffing Shortage Alert Today!</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Member Roster */}
                    <div className="space-y-1.5 pt-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Team Roster</span>
                      <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                        {t.members && t.members.length > 0 ? (
                          t.members.map((m) => (
                            <div
                              key={m.id}
                              className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 text-[11px] border border-slate-100"
                            >
                              <span className="font-semibold text-slate-800 truncate min-w-0">
                                {m.first_name} {m.last_name}
                              </span>
                              <span className="font-mono text-[10px] text-slate-400 shrink-0">{m.employee_code}</span>
                            </div>
                          ))
                        ) : (
                          <p className="text-[11px] italic text-slate-400">No members assigned.</p>
                        )}
                      </div>
                    </div>

                    {/* Admin Edit Trigger */}
                    {isAdmin && (
                      <button
                        onClick={() => {
                          setEditingTeam(t);
                          setEditMaxLeave(t.max_concurrent_leave);
                          setEditMinStaff(t.min_active_staff);
                          setEditIsActive(t.is_capacity_active);
                        }}
                        className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 transition shadow-sm"
                      >
                        <Settings className="h-3.5 w-3.5 text-slate-500" />
                        <span>Configure Rules</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Phase 9: Capacity Forecasting Hub */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 via-indigo-600 to-purple-600" />
            <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900">Prospective Staffing Shortage Forecast</h3>
                  <span className="rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold px-2 py-0.5 uppercase tracking-wide shrink-0">
                    Live Predictive Engine
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Identifies projected capacity breaches across working days for 30, 60, or 90 day planning horizons.
                </p>
              </div>

              {/* Horizon Selector */}
              <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200 self-start sm:self-auto shrink-0">
                {([30, 60, 90] as const).map((h) => (
                  <button
                    key={h}
                    onClick={() => {
                      setForecastHorizon(h);
                      loadForecast(h);
                    }}
                    className={`rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-bold transition whitespace-nowrap ${forecastHorizon === h
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    Next {h} Days
                  </button>
                ))}
              </div>
            </div>

            <div className="p-4 sm:p-6">
              {loadingForecast ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  <RefreshCw className="h-5 w-5 animate-spin mx-auto text-red-600 mb-2" />
                  <span>Computing prospective staffing availability across calendar working dates...</span>
                </div>
              ) : forecastData ? (
                <div className="space-y-6">
                  {/* Summary Bar */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 min-w-0">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Forecast Horizon</span>
                      <div className="text-sm sm:text-base font-extrabold text-slate-900 mt-0.5 break-words">
                        {forecastData.start_date} → {forecastData.end_date}
                      </div>
                      <span className="text-[11px] text-slate-500">{forecastData.total_working_days} working days evaluated</span>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 min-w-0">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Teams Monitored</span>
                      <div className="text-sm sm:text-base font-extrabold text-slate-900 mt-0.5">
                        {forecastData.teams.length} HBM CX Teams
                      </div>
                      <span className="text-[11px] text-slate-500">OUTBOUND, INFOBIP, EMAIL</span>
                    </div>

                    <div className={`rounded-xl border p-4 min-w-0 ${forecastData.has_shortages
                      ? 'border-amber-300 bg-amber-50 text-amber-950'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-950'
                      }`}>
                      <span className="text-[10px] font-bold uppercase tracking-wider opacity-60">Prospective Shortages</span>
                      <div className="text-sm sm:text-base font-extrabold mt-0.5">
                        {forecastData.total_shortages_count} breach date{forecastData.total_shortages_count === 1 ? '' : 's'}
                      </div>
                      <span className="text-[11px] opacity-80">
                        {forecastData.has_shortages ? 'Action required by supervisors' : 'All teams well-staffed'}
                      </span>
                    </div>
                  </div>

                  {/* Daily Breach Details by Team */}
                  {forecastData.has_shortages ? (
                    <div className="space-y-4">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                        Projected Staffing Shortage Incidents
                      </h4>
                      {forecastData.teams
                        .filter((t) => t.daily_breaches.length > 0)
                        .map((t) => (
                          <div key={t.team_id} className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4 sm:p-5 space-y-3">
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <h5 className="font-extrabold text-slate-900">{t.team_name}</h5>
                                <span className="rounded bg-amber-200 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-900">
                                  {t.daily_breaches.length} shortage day{t.daily_breaches.length === 1 ? '' : 's'}
                                </span>
                              </div>
                              <span className="text-xs text-slate-600">
                                Max allowed leave: <strong>{t.max_concurrent_leave}</strong> | Min duty: <strong>{t.min_active_staff}</strong>
                              </span>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                              {t.daily_breaches.map((b) => (
                                <div key={b.date} className="rounded-xl border border-amber-300 bg-white p-3.5 space-y-2 text-xs shadow-sm min-w-0">
                                  <div className="flex items-center justify-between gap-2">
                                    <strong className="text-slate-900">{b.date} ({b.day_name.slice(0, 3)})</strong>
                                    <span className="rounded px-2 py-0.5 text-[10px] font-bold bg-red-100 text-red-800 shrink-0">
                                      {b.concurrent_breach ? 'Over Limit' : 'Low Duty'}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between text-slate-600 text-[11px]">
                                    <span>Simultaneous Absent:</span>
                                    <strong className="text-red-600">{b.absent_count} / {b.total_members}</strong>
                                  </div>
                                  <div className="flex items-center justify-between text-slate-600 text-[11px]">
                                    <span>Projected Active Staff:</span>
                                    <strong className={b.projected_active_staff < b.min_active_staff ? 'text-amber-700' : 'text-slate-800'}>
                                      {b.projected_active_staff} (req {b.min_active_staff})
                                    </strong>
                                  </div>
                                  <div className="pt-1 border-t border-slate-100 text-[10px] text-slate-500">
                                    <span className="font-semibold text-slate-700">Scheduled: </span>
                                    {b.absent_employees.map((e) => e.employee_name).join(', ')}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center text-xs text-emerald-900">
                      <CheckCircle className="h-8 w-8 text-emerald-600 mx-auto mb-2" />
                      <p className="font-bold text-emerald-950 text-sm">Optimal Operational Coverage</p>
                      <p className="text-emerald-800 mt-1">
                        No team staffing shortages or concurrent leave threshold breaches are projected for the next {forecastHorizon} days based on approved and pending leave records.
                      </p>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* SUBVIEW 3: TEAM DIRECTORY */}
      {activeTab === 'employees' && isSupervisorOrAdmin && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900">CX Team Directory</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Customer support representatives and reporting hierarchy.
              </p>
            </div>
            {isAdmin && (
              <button
                onClick={() => setIsNewEmpModal(true)}
                className="self-start sm:self-auto shrink-0 flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-red-700 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Employee</span>
              </button>
            )}
          </div>

          {/* Mobile Card Layout */}
          <div className="md:hidden divide-y divide-slate-100">
            {employees.map((emp) => {
              const empTeam = teams.find((t) => t.id === emp.team_id);
              const activeFlag = emp.is_active !== false;
              return (
                <div key={emp.id} className="p-4 space-y-3 hover:bg-slate-50/70">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-[11px] font-bold text-red-600">
                        {emp.employee_code}
                      </span>
                      <div className="text-sm font-bold text-slate-900 break-words">
                        {emp.first_name} {emp.last_name}
                      </div>
                      {emp.email && (
                        <div className="text-[11px] text-slate-500 break-all">{emp.email}</div>
                      )}
                    </div>
                    <span
                      className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold border ${activeFlag
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                    >
                      <UserCheck className="h-3 w-3" />
                      {activeFlag ? 'Active' : 'Inactive'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                    <span>
                      <strong className="text-slate-700">Team:</strong>{' '}
                      {empTeam ? empTeam.name : 'Unassigned'}
                    </span>
                    <span className="font-mono text-slate-500">{emp.role || 'CALL_CENTER'}</span>
                    <span>
                      <strong className="text-slate-700">Hired:</strong> {emp.hire_date || '—'}
                    </span>
                  </div>

                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => openEditEmployee(emp)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <Edit2 className="h-3 w-3" />
                        <span>Edit</span>
                      </button>
                      {user?.id !== emp.user_id && user?.employee_id !== emp.id && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleToggleEmpStatus(emp)}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${activeFlag
                              ? 'border-amber-200 text-amber-700 hover:bg-amber-50'
                              : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                              }`}
                          >
                            {activeFlag ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeletingEmp(emp);
                              setDeleteConflictMsg(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50"
                            title="Permanently delete employee"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Delete</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop / Tablet Table Layout */}
          <div className="hidden md:block w-full overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100">
                <tr>
                  <th className="px-4 py-3.5">Code</th>
                  <th className="px-4 py-3.5">Name & Email</th>
                  <th className="px-4 py-3.5">Team / Role</th>
                  <th className="hidden xl:table-cell px-4 py-3.5">Hire Date</th>
                  <th className="px-4 py-3.5">Status</th>
                  {isAdmin && <th className="px-4 py-3.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                {employees.map((emp) => {
                  const empTeam = teams.find((t) => t.id === emp.team_id);
                  const activeFlag = emp.is_active !== false;
                  return (
                    <tr key={emp.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3.5 font-mono font-bold text-red-600 whitespace-nowrap">{emp.employee_code}</td>
                      <td className="px-4 py-3.5 min-w-0">
                        <div className="font-bold text-slate-900">
                          {emp.first_name} {emp.last_name}
                        </div>
                        {emp.email && (
                          <div className="text-[11px] text-slate-500 break-all">{emp.email}</div>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-slate-800">
                          {empTeam ? empTeam.name : 'Unassigned'}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">{emp.role || 'CALL_CENTER'}</div>
                      </td>
                      <td className="hidden xl:table-cell px-4 py-3.5 text-slate-500 whitespace-nowrap">{emp.hire_date || '—'}</td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold border ${activeFlag
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                        >
                          <UserCheck className="h-3 w-3" />
                          {activeFlag ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3.5 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditEmployee(emp)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              <Edit2 className="h-3 w-3" />
                              <span>Edit</span>
                            </button>
                            {user?.id !== emp.user_id && user?.employee_id !== emp.id && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleEmpStatus(emp)}
                                  className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${activeFlag
                                    ? 'border-amber-200 text-amber-700 hover:bg-amber-50'
                                    : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                                    }`}
                                >
                                  {activeFlag ? 'Deactivate' : 'Activate'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeletingEmp(emp);
                                    setDeleteConflictMsg(null);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50"
                                  title="Permanently delete employee"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  <span>Delete</span>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBVIEW 4: PUBLIC HOLIDAYS */}
      {activeTab === 'holidays' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900">Public & Company Holidays</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Official holiday calendar auto-excluded from business day calculation.
              </p>
            </div>
            {isAdmin && (
              <button
                onClick={() => setIsNewHolidayModal(true)}
                className="self-start sm:self-auto shrink-0 flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-red-700 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Holiday</span>
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {holidays.map((h) => (
              <div key={h.id} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2 rounded-xl bg-red-50 text-red-600 shrink-0">
                    <Flag className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-slate-900 break-words">{h.name}</h4>
                    <p className="text-xs text-slate-500">Date: {h.holiday_date}</p>
                  </div>
                </div>
                <span className="self-start sm:self-auto shrink-0 rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-700">
                  {h.is_recurring ? 'Annual Recurring' : 'One-Time'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUBVIEW 5: LEAVE POLICIES */}
      {activeTab === 'leave-types' && isAdmin && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-4 sm:p-6 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900">Leave Policies & Allocation Rules</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Standard entitlement policies, attachment requirements, and multi-tier approval rules.
            </p>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100">
                <tr>
                  <th className="px-4 py-3.5">Code</th>
                  <th className="px-4 py-3.5">Name</th>
                  <th className="px-4 py-3.5">Annual Days</th>
                  <th className="px-4 py-3.5">Type</th>
                  <th className="px-4 py-3.5">Attachment Rule</th>
                  <th className="px-4 py-3.5">Approval Flow</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                {leaveTypes.map((lt) => (
                  <tr key={lt.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3.5 font-mono font-bold text-red-600 whitespace-nowrap">{lt.code}</td>
                    <td className="px-4 py-3.5 font-bold text-slate-900">{lt.name}</td>
                    <td className="px-4 py-3.5 font-extrabold text-slate-800 whitespace-nowrap">{lt.annual_days} days</td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span className="rounded bg-emerald-50 text-emerald-800 px-2 py-0.5 text-[10px] font-bold">
                        {lt.is_paid ? 'PAID' : 'UNPAID'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-slate-600">
                      {lt.requires_attachment ? 'Mandatory Proof' : 'Optional'}
                    </td>
                    <td className="px-4 py-3.5 text-slate-600">
                      {lt.requires_admin_final_approval ? 'Supervisor + HR Admin' : 'Supervisor Only'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBVIEW 6: BALANCE ADJUSTMENTS & POLICY ALLOCATION */}
      {activeTab === 'adjust-balance' && isSupervisorOrAdmin && (
        <div className="space-y-6 max-w-2xl mx-auto">
          {/* Card A: Policy-Driven Annual Allocation */}
          {isAdmin && (
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
              <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
              <div className="p-6">
                <h3 className="text-base font-bold text-slate-900">
                  Allocate Configured Leave Policy Entitlements
                </h3>
                <p className="text-xs text-slate-500 mt-1 mb-5">
                  Allocate legitimate annual leave balances to staff members based strictly on the configured active leave policies.
                </p>

                <form onSubmit={handleAllocatePolicy} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                        Allocation Target Scope
                      </label>
                      <select
                        value={allocScope}
                        onChange={(e: any) => setAllocScope(e.target.value)}
                        className="block w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900"
                      >
                        <option value="ALL">All Active Staff Members</option>
                        <option value="SPECIFIC">Single Employee</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                        Leave Year
                      </label>
                      <input
                        type="number"
                        required
                        value={allocYear}
                        onChange={(e) => setAllocYear(Number(e.target.value))}
                        className="block w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900"
                      />
                    </div>
                  </div>

                  {allocScope === 'SPECIFIC' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                        Select Staff Member
                      </label>
                      <select
                        value={allocEmpId}
                        onChange={(e) => setAllocEmpId(e.target.value)}
                        className="block w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900"
                      >
                        <option value="">Choose employee...</option>
                        {employees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.first_name} {emp.last_name} ({emp.employee_code})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="pt-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={submittingAlloc}
                      className="rounded-xl bg-red-600 px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-red-700 disabled:opacity-50 transition"
                    >
                      {submittingAlloc ? 'Allocating...' : `Execute ${allocYear} Policy Allocation`}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Card B: Manual Adjustment */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-6">
              <h3 className="text-base font-bold text-slate-900">Manual Leave Balance Adjustment</h3>
              <p className="text-xs text-slate-500 mt-1 mb-6">
                Credit or debit an employee's leave balance. Reason is immutably logged into the audit trail.
              </p>

              <form onSubmit={handleAdjustBalance} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    Select Employee
                  </label>
                  <select
                    required
                    value={adjEmpId}
                    onChange={(e) => setAdjEmpId(e.target.value)}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900"
                  >
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.first_name} {emp.last_name} ({emp.employee_code})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                      Leave Category
                    </label>
                    <select
                      required
                      value={adjTypeId}
                      onChange={(e) => setAdjTypeId(e.target.value)}
                      className="block w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900"
                    >
                      {leaveTypes.map((lt) => (
                        <option key={lt.id} value={lt.id}>
                          {lt.name} ({lt.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                      Days (+ / -)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      required
                      value={adjDays}
                      onChange={(e) => setAdjDays(e.target.value)}
                      className="block w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                      Target Year
                    </label>
                    <input
                      type="number"
                      required
                      value={adjYear}
                      onChange={(e) => setAdjYear(Number(e.target.value))}
                      className="block w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    Reason for Adjustment (Recorded in Audit Trail)
                  </label>
                  <input
                    type="text"
                    required
                    value={adjReason}
                    onChange={(e) => setAdjReason(e.target.value)}
                    placeholder="e.g. Compensatory off awarded by management"
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900"
                  />
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={submittingAdj}
                    className="rounded-xl bg-red-600 px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-red-700 disabled:opacity-50"
                  >
                    {submittingAdj ? 'Adjusting...' : 'Commit Balance Adjustment'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* SUBVIEW 7: QUARTERLY COMPLIANCE */}
      {activeTab === 'quarterly' && isSupervisorOrAdmin && (
        <AdminQuarterlyComplianceTab isAdmin={isAdmin} />
      )}

      {/* SUBVIEW 7: UTILIZATION REPORTS */}
      {activeTab === 'reports' && isSupervisorOrAdmin && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-4 sm:p-6 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900">Department Leave Utilization Summary</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Cumulative approved leave days taken across all active staff.
            </p>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100">
                <tr>
                  <th className="px-4 py-3">Employee Code</th>
                  <th className="px-4 py-3">Employee Name</th>
                  <th className="px-4 py-3 text-right">Authorized Leave Days Taken</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                {reports.map((r) => (
                  <tr key={r.employee_code} className="hover:bg-slate-50">
                    <td className="px-4 py-3.5 font-mono font-bold text-red-600 whitespace-nowrap">{r.employee_code}</td>
                    <td className="px-4 py-3.5 text-slate-900 font-bold">{r.employee_name}</td>
                    <td className="px-4 py-3.5 text-right font-black text-slate-900 whitespace-nowrap">
                      {r.approved_days_taken} days
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBVIEW 8: AUDIT TRAIL */}
      {activeTab === 'audit-logs' && isAdmin && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-4 sm:p-6 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900">System Audit Trail</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Immutable ledger of all application submissions, approvals, rejections, and balance adjustments.
            </p>
          </div>

          {/* Mobile Card Layout */}
          <div className="md:hidden divide-y divide-slate-100">
            {auditLogs.map((log) => (
              <div key={log.id} className="p-4 space-y-2 hover:bg-slate-50/70 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-800">
                    {log.action_label || log.action.replace(/_/g, ' ')}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {new Date(log.created_at).toLocaleString()}
                  </span>
                </div>
                <div className="font-semibold text-slate-900 break-words">
                  {log.entity_label || log.entity_name}
                  <span className="ml-2 text-[10px] font-medium text-slate-500 uppercase">
                    ({log.entity_type_label || log.entity_name})
                  </span>
                </div>
                <p className="text-slate-600 leading-relaxed break-words">
                  {log.summary || 'Action recorded.'}
                </p>
                {log.actor_name && (
                  <div className="text-[11px] text-slate-400">
                    By: <span className="font-medium text-slate-600">{log.actor_name}</span>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Desktop / Tablet Table Layout */}
          <div className="hidden md:block w-full overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100">
                <tr>
                  <th className="px-4 py-3">Date & Performed By</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Affected Record</th>
                  <th className="px-4 py-3">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50 align-top">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="text-[11px] font-semibold text-slate-700">
                        {new Date(log.created_at).toLocaleString()}
                      </div>
                      {log.actor_name && (
                        <div className="text-[11px] text-slate-500 mt-0.5">{log.actor_name}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-800">
                        {log.action_label || log.action.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 min-w-[180px]">
                      <div className="font-bold text-slate-900 break-words">
                        {log.entity_label || log.entity_name}
                      </div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mt-0.5">
                        {log.entity_type_label || log.entity_name}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600 leading-relaxed break-words max-w-md">
                      {log.summary || 'Action recorded.'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: APPROVE / REJECT WITH COMMENT */}
      {modalApp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900">
                  {modalAction === 'APPROVED' ? 'Authorize Application' : 'Decline Application'}
                </h3>
                <button
                  onClick={() => setModalApp(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleActionSubmit} className="mt-4 space-y-4">
                <div className="bg-slate-50 p-3.5 rounded-xl text-xs space-y-1">
                  <div>
                    <span className="text-slate-400 font-semibold">Reference: </span>
                    <strong className="text-red-600 font-mono">{modalApp.application_number}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 font-semibold">Duration: </span>
                    <strong className="text-slate-800">
                      {modalApp.start_date} to {modalApp.end_date} ({modalApp.total_days} days)
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400 font-semibold">Reason: </span>
                    <span className="text-slate-700 italic">"{modalApp.reason}"</span>
                  </div>
                </div>

                {modalDocs.length > 0 && (
                  <div className="space-y-1.5 text-xs">
                    <span className="block font-semibold text-slate-700 uppercase">Supporting Documents</span>
                    {modalDocs.map((doc) => (
                      <div
                        key={doc.id}
                        className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
                      >
                        <div className="flex items-center gap-2 truncate">
                          <Paperclip className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                          <span className="font-semibold text-slate-800 truncate">{doc.original_name}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => leaveService.downloadDocument(doc.id, doc.original_name)}
                          className="inline-flex items-center gap-1 rounded-lg bg-white border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          <Download className="h-3 w-3" />
                          <span>Download</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                    {modalAction === 'APPROVED' ? 'Optional Notes' : 'Mandatory Reason for Decline *'}
                  </label>
                  <textarea
                    rows={3}
                    required={modalAction === 'REJECTED'}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder={
                      modalAction === 'APPROVED'
                        ? 'Approval granted with standard coverage handover...'
                        : 'Explain why this leave application is declined...'
                    }
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900 focus:bg-white"
                  />
                </div>

                {overrideConflict && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-2">
                    <div className="flex items-center gap-2 font-bold text-amber-950">
                      <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                      <span>Capacity Limit Exceeded</span>
                    </div>
                    <p className="text-[11px] text-amber-800">{overrideConflict}</p>
                    <div className="pt-1">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-amber-950 mb-1">
                        Mandatory Business Justification for Override *
                      </label>
                      <textarea
                        rows={2}
                        required
                        value={overrideJustification}
                        onChange={(e) => setOverrideJustification(e.target.value)}
                        placeholder="Provide executive or business continuity justification for overriding team capacity limits..."
                        className="w-full rounded-lg border border-amber-300 bg-white p-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-amber-500"
                      />
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setModalApp(null);
                      setOverrideConflict(null);
                      setOverrideJustification('');
                    }}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={processingAction}
                    className={`rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-sm transition ${modalAction === 'APPROVED'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-red-600 hover:bg-red-700'
                      }`}
                  >
                    {processingAction
                      ? 'Processing...'
                      : modalAction === 'APPROVED'
                        ? (overrideConflict ? 'Authorize with Capacity Override' : 'Confirm Authorization')
                        : 'Confirm Decline'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ADD EMPLOYEE */}
      {isNewEmpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl border border-slate-200">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-4 sm:p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900">Register CX Employee</h3>
                <button onClick={() => setIsNewEmpModal(false)} className="rounded-lg p-1.5 text-slate-400">
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleCreateEmployee} className="mt-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold text-slate-700 uppercase">First Name</label>
                    <input
                      type="text"
                      required
                      value={empFirst}
                      onChange={(e) => setEmpFirst(e.target.value)}
                      className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 uppercase">Last Name</label>
                    <input
                      type="text"
                      required
                      value={empLast}
                      onChange={(e) => setEmpLast(e.target.value)}
                      className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 uppercase">Email</label>
                  <input
                    type="email"
                    required
                    value={empEmail}
                    onChange={(e) => setEmpEmail(e.target.value)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 uppercase">Initial Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={empPass}
                    onChange={(e) => setEmpPass(e.target.value)}
                    placeholder="Strong temporary password (min 10 chars in production)"
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold text-slate-700 uppercase">Employee Code (Optional)</label>
                    <input
                      type="text"
                      value={empCode}
                      onChange={(e) => setEmpCode(e.target.value)}
                      placeholder="Auto-generated if blank"
                      className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 uppercase">Hire Date</label>
                    <input
                      type="date"
                      required
                      value={empHireDate}
                      onChange={(e) => setEmpHireDate(e.target.value)}
                      className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold text-slate-700 uppercase">Role</label>
                    <select
                      value={empRole}
                      onChange={(e: any) => setEmpRole(e.target.value)}
                      className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                    >
                      <option value="CALL_CENTER">CALL_CENTER (CX Staff Agent)</option>
                      <option value="SUPERVISOR">SUPERVISOR (Team Lead)</option>
                      <option value="ADMIN">ADMIN (HR / Operations)</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 uppercase">Assign CX Team</label>
                    <select
                      value={empTeamId}
                      onChange={(e) => setEmpTeamId(e.target.value)}
                      className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                    >
                      <option value="">Unassigned / Department-wide</option>
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.code})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 uppercase">Assign Supervisor</label>
                  <select
                    value={empSupervisor}
                    onChange={(e) => setEmpSupervisor(e.target.value)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                  >
                    <option value="">None (Direct Reporting to Admin)</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.first_name} {emp.last_name} ({emp.employee_code})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={creatingEmp}
                    onClick={() => setIsNewEmpModal(false)}
                    className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-700 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingEmp}
                    className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {creatingEmp ? 'Creating & Sending Email...' : 'Create Employee'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: EDIT EMPLOYEE */}
      {editingEmp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl border border-slate-200">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-4 sm:p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Edit Employee Profile</h3>
                  <p className="text-xs font-mono text-red-600">{editingEmp.employee_code}</p>
                </div>
                <button onClick={() => setEditingEmp(null)} className="rounded-lg p-1.5 text-slate-400">
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleUpdateEmployee} className="mt-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold text-slate-700 uppercase">First Name</label>
                    <input
                      type="text"
                      required
                      value={editEmpFirst}
                      onChange={(e) => setEditEmpFirst(e.target.value)}
                      className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 uppercase">Last Name</label>
                    <input
                      type="text"
                      required
                      value={editEmpLast}
                      onChange={(e) => setEditEmpLast(e.target.value)}
                      className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 uppercase">Email Address</label>
                  <input
                    type="email"
                    required
                    value={editEmpEmail}
                    onChange={(e) => setEditEmpEmail(e.target.value)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold text-slate-700 uppercase">Role</label>
                    <select
                      value={editEmpRole}
                      onChange={(e: any) => setEditEmpRole(e.target.value)}
                      className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                    >
                      <option value="CALL_CENTER">CALL_CENTER (CX Staff Agent)</option>
                      <option value="SUPERVISOR">SUPERVISOR (Team Lead)</option>
                      <option value="ADMIN">ADMIN (HR / Operations)</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 uppercase">Assigned CX Team</label>
                    <select
                      value={editEmpTeamId}
                      onChange={(e) => setEditEmpTeamId(e.target.value)}
                      className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                    >
                      <option value="">Unassigned / Department-wide</option>
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.code})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 uppercase">Assigned Supervisor</label>
                  <select
                    value={editEmpSupervisor}
                    onChange={(e) => setEditEmpSupervisor(e.target.value)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                  >
                    <option value="">None (Direct Reporting to Admin)</option>
                    {employees
                      .filter((e) => e.id !== editingEmp.id)
                      .map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.first_name} {emp.last_name} ({emp.employee_code})
                        </option>
                      ))}
                  </select>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={updatingEmp}
                    onClick={() => setEditingEmp(null)}
                    className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-700 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={updatingEmp}
                    className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {updatingEmp ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ADD PUBLIC HOLIDAY */}
      {isNewHolidayModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900">Add Public Holiday</h3>
                <button
                  onClick={() => setIsNewHolidayModal(false)}
                  className="rounded-lg p-1.5 text-slate-400"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleCreateHoliday} className="mt-4 space-y-3 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 uppercase">Holiday Name</label>
                  <input
                    type="text"
                    required
                    value={holidayName}
                    onChange={(e) => setHolidayName(e.target.value)}
                    placeholder="e.g. Independence Day"
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 uppercase">Date</label>
                  <input
                    type="date"
                    required
                    value={holidayDate}
                    onChange={(e) => setHolidayDate(e.target.value)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="holiday-recurring"
                    checked={holidayRecurring}
                    onChange={(e) => setHolidayRecurring(e.target.checked)}
                    className="rounded text-red-600"
                  />
                  <label htmlFor="holiday-recurring" className="text-slate-700 font-medium">
                    Annual Recurring Holiday
                  </label>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setIsNewHolidayModal(false)}
                    className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700"
                  >
                    Save Holiday
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
      {/* MODAL: EDIT TEAM CAPACITY */}
      {editingTeam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-amber-500 to-indigo-600" />
            <div className="p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Configure Capacity Rules</h3>
                  <p className="text-xs text-slate-500">{editingTeam.name} ({editingTeam.code})</p>
                </div>
                <button
                  onClick={() => setEditingTeam(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleSaveCapacity} className="mt-4 space-y-4 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 uppercase">
                    Max Concurrent Employees on Leave
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    required
                    value={editMaxLeave}
                    onChange={(e) => setEditMaxLeave(parseInt(e.target.value) || 1)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-sm font-bold text-slate-900"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Maximum staff members permitted on leave simultaneously on any working day.
                  </p>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 uppercase">
                    Min Active Staff Required on Duty
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    required
                    value={editMinStaff}
                    onChange={(e) => setEditMinStaff(parseInt(e.target.value) || 0)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-sm font-bold text-slate-900"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Minimum operational staff required to remain active for business continuity.
                  </p>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <input
                    type="checkbox"
                    id="edit-is-active"
                    checked={editIsActive}
                    onChange={(e) => setEditIsActive(e.target.checked)}
                    className="rounded text-red-600 h-4 w-4"
                  />
                  <label htmlFor="edit-is-active" className="text-xs text-slate-800 font-bold">
                    Enforce Capacity Rules for this Team
                  </label>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setEditingTeam(null)}
                    className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingCapacity}
                    className="rounded-xl bg-red-600 px-4 py-2 font-bold text-white hover:bg-red-700 shadow-sm disabled:opacity-50"
                  >
                    {savingCapacity ? 'Saving...' : 'Save Configuration'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CONFIRM PERMANENT DELETE EMPLOYEE */}
      {deletingEmp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl border border-slate-200">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-rose-500 to-amber-500" />
            <div className="p-6 space-y-4">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-red-50 text-red-600">
                    <Trash2 className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Permanently Delete {deletingEmp.first_name} {deletingEmp.last_name}?
                    </h3>
                    <p className="text-xs text-slate-500 font-mono">
                      {deletingEmp.employee_code} {deletingEmp.email ? `• ${deletingEmp.email}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={deletingLoading}
                  onClick={() => {
                    setDeletingEmp(null);
                    setDeleteConflictMsg(null);
                  }}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {deleteConflictMsg ? (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-amber-900">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    <span>Historical Leave / Approval Records Detected</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-amber-900">{deleteConflictMsg}</p>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 space-y-1.5">
                  <p className="font-semibold text-slate-900">
                    This action cannot be undone.
                  </p>
                  <p className="text-[11px] leading-relaxed text-slate-600">
                    Permanent deletion removes their login, profile, leave balances, and notifications.
                    If this staff member worked here previously and should remain in historical records, use{' '}
                    <strong>Deactivate</strong> instead — inactive staff are automatically excluded from Team Capacity.
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 text-xs">
                <button
                  type="button"
                  disabled={deletingLoading}
                  onClick={() => {
                    setDeletingEmp(null);
                    setDeleteConflictMsg(null);
                  }}
                  className="rounded-xl border border-slate-200 px-3.5 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                {deletingEmp.is_active !== false && (
                  <button
                    type="button"
                    disabled={deletingLoading}
                    onClick={handleDeactivateInstead}
                    className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                  >
                    Deactivate Instead
                  </button>
                )}
                <button
                  type="button"
                  disabled={deletingLoading}
                  onClick={() => handleDeleteEmployee(Boolean(deleteConflictMsg))}
                  className="rounded-xl bg-red-600 px-4 py-2 font-bold text-white hover:bg-red-700 shadow-sm disabled:opacity-50"
                >
                  {deletingLoading
                    ? 'Deleting...'
                    : deleteConflictMsg
                      ? 'Force Permanent Delete'
                      : 'Confirm Delete'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
