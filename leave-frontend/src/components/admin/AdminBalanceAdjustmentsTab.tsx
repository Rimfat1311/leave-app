import React, { useEffect, useState } from 'react';
import { extractErrorMessage, leaveService } from '../../services/api';
import type { Employee, LeaveType } from '../../types';

interface AdminBalanceAdjustmentsTabProps {
  isAdmin: boolean;
  refreshTrigger: number;
  onStatusMsg: (msg: { type: 'error' | 'success'; text: string } | null) => void;
}

export const AdminBalanceAdjustmentsTab: React.FC<AdminBalanceAdjustmentsTabProps> = ({
  isAdmin,
  refreshTrigger,
  onStatusMsg,
}) => {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [adjEmpId, setAdjEmpId] = useState('');
  const [adjTypeId, setAdjTypeId] = useState('');
  const [adjDays, setAdjDays] = useState('5.0');
  const [adjYear, setAdjYear] = useState(new Date().getFullYear());
  const [adjReason, setAdjReason] = useState('Performance award credit');
  const [submittingAdj, setSubmittingAdj] = useState(false);

  const [allocScope, setAllocScope] = useState<'ALL' | 'SPECIFIC'>('ALL');
  const [allocEmpId, setAllocEmpId] = useState('');
  const [allocYear, setAllocYear] = useState(new Date().getFullYear());
  const [submittingAlloc, setSubmittingAlloc] = useState(false);

  useEffect(() => {
    Promise.all([leaveService.getEmployees(), leaveService.getLeaveTypes()])
      .then(([emps, types]) => {
        setEmployees(emps);
        setLeaveTypes(types);
        if (emps.length > 0 && !adjEmpId) setAdjEmpId(emps[0].id);
        if (types.length > 0 && !adjTypeId) setAdjTypeId(types[0].id);
      })
      .catch((e) => console.error(e));
  }, [refreshTrigger]);

  const handleAllocatePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingAlloc(true);
    onStatusMsg(null);
    try {
      const res = await leaveService.allocateBalances({
        employee_id: allocScope === 'SPECIFIC' && allocEmpId ? allocEmpId : undefined,
        year: allocYear,
      });
      onStatusMsg({ type: 'success', text: res.message });
    } catch (err: any) {
      onStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to allocate policy balances.'),
      });
    } finally {
      setSubmittingAlloc(false);
    }
  };

  const handleAdjustBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjEmpId || !adjTypeId || !adjDays || !adjReason) {
      onStatusMsg({ type: 'error', text: 'Please fill in all adjustment fields.' });
      return;
    }

    setSubmittingAdj(true);
    onStatusMsg(null);
    try {
      const res = await leaveService.adjustBalance({
        employee_id: adjEmpId,
        leave_type_id: adjTypeId,
        days: parseFloat(adjDays),
        year: adjYear,
        reason: adjReason,
      });
      onStatusMsg({
        type: 'success',
        text: `${res.message} (New Available Balance: ${res.new_remaining} days)`,
      });
      setAdjReason('Performance award credit');
    } catch (err: any) {
      onStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to record balance adjustment.'),
      });
    } finally {
      setSubmittingAdj(false);
    }
  };

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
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
  );
};
