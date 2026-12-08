import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  CheckCircle,
  Plus,
  RefreshCw,
  Scale,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import { leaveService } from '../services/api';
import type { AuditLog, Employee, LeaveType, LeaveUtilizationReport } from '../types';

interface AdminManagementViewProps {
  initialSubTab?: 'leave-types' | 'adjust-balance' | 'reports' | 'audit-logs' | 'employees';
}

export const AdminManagementView: React.FC<AdminManagementViewProps> = ({
  initialSubTab = 'reports',
}) => {
  const [subTab, setSubTab] = useState(initialSubTab);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [reports, setReports] = useState<LeaveUtilizationReport[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Balance Adjustment Form State
  const [adjEmpId, setAdjEmpId] = useState('');
  const [adjTypeId, setAdjTypeId] = useState('');
  const [adjDays, setAdjDays] = useState('5.0');
  const [adjYear, setAdjYear] = useState(new Date().getFullYear());
  const [adjReason, setAdjReason] = useState('Performance award credit');
  const [submittingAdj, setSubmittingAdj] = useState(false);

  // New Employee Form State
  const [isNewEmpModal, setIsNewEmpModal] = useState(false);
  const [empEmail, setEmpEmail] = useState('');
  const [empPass, setEmpPass] = useState('Password123!');
  const [empFirst, setEmpFirst] = useState('');
  const [empLast, setEmpLast] = useState('');
  const [empCode, setEmpCode] = useState('');
  const [empRole, setEmpRole] = useState<'CALL_CENTER' | 'SUPERVISOR' | 'ADMIN'>('CALL_CENTER');
  const [empSupervisor, setEmpSupervisor] = useState('');

  const loadData = async () => {
    setLoading(true);
    setStatusMsg(null);
    try {
      const [types, reps, logs, emps] = await Promise.all([
        leaveService.getLeaveTypes(),
        leaveService.getUtilizationReports(),
        leaveService.getAuditLogs(50),
        leaveService.getEmployees(),
      ]);
      setLeaveTypes(types);
      setReports(reps);
      setAuditLogs(logs);
      setEmployees(emps);
      if (emps.length > 0 && !adjEmpId) setAdjEmpId(emps[0].id);
      if (types.length > 0 && !adjTypeId) setAdjTypeId(types[0].id);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleAdjustBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjEmpId || !adjTypeId || !adjDays) return;
    setSubmittingAdj(true);
    setStatusMsg(null);
    try {
      const res = await leaveService.adjustBalance({
        employee_id: adjEmpId,
        leave_type_id: adjTypeId,
        year: Number(adjYear),
        days: Number(adjDays),
        reason: adjReason,
      });
      setStatusMsg({ type: 'success', text: `${res.message}. New Remaining: ${res.new_remaining} days.` });
      loadData();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.response?.data?.detail || 'Failed to adjust balance.' });
    } finally {
      setSubmittingAdj(false);
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    try {
      await leaveService.createEmployee({
        email: empEmail,
        password: empPass,
        first_name: empFirst,
        last_name: empLast,
        employee_code: empCode,
        hire_date: '2025-01-01',
        role: empRole,
        supervisor_id: empSupervisor || null,
      });
      setStatusMsg({ type: 'success', text: `Employee ${empFirst} ${empLast} (${empCode}) created successfully!` });
      setIsNewEmpModal(false);
      setEmpEmail('');
      setEmpFirst('');
      setEmpLast('');
      setEmpCode('');
      loadData();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.response?.data?.detail || 'Failed to create employee.' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Subtab Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setSubTab('reports')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
              subTab === 'reports' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <BarChart3 className="h-4 w-4" />
            <span>Utilization Reports</span>
          </button>

          <button
            onClick={() => setSubTab('adjust-balance')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
              subTab === 'adjust-balance' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Scale className="h-4 w-4" />
            <span>Balance Adjustments</span>
          </button>

          <button
            onClick={() => setSubTab('employees')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
              subTab === 'employees' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Users className="h-4 w-4" />
            <span>Employees ({employees.length})</span>
          </button>

          <button
            onClick={() => setSubTab('leave-types')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
              subTab === 'leave-types' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>Policies & Catalog</span>
          </button>

          <button
            onClick={() => setSubTab('audit-logs')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
              subTab === 'audit-logs' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ShieldCheck className="h-4 w-4" />
            <span>Audit Trail</span>
          </button>
        </div>

        <button
          onClick={loadData}
          className="flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {statusMsg && (
        <div
          className={`flex items-center gap-2.5 rounded-xl border p-4 text-xs font-medium ${
            statusMsg.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {statusMsg.type === 'error' ? <AlertCircle className="h-4 w-4 text-red-600" /> : <CheckCircle className="h-4 w-4 text-emerald-600" />}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* SUBTAB 1: Utilization Reports */}
      {subTab === 'reports' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-6 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900">
              Department Leave Utilization Summary
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Cumulative approved leave days taken across all active staff.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100">
                <tr>
                  <th className="px-6 py-3">Employee Code</th>
                  <th className="px-6 py-3">Employee Name</th>
                  <th className="px-6 py-3 text-right">Authorized Leave Days Taken</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                {reports.map((r) => (
                  <tr key={r.employee_code} className="hover:bg-slate-50">
                    <td className="px-6 py-3.5 font-mono font-bold text-red-600">{r.employee_code}</td>
                    <td className="px-6 py-3.5 text-slate-900 font-bold">{r.employee_name}</td>
                    <td className="px-6 py-3.5 text-right font-black text-slate-900">{r.approved_days_taken} days</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 2: Manual Balance Adjustment */}
      {subTab === 'adjust-balance' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden max-w-2xl mx-auto">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-6">
            <h3 className="text-base font-bold text-slate-900">
              Manual Leave Balance Credit / Debit
            </h3>
            <p className="text-xs text-slate-500 mt-1 mb-6">
              Adjust employee leave balances with an immutable reason written to the audit log.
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
      )}

      {/* SUBTAB 3: Employees List */}
      {subTab === 'employees' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-6 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900">Registered Staff & Supervisors</h3>
              <p className="text-xs text-slate-500 mt-0.5">Manage customer support agents and reporting hierarchy.</p>
            </div>
            <button
              onClick={() => setIsNewEmpModal(true)}
              className="flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-red-700"
            >
              <Plus className="h-4 w-4" />
              <span>Register Employee</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100">
                <tr>
                  <th className="px-6 py-3">Code</th>
                  <th className="px-6 py-3">Name</th>
                  <th className="px-6 py-3">Hire Date</th>
                  <th className="px-6 py-3">Supervisor ID</th>
                  <th className="px-6 py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                {employees.map((emp) => (
                  <tr key={emp.id} className="hover:bg-slate-50">
                    <td className="px-6 py-3.5 font-mono font-bold text-red-600">{emp.employee_code}</td>
                    <td className="px-6 py-3.5 text-slate-900 font-bold">{emp.first_name} {emp.last_name}</td>
                    <td className="px-6 py-3.5 text-slate-500">{emp.hire_date}</td>
                    <td className="px-6 py-3.5 font-mono text-slate-500">{emp.supervisor_id || 'None (Direct Admin)'}</td>
                    <td className="px-6 py-3.5 text-right">
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 border border-emerald-200">
                        <UserCheck className="h-3 w-3" />
                        Active
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 4: Leave Types Catalog */}
      {subTab === 'leave-types' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-6 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900">Standard Leave Types & Policy Catalog</h3>
            <p className="text-xs text-slate-500 mt-0.5">Configured entitlement rules and approval stages.</p>
          </div>

          <div className="divide-y divide-slate-100">
            {leaveTypes.map((lt) => (
              <div key={lt.id} className="p-5 flex items-center justify-between hover:bg-slate-50 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-red-600 bg-red-50 px-2 py-0.5 rounded border border-red-200">
                      {lt.code}
                    </span>
                    <span className="text-sm font-bold text-slate-900">{lt.name}</span>
                    {lt.is_paid ? (
                      <span className="text-[10px] font-bold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded border border-emerald-200">
                        Paid
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200">
                        Unpaid
                      </span>
                    )}
                  </div>
                  <p className="text-slate-500 mt-1">{lt.description || 'Standard policy leave entitlement.'}</p>
                </div>

                <div className="text-right">
                  <div className="text-base font-black text-slate-900">{lt.annual_days} days/year</div>
                  <div className="text-[10px] text-slate-500">
                    {lt.requires_admin_final_approval ? 'Two-stage approval required' : 'Supervisor approval only'}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUBTAB 5: Audit Trail */}
      {subTab === 'audit-logs' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-6 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900">Immutable Audit Trail</h3>
            <p className="text-xs text-slate-500 mt-0.5">Chronological event ledger recording all system transactions.</p>
          </div>

          <div className="divide-y divide-slate-100">
            {auditLogs.map((log) => (
              <div key={log.id} className="p-4 hover:bg-slate-50 text-xs flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-xs text-red-700 bg-red-50 px-2 py-0.5 rounded border border-red-200">
                      {log.action}
                    </span>
                    <span className="text-slate-700 font-bold">{log.entity_name}</span>
                    <span className="font-mono text-slate-400 text-[10px]">{log.entity_id}</span>
                  </div>
                  {log.details && (
                    <div className="font-mono text-[11px] text-slate-500 mt-1 bg-slate-50 p-1.5 rounded">
                      {JSON.stringify(log.details)}
                    </div>
                  )}
                </div>
                <div className="text-right text-[11px] text-slate-400 font-medium shrink-0">
                  {new Date(log.created_at).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Register Employee Modal */}
      {isNewEmpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-6">
              <h3 className="text-base font-bold text-slate-900 mb-4">Register New Staff Member</h3>
              <form onSubmit={handleCreateEmployee} className="space-y-3 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 uppercase">Employee Code</label>
                  <input
                    type="text"
                    required
                    value={empCode}
                    onChange={(e) => setEmpCode(e.target.value)}
                    placeholder="e.g. EMP-1005"
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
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
                    value={empPass}
                    onChange={(e) => setEmpPass(e.target.value)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                  />
                </div>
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
                    onClick={() => setIsNewEmpModal(false)}
                    className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700"
                  >
                    Create Employee
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
