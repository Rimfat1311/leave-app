import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Plus,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { coverageService, extractErrorMessage } from '../services/api';
import type { LeaveCoverageItem } from '../types';

export const MyCoverageSection: React.FC = () => {
  const [myLeaves, setMyLeaves] = useState<LeaveCoverageItem[]>([]);
  const [myReliefDuties, setMyReliefDuties] = useState<LeaveCoverageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const [newTaskInputs, setNewTaskInputs] = useState<Record<string, string>>({});
  const [declineTargetId, setDeclineTargetId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState('');

  const loadData = async () => {
    setLoading(true);
    try {
      const data = await coverageService.getMyCoverage();
      setMyLeaves(data.my_leaves || []);
      setMyReliefDuties(data.my_relief_duties || []);
    } catch (err) {
      console.error('Failed to load coverage & handover records:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleToggleItem = async (itemId: string, nextVal: boolean) => {
    setErrMsg(null);
    try {
      await coverageService.toggleChecklistItem(itemId, nextVal);
      await loadData();
    } catch (err: any) {
      setErrMsg(extractErrorMessage(err, 'Unable to update handover checklist item.'));
    }
  };

  const handleAddTask = async (e: React.FormEvent, coverageId: string) => {
    e.preventDefault();
    const title = (newTaskInputs[coverageId] || '').trim();
    if (!title) return;
    setErrMsg(null);
    try {
      await coverageService.addChecklistItem(coverageId, { title, category: 'OPERATIONS' });
      setNewTaskInputs((prev) => ({ ...prev, [coverageId]: '' }));
      await loadData();
    } catch (err: any) {
      setErrMsg(extractErrorMessage(err, 'Failed to add handover task.'));
    }
  };

  const handleAcceptRelief = async (coverageId: string) => {
    setErrMsg(null);
    setOkMsg(null);
    try {
      await coverageService.respond(coverageId, 'ACCEPTED', 'Accepted relief officer coverage duty.');
      setOkMsg('Relief duty accepted.');
      await loadData();
    } catch (err: any) {
      setErrMsg(extractErrorMessage(err, 'Failed to accept relief assignment.'));
    }
  };

  const handleDeclineSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!declineTargetId || !declineReason.trim()) return;
    setErrMsg(null);
    setOkMsg(null);
    try {
      await coverageService.respond(declineTargetId, 'DECLINED', declineReason.trim());
      setOkMsg('Relief assignment declined and supervisor notified.');
      setDeclineTargetId(null);
      setDeclineReason('');
      await loadData();
    } catch (err: any) {
      setErrMsg(extractErrorMessage(err, 'Failed to decline relief assignment.'));
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 p-6 text-xs text-slate-500">
        Loading handover & relief coverage details...
      </div>
    );
  }

  if (myLeaves.length === 0 && myReliefDuties.length === 0) {
    return null;
  }

  return (
    <div className="space-y-6">
      {errMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
          {errMsg}
        </div>
      )}
      {okMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-700">
          {okMsg}
        </div>
      )}

      {/* Relief Officer Assignments for Me */}
      {myReliefDuties.length > 0 && (
        <div className="bg-white rounded-2xl border border-indigo-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-indigo-600 via-purple-600 to-red-600" />
          <div className="p-5 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <UserCheck className="h-5 w-5 text-indigo-600" />
              <span>Relief Officer Duties Assigned to You</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Accept or decline assigned CX shift relief coverage and review colleague handover items.
            </p>
          </div>
          <div className="divide-y divide-slate-100">
            {myReliefDuties.map((cov) => (
              <div key={cov.id} className="p-5 space-y-3 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900 text-sm">
                      Covering for {cov.employee_name} ({cov.team_name})
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {cov.application_number} • {cov.start_date} to {cov.end_date} • Status:{' '}
                      <strong className="text-slate-800">{cov.status.replace(/_/g, ' ')}</strong>
                    </div>
                    {cov.assignment_remarks && (
                      <div className="text-slate-600 italic mt-1">Notes: {cov.assignment_remarks}</div>
                    )}
                  </div>

                  {cov.status === 'ASSIGNED' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleAcceptRelief(cov.id)}
                        className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 font-semibold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Accept Coverage</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeclineTargetId(cov.id);
                          setDeclineReason('');
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-white px-3.5 py-2 font-semibold text-red-600 hover:bg-red-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Decline</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                  {cov.checklist.map((item) => (
                    <label
                      key={item.id}
                      className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={item.is_completed}
                        onChange={(e) => handleToggleItem(item.id, e.target.checked)}
                        className="mt-0.5 rounded text-indigo-600"
                      />
                      <span className={item.is_completed ? 'line-through text-slate-400' : 'text-slate-800'}>
                        {item.title}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* My Leave Handover Checklists */}
      {myLeaves.filter((c) => c.status !== 'CANCELLED').length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-5 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ClipboardCheck className="h-5 w-5 text-red-600" />
              <span>My Leave Coverage & Handover Checklists</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Prepare outstanding CX cases, escalations, and operational tasks before your leave starts.
            </p>
          </div>
          <div className="divide-y divide-slate-100">
            {myLeaves
              .filter((c) => c.status !== 'CANCELLED')
              .map((cov) => (
                <div key={cov.id} className="p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-bold text-red-600">{cov.application_number}</span>
                      <span className="mx-2 text-slate-300">•</span>
                      <span className="font-semibold text-slate-800">
                        {cov.start_date} to {cov.end_date}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                        <ShieldCheck className="h-3 w-3 text-indigo-600" />
                        Relief: {cov.relief_officer_name || 'Pending Assignment'} ({cov.status.replace(/_/g, ' ')})
                      </span>
                      <span className="font-bold text-slate-700">
                        {cov.checklist_completed}/{cov.checklist_total} completed
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {cov.checklist.map((item) => (
                      <label
                        key={item.id}
                        className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-2.5 hover:bg-slate-50 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={item.is_completed}
                          onChange={(e) => handleToggleItem(item.id, e.target.checked)}
                          className="mt-0.5 rounded text-red-600"
                        />
                        <div className="min-w-0">
                          <div className={item.is_completed ? 'line-through text-slate-400' : 'text-slate-800 font-medium'}>
                            {item.title}
                          </div>
                          {item.completed_by_name && (
                            <div className="text-[10px] text-emerald-700">
                              Done by {item.completed_by_name}
                            </div>
                          )}
                        </div>
                      </label>
                    ))}
                  </div>

                  <form onSubmit={(e) => handleAddTask(e, cov.id)} className="flex gap-2 pt-1">
                    <input
                      type="text"
                      value={newTaskInputs[cov.id] || ''}
                      onChange={(e) =>
                        setNewTaskInputs((prev) => ({ ...prev, [cov.id]: e.target.value }))
                      }
                      placeholder="Add handover note or pending follow-up..."
                      className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3.5 py-2 font-semibold text-white hover:bg-slate-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add</span>
                    </button>
                  </form>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Decline Modal */}
      {declineTargetId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleDeclineSubmit}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4 text-xs"
          >
            <h3 className="text-base font-bold text-slate-900">Decline Relief Assignment</h3>
            <p className="text-slate-600">
              Provide a brief operational reason so your supervisor can assign another relief officer.
            </p>
            <textarea
              rows={3}
              required
              value={declineReason}
              onChange={(e) => setDeclineReason(e.target.value)}
              placeholder="e.g. Scheduled for conflicting queue escalation shift..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeclineTargetId(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700"
              >
                Submit Decline
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
