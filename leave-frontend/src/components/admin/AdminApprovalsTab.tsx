import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, CheckCircle, Download, Paperclip, X } from 'lucide-react';
import { extractErrorMessage, leaveService } from '../../services/api';
import type { ApplicationDocument, Employee, LeaveApplication } from '../../types';

interface AdminApprovalsTabProps {
  refreshTrigger: number;
  onStatusMsg: (msg: { type: 'error' | 'success'; text: string } | null) => void;
  onPendingCountChange?: (count: number) => void;
}

export const AdminApprovalsTab: React.FC<AdminApprovalsTabProps> = ({
  refreshTrigger,
  onStatusMsg,
  onPendingCountChange,
}) => {
  const [loading, setLoading] = useState(false);
  const [pendingApps, setPendingApps] = useState<LeaveApplication[]>([]);
  const [employeesById, setEmployeesById] = useState<Record<string, Employee>>({});
  const [modalApp, setModalApp] = useState<LeaveApplication | null>(null);
  const [modalDocs, setModalDocs] = useState<ApplicationDocument[]>([]);
  const [modalAction, setModalAction] = useState<'APPROVED' | 'REJECTED'>('APPROVED');
  const [comment, setComment] = useState('');
  const [processingAction, setProcessingAction] = useState(false);
  const [overrideConflict, setOverrideConflict] = useState<string | null>(null);
  const [overrideJustification, setOverrideJustification] = useState('');

  const loadApprovals = async () => {
    setLoading(true);
    try {
      const [apps, emps] = await Promise.all([
        leaveService.getPendingApprovals(),
        leaveService.getEmployees().catch(() => []),
      ]);
      setPendingApps(apps);
      onPendingCountChange?.(apps.length);
      const map: Record<string, Employee> = {};
      emps.forEach((e) => {
        map[e.id] = e;
      });
      setEmployeesById(map);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadApprovals();
  }, [refreshTrigger]);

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

  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalApp) return;

    if (modalAction === 'REJECTED' && !comment.trim()) {
      onStatusMsg({ type: 'error', text: 'A comment is required when declining an application.' });
      return;
    }

    if (overrideConflict && !overrideJustification.trim()) {
      onStatusMsg({
        type: 'error',
        text: 'A business justification is required for authorizing a capacity override.',
      });
      return;
    }

    setProcessingAction(true);
    try {
      await leaveService.takeApprovalAction(
        modalApp.id,
        modalAction,
        comment,
        Boolean(overrideConflict),
        overrideConflict ? overrideJustification : undefined
      );
      onStatusMsg({
        type: 'success',
        text: `Application ${modalApp.application_number} has been ${modalAction.toLowerCase()} successfully!${
          overrideConflict ? ' (Authorized with capacity override exception)' : ''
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
        onStatusMsg({
          type: 'error',
          text: extractErrorMessage(err, 'Failed to process approval action.'),
        });
      }
    } finally {
      setProcessingAction(false);
    }
  };

  return (
    <>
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
            {pendingApps.map((app) => {
              const emp = employeesById[app.employee_id];
              const empLabel = emp
                ? `${emp.first_name} ${emp.last_name} (${emp.employee_code})`
                : `Employee ID: ${app.employee_id}`;
              return (
                <div
                  key={app.id}
                  className="p-4 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4 hover:bg-slate-50/70 transition"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-red-600 bg-red-50 px-2 py-0.5 rounded border border-red-200">
                        {app.application_number}
                      </span>
                      <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                        {app.status.replace('_', ' ')}
                      </span>
                    </div>

                    <div className="text-sm font-bold text-slate-900 break-words">{empLabel}</div>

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
                        setOverrideConflict(null);
                        setOverrideJustification('');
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
                        setOverrideConflict(null);
                        setOverrideJustification('');
                      }}
                      className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-4 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 transition"
                    >
                      <X className="h-4 w-4" />
                      <span>Decline</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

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
                    className={`rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-sm transition ${
                      modalAction === 'APPROVED'
                        ? 'bg-emerald-600 hover:bg-emerald-700'
                        : 'bg-red-600 hover:bg-red-700'
                    }`}
                  >
                    {processingAction
                      ? 'Processing...'
                      : modalAction === 'APPROVED'
                        ? overrideConflict
                          ? 'Authorize with Capacity Override'
                          : 'Confirm Authorization'
                        : 'Confirm Decline'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
