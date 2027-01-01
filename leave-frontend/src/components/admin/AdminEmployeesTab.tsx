import React, { useEffect, useState } from 'react';
import { AlertTriangle, Edit2, Plus, Trash2, UserCheck, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { extractErrorMessage, leaveService } from '../../services/api';
import type { Employee, Team } from '../../types';

interface AdminEmployeesTabProps {
  isAdmin: boolean;
  refreshTrigger: number;
  onStatusMsg: (msg: { type: 'error' | 'success'; text: string } | null) => void;
}

export const AdminEmployeesTab: React.FC<AdminEmployeesTabProps> = ({
  isAdmin,
  refreshTrigger,
  onStatusMsg,
}) => {
  const { user } = useAuth();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);

  const [isNewEmpModal, setIsNewEmpModal] = useState(false);
  const [empEmail, setEmpEmail] = useState('');
  const [empPass, setEmpPass] = useState('');
  const [empFirst, setEmpFirst] = useState('');
  const [empLast, setEmpLast] = useState('');
  const [empCode, setEmpCode] = useState('');
  const [empRole, setEmpRole] = useState<'CALL_CENTER' | 'SUPERVISOR' | 'ADMIN'>('CALL_CENTER');
  const [empTeamId, setEmpTeamId] = useState('');
  const [empSupervisor, setEmpSupervisor] = useState('');
  const [empHireDate, setEmpHireDate] = useState(new Date().toISOString().split('T')[0]);
  const [creatingEmp, setCreatingEmp] = useState(false);

  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [editEmpEmail, setEditEmpEmail] = useState('');
  const [editEmpFirst, setEditEmpFirst] = useState('');
  const [editEmpLast, setEditEmpLast] = useState('');
  const [editEmpRole, setEditEmpRole] = useState<'CALL_CENTER' | 'SUPERVISOR' | 'ADMIN'>('CALL_CENTER');
  const [editEmpTeamId, setEditEmpTeamId] = useState('');
  const [editEmpSupervisor, setEditEmpSupervisor] = useState('');
  const [updatingEmp, setUpdatingEmp] = useState(false);

  const [deletingEmp, setDeletingEmp] = useState<Employee | null>(null);
  const [deleteConflictMsg, setDeleteConflictMsg] = useState<string | null>(null);
  const [deletingLoading, setDeletingLoading] = useState(false);

  const loadDirectory = async () => {
    try {
      const [emps, tList] = await Promise.all([
        leaveService.getEmployees(),
        leaveService.getTeams().catch(() => []),
      ]);
      setEmployees(emps);
      setTeams(tList);
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    loadDirectory();
  }, [refreshTrigger]);

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    onStatusMsg(null);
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
      onStatusMsg({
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
      loadDirectory();
    } catch (err: any) {
      onStatusMsg({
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
    onStatusMsg(null);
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
      onStatusMsg({
        type: 'success',
        text: `Updated profile for ${editEmpFirst} ${editEmpLast} (${editEmpEmail}).`,
      });
      setEditingEmp(null);
      loadDirectory();
    } catch (err: any) {
      onStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to update employee profile.'),
      });
    } finally {
      setUpdatingEmp(false);
    }
  };

  const handleToggleEmpStatus = async (emp: Employee) => {
    onStatusMsg(null);
    try {
      const res = await leaveService.toggleEmployeeStatus(emp.id);
      onStatusMsg({ type: 'success', text: res.message });
      loadDirectory();
    } catch (err: any) {
      onStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to change employee status.'),
      });
    }
  };

  const handleDeleteEmployee = async (force = false) => {
    if (!deletingEmp) return;
    onStatusMsg(null);
    setDeletingLoading(true);
    try {
      const res = await leaveService.deleteEmployee(deletingEmp.id, force);
      onStatusMsg({ type: 'success', text: res.message });
      setDeletingEmp(null);
      setDeleteConflictMsg(null);
      loadDirectory();
    } catch (err: any) {
      if (err?.response?.status === 409 && !force) {
        setDeleteConflictMsg(
          extractErrorMessage(
            err,
            'This employee has historical leave or approval records. Deactivate instead or force permanent delete.'
          )
        );
      } else {
        onStatusMsg({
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

  return (
    <>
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

        <div className="md:hidden divide-y divide-slate-100">
          {employees.map((emp) => {
            const empTeam = teams.find((t) => t.id === emp.team_id);
            const activeFlag = emp.is_active !== false;
            return (
              <div key={emp.id} className="p-4 space-y-3 hover:bg-slate-50/70">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-[11px] font-bold text-red-600">{emp.employee_code}</span>
                    <div className="text-sm font-bold text-slate-900 break-words">
                      {emp.first_name} {emp.last_name}
                    </div>
                    {emp.email && <div className="text-[11px] text-slate-500 break-all">{emp.email}</div>}
                  </div>
                  <span
                    className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold border ${
                      activeFlag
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
                    <strong className="text-slate-700">Team:</strong> {empTeam ? empTeam.name : 'Unassigned'}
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
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                            activeFlag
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
                    <td className="px-4 py-3.5 font-mono font-bold text-red-600 whitespace-nowrap">
                      {emp.employee_code}
                    </td>
                    <td className="px-4 py-3.5 min-w-0">
                      <div className="font-bold text-slate-900">
                        {emp.first_name} {emp.last_name}
                      </div>
                      {emp.email && <div className="text-[11px] text-slate-500 break-all">{emp.email}</div>}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-semibold text-slate-800">{empTeam ? empTeam.name : 'Unassigned'}</div>
                      <div className="text-[10px] font-mono text-slate-500">{emp.role || 'CALL_CENTER'}</div>
                    </td>
                    <td className="hidden xl:table-cell px-4 py-3.5 text-slate-500 whitespace-nowrap">
                      {emp.hire_date || '—'}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold border ${
                          activeFlag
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
                                className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                                  activeFlag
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
                    placeholder="Strong temporary password"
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
                  <p className="font-semibold text-slate-900">This action cannot be undone.</p>
                  <p className="text-[11px] leading-relaxed text-slate-600">
                    Permanent deletion removes their login, profile, leave balances, and notifications. Use{' '}
                    <strong>Deactivate</strong> instead to preserve audit history.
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
    </>
  );
};
