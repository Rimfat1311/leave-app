import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { coverageService, extractErrorMessage, leaveService } from '../../services/api';
import type {
  CoverageDashboardSummary,
  CoverageStatus,
  Employee,
  LeaveCoverageItem,
  Team,
} from '../../types';

interface AdminCoverageTabProps {
  refreshTrigger: number;
  onStatusMsg: (msg: { type: 'error' | 'success'; text: string } | null) => void;
}

const STATUS_BADGE: Record<CoverageStatus, string> = {
  PENDING_ASSIGNMENT: 'bg-amber-50 text-amber-800 border-amber-200',
  ASSIGNED: 'bg-blue-50 text-blue-800 border-blue-200',
  ACCEPTED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  DECLINED: 'bg-red-50 text-red-800 border-red-200',
  COMPLETED: 'bg-slate-100 text-slate-800 border-slate-200',
  CANCELLED: 'bg-slate-100 text-slate-500 border-slate-200',
};

export const AdminCoverageTab: React.FC<AdminCoverageTabProps> = ({
  refreshTrigger,
  onStatusMsg,
}) => {
  const [summary, setSummary] = useState<CoverageDashboardSummary | null>(null);
  const [items, setItems] = useState<LeaveCoverageItem[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);

  const [teamFilter, setTeamFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<CoverageStatus | ''>('');
  const [startFilter, setStartFilter] = useState('');
  const [endFilter, setEndFilter] = useState('');

  // Assign Relief Modal
  const [assignTarget, setAssignTarget] = useState<LeaveCoverageItem | null>(null);
  const [reliefId, setReliefId] = useState('');
  const [remarks, setRemarks] = useState('');
  const [overrideConflict, setOverrideConflict] = useState<string | null>(null);
  const [savingAssign, setSavingAssign] = useState(false);

  // Handover Checklist Modal
  const [checklistTarget, setChecklistTarget] = useState<LeaveCoverageItem | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState('');

  const loadCoverage = async () => {
    setLoading(true);
    try {
      const [dash, tList, empList] = await Promise.all([
        coverageService.getDashboard({
          team_id: teamFilter || undefined,
          status: (statusFilter || undefined) as CoverageStatus | undefined,
          start_date: startFilter || undefined,
          end_date: endFilter || undefined,
        }),
        leaveService.getTeams().catch(() => []),
        leaveService.getEmployees().catch(() => []),
      ]);
      setSummary(dash.summary);
      setItems(dash.items);
      setTeams(tList);
      setEmployees(empList.filter((e) => e.is_active !== false));
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCoverage();
  }, [refreshTrigger, teamFilter, statusFilter, startFilter, endFilter]);

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignTarget || !reliefId) return;
    setSavingAssign(true);
    onStatusMsg(null);
    try {
      await coverageService.assignRelief({
        application_id: assignTarget.application_id,
        relief_officer_id: reliefId,
        override_unavailability: Boolean(overrideConflict),
        assignment_remarks: remarks,
      });
      onStatusMsg({
        type: 'success',
        text: `Relief officer assigned for ${assignTarget.employee_name} (${assignTarget.application_number}).`,
      });
      setAssignTarget(null);
      setReliefId('');
      setRemarks('');
      setOverrideConflict(null);
      loadCoverage();
    } catch (err: any) {
      if (err?.response?.status === 409) {
        setOverrideConflict(
          extractErrorMessage(err, 'Selected relief officer has overlapping leave on these dates.')
        );
      } else {
        onStatusMsg({
          type: 'error',
          text: extractErrorMessage(err, 'Failed to assign relief officer.'),
        });
      }
    } finally {
      setSavingAssign(false);
    }
  };

  const handleToggleItem = async (itemId: string, nextVal: boolean) => {
    if (!checklistTarget) return;
    try {
      await coverageService.toggleChecklistItem(itemId, nextVal);
      await loadCoverage();
      setChecklistTarget((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          checklist: prev.checklist.map((c) =>
            c.id === itemId ? { ...c, is_completed: nextVal } : c
          ),
        };
      });
    } catch (err: any) {
      onStatusMsg({ type: 'error', text: extractErrorMessage(err, 'Failed to update checklist item.') });
    }
  };

  const handleAddChecklistTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checklistTarget || !newTaskTitle.trim()) return;
    try {
      const created = await coverageService.addChecklistItem(checklistTarget.id, {
        title: newTaskTitle.trim(),
        category: 'OPERATIONS',
      });
      setChecklistTarget((prev) =>
        prev
          ? {
              ...prev,
              checklist: [...prev.checklist, { ...created, completed_by_name: null, completed_at: null }],
            }
          : null
      );
      setNewTaskTitle('');
      loadCoverage();
    } catch (err: any) {
      onStatusMsg({ type: 'error', text: extractErrorMessage(err, 'Failed to add checklist item.') });
    }
  };

  const handleMarkCompleted = async (covId: string) => {
    try {
      await coverageService.respond(covId, 'COMPLETED', 'Handover & relief coverage completed');
      onStatusMsg({ type: 'success', text: 'Coverage assignment marked completed.' });
      loadCoverage();
    } catch (err: any) {
      onStatusMsg({ type: 'error', text: extractErrorMessage(err, 'Unable to update coverage status.') });
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Currently On Leave
            </div>
            <div className="text-2xl font-black text-slate-900 mt-1">{summary.currently_on_leave}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {summary.upcoming_scheduled} scheduled upcoming
            </div>
          </div>

          <div
            className={`rounded-2xl border p-4 shadow-sm ${
              summary.uncovered_count > 0
                ? 'border-amber-300 bg-amber-50/70'
                : 'border-slate-200/80 bg-white'
            }`}
          >
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Uncovered Leaves
            </div>
            <div className="text-2xl font-black text-red-600 mt-1">{summary.uncovered_count}</div>
            <div className="text-[11px] text-slate-600 mt-0.5">
              Needs relief officer assignment
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Relief Assignments
            </div>
            <div className="text-2xl font-black text-emerald-700 mt-1">
              {summary.accepted_assignments} Accepted
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {summary.pending_assignments} pending • {summary.declined_assignments} declined
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Outstanding Handovers
            </div>
            <div className="text-2xl font-black text-indigo-700 mt-1">{summary.outstanding_handovers}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Checklists with open items</div>
          </div>
        </div>
      )}

      {/* Team Gaps Strip */}
      {summary && summary.gaps_by_team.length > 0 && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-bold text-amber-950 flex items-center gap-1.5">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            Coverage Gaps by Team:
          </span>
          {summary.gaps_by_team.map((g) => (
            <span
              key={g.team_name}
              className="rounded-full bg-white border border-amber-300 px-3 py-1 font-semibold text-amber-900"
            >
              {g.team_name}: {g.gap_count}
            </span>
          ))}
        </div>
      )}

      {/* Filters + Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
        <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Users className="h-5 w-5 text-red-600" />
              Leave Coverage & Relief Officer Registry
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Assign available relief officers and verify CX shift handover checklists before leave commences.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={teamFilter}
              onChange={(e) => setTeamFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold text-slate-700"
            >
              <option value="">All Teams</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as CoverageStatus | '')}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold text-slate-700"
            >
              <option value="">All Coverage Statuses</option>
              <option value="PENDING_ASSIGNMENT">Pending Assignment</option>
              <option value="ASSIGNED">Assigned</option>
              <option value="ACCEPTED">Accepted</option>
              <option value="DECLINED">Declined</option>
              <option value="COMPLETED">Completed</option>
              <option value="CANCELLED">Cancelled</option>
            </select>

            <input
              type="date"
              value={startFilter}
              onChange={(e) => setStartFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-700"
              title="From date"
            />
            <input
              type="date"
              value={endFilter}
              onChange={(e) => setEndFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-700"
              title="To date"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500">Loading leave coverage registry...</div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-500">
            <CheckCircle2 className="h-9 w-9 text-emerald-500 mx-auto mb-2" />
            <p className="font-bold text-slate-800">No coverage assignments match the selected filters.</p>
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100">
                <tr>
                  <th className="px-4 py-3">Employee & Team</th>
                  <th className="px-4 py-3">Leave Window</th>
                  <th className="px-4 py-3">Relief Officer</th>
                  <th className="px-4 py-3">Coverage Status</th>
                  <th className="px-4 py-3">Handover</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((cov) => (
                  <tr key={cov.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3.5">
                      <div className="font-bold text-slate-900">
                        {cov.employee_name} <span className="font-mono text-[11px] text-red-600">({cov.employee_code})</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {cov.team_name} • Sup: {cov.supervisor_name}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <div className="font-mono font-bold text-slate-800">{cov.application_number}</div>
                      <div className="text-[11px] text-slate-500">
                        {cov.start_date} → {cov.end_date} ({cov.leave_status})
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      {cov.relief_officer_name ? (
                        <div>
                          <div className="font-semibold text-slate-900 flex items-center gap-1">
                            <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                            <span>{cov.relief_officer_name}</span>
                          </div>
                          {cov.assignment_remarks && (
                            <div className="text-[11px] text-slate-500 italic">{cov.assignment_remarks}</div>
                          )}
                        </div>
                      ) : (
                        <span className="text-amber-700 font-semibold italic">Unassigned</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                          STATUS_BADGE[cov.status]
                        }`}
                      >
                        {cov.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setChecklistTarget(cov)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <ClipboardCheck className="h-3.5 w-3.5 text-indigo-600" />
                        <span>
                          {cov.checklist_completed}/{cov.checklist_total} Ready
                        </span>
                      </button>
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap space-x-1.5">
                      {cov.status !== 'CANCELLED' && cov.status !== 'COMPLETED' && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setAssignTarget(cov);
                              setReliefId(cov.relief_officer_id || '');
                              setRemarks(cov.assignment_remarks || '');
                              setOverrideConflict(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                          >
                            <UserPlus className="h-3 w-3" />
                            <span>{cov.relief_officer_id ? 'Reassign' : 'Assign Relief'}</span>
                          </button>
                          {cov.status === 'ACCEPTED' && (
                            <button
                              type="button"
                              onClick={() => handleMarkCompleted(cov.id)}
                              className="inline-flex items-center rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                            >
                              Complete
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Assign Relief Officer Modal */}
      {assignTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Assign Relief Officer</h3>
                  <p className="text-xs text-slate-500">
                    {assignTarget.employee_name} ({assignTarget.start_date} to {assignTarget.end_date})
                  </p>
                </div>
                <button
                  onClick={() => setAssignTarget(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleAssignSubmit} className="mt-4 space-y-4 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 uppercase block mb-1">
                    Select Relief Officer *
                  </label>
                  <select
                    required
                    value={reliefId}
                    onChange={(e) => {
                      setReliefId(e.target.value);
                      setOverrideConflict(null);
                    }}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-slate-900"
                  >
                    <option value="">Choose eligible employee...</option>
                    {employees
                      .filter((e) => e.id !== assignTarget.employee_id)
                      .map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.first_name} {emp.last_name} ({emp.employee_code})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 uppercase block mb-1">
                    Assignment Remarks {overrideConflict ? '(Required for Override *)' : '(Optional)'}
                  </label>
                  <textarea
                    rows={3}
                    required={Boolean(overrideConflict)}
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Specify queues, shift coverage instructions, or escalation ownership..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-slate-900"
                  />
                </div>

                {overrideConflict && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                      <span>Relief Officer Availability Conflict</span>
                    </div>
                    <p className="text-[11px]">{overrideConflict}</p>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setAssignTarget(null)}
                    className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingAssign}
                    className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {savingAssign
                      ? 'Assigning...'
                      : overrideConflict
                        ? 'Authorize Override & Assign'
                        : 'Confirm Assignment'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Handover Checklist Modal */}
      {checklistTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl border border-slate-200">
            <div className="h-1.5 w-full bg-gradient-to-r from-indigo-600 via-purple-600 to-red-600" />
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Handover Checklist — {checklistTarget.employee_name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {checklistTarget.application_number} • Relief:{' '}
                    {checklistTarget.relief_officer_name || 'Unassigned'}
                  </p>
                </div>
                <button
                  onClick={() => setChecklistTarget(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="space-y-2">
                {checklistTarget.checklist.map((item) => (
                  <label
                    key={item.id}
                    className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 text-xs hover:bg-slate-50 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={item.is_completed}
                      onChange={(e) => handleToggleItem(item.id, e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded text-red-600"
                    />
                    <div className="flex-1 min-w-0">
                      <div
                        className={`font-semibold ${
                          item.is_completed ? 'line-through text-slate-400' : 'text-slate-900'
                        }`}
                      >
                        {item.title}
                      </div>
                      {item.completed_by_name && (
                        <div className="text-[10px] text-emerald-700 mt-0.5">
                          Completed by {item.completed_by_name}
                        </div>
                      )}
                    </div>
                  </label>
                ))}
              </div>

              <form onSubmit={handleAddChecklistTask} className="flex gap-2 pt-2 border-t border-slate-100 text-xs">
                <input
                  type="text"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="Add custom CX handover task..."
                  className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800"
                >
                  Add Task
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
