import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  RefreshCw,
  User,
  X,
} from 'lucide-react';
import { leaveService } from '../services/api';
import type { LeaveApplication } from '../types';

export const ApprovalsView: React.FC = () => {
  const [pendingApps, setPendingApps] = useState<LeaveApplication[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Modal for Approve/Reject action with comment
  const [modalApp, setModalApp] = useState<LeaveApplication | null>(null);
  const [modalAction, setModalAction] = useState<'APPROVED' | 'REJECTED'>('APPROVED');
  const [comment, setComment] = useState<string>('');
  const [processing, setProcessing] = useState<boolean>(false);

  const loadApprovals = async () => {
    setLoading(true);
    setActionError(null);
    try {
      const data = await leaveService.getPendingApprovals();
      setPendingApps(data);
    } catch (err: any) {
      console.error(err);
      setActionError('Failed to load pending approvals.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadApprovals();
  }, []);

  const openActionModal = (app: LeaveApplication, action: 'APPROVED' | 'REJECTED') => {
    setModalApp(app);
    setModalAction(action);
    setComment('');
  };

  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalApp) return;

    if (modalAction === 'REJECTED' && !comment.trim()) {
      alert('A comment is required when rejecting an application.');
      return;
    }

    setProcessing(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await leaveService.takeApprovalAction(modalApp.id, modalAction, comment);
      setActionSuccess(`Application ${modalApp.application_number} has been ${modalAction.toLowerCase()} successfully!`);
      setModalApp(null);
      loadApprovals();
    } catch (err: any) {
      setActionError(err.response?.data?.detail || 'Failed to process approval action.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white rounded-2xl border border-slate-200/80 p-6 shadow-sm">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">
            Pending Leave Approvals
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Review and action pending requests from your direct reports or department staff.
          </p>
        </div>

        <button
          onClick={loadApprovals}
          className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:scale-95 transition"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh List</span>
        </button>
      </div>

      {actionError && (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-800">
          <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}

      {actionSuccess && (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 mt-0.5" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* Applications Table / Cards */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />

        {loading ? (
          <div className="p-12 text-center text-slate-500 text-sm">
            <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-red-600 border-t-transparent mb-2" />
            <p>Loading pending approvals...</p>
          </div>
        ) : pendingApps.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            <CheckCircle2 className="h-12 w-12 text-emerald-500 mx-auto mb-3" />
            <h3 className="text-sm font-bold text-slate-800">All caught up!</h3>
            <p className="text-xs text-slate-500 mt-1">
              There are no pending leave applications awaiting your review.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {pendingApps.map((app) => (
              <div key={app.id} className="p-6 hover:bg-slate-50/60 transition flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-mono text-xs font-bold text-red-600 bg-red-50 border border-red-200 px-2.5 py-0.5 rounded-lg">
                      {app.application_number}
                    </span>
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 flex items-center gap-1">
                      <Clock className="h-3 w-3 text-amber-600" />
                      {app.status === 'SUBMITTED' ? 'Stage 1: Supervisor Review' : 'Stage 2: Final HR Authorization'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-600">
                    <span className="flex items-center gap-1.5 font-bold text-slate-800">
                      <User className="h-4 w-4 text-slate-400" />
                      Employee ID: {app.employee_id}
                    </span>
                    <span className="h-1 w-1 rounded-full bg-slate-300" />
                    <span className="flex items-center gap-1.5">
                      <Calendar className="h-4 w-4 text-slate-400" />
                      {app.start_date} to {app.end_date}
                    </span>
                    <span className="h-1 w-1 rounded-full bg-slate-300" />
                    <span className="font-bold text-red-600">
                      {app.total_days} working {app.total_days === 1 ? 'day' : 'days'}
                    </span>
                  </div>

                  <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-100 max-w-2xl">
                    <strong>Reason:</strong> {app.reason}
                  </p>
                </div>

                {/* Approve / Reject Actions */}
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => openActionModal(app, 'REJECTED')}
                    className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 active:scale-95 transition shadow-sm"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Reject</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openActionModal(app, 'APPROVED')}
                    className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 active:scale-95 transition"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Approve Request</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Action Confirmation Modal */}
      {modalApp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
            <div
              className={`h-1.5 w-full ${
                modalAction === 'APPROVED' ? 'bg-emerald-500' : 'bg-red-600'
              }`}
            />
            <div className="p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900">
                  {modalAction === 'APPROVED' ? 'Approve Leave Request' : 'Reject Leave Request'}
                </h3>
                <button
                  onClick={() => setModalApp(null)}
                  className="rounded-lg p-1 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="mt-3 text-xs text-slate-600 space-y-1">
                <div>
                  Application: <strong className="text-slate-800">{modalApp.application_number}</strong>
                </div>
                <div>
                  Duration:{' '}
                  <strong className="text-slate-800">
                    {modalApp.total_days} days ({modalApp.start_date} to {modalApp.end_date})
                  </strong>
                </div>
              </div>

              <form onSubmit={handleActionSubmit} className="mt-4 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Comments {modalAction === 'REJECTED' ? '(Required)' : '(Optional)'}
                  </label>
                  <textarea
                    rows={3}
                    required={modalAction === 'REJECTED'}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder={
                      modalAction === 'REJECTED'
                        ? 'Please state the reason for rejecting this leave request...'
                        : 'Add optional notes for the employee...'
                    }
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 focus:border-red-600 focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600"
                  />
                </div>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalApp(null)}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={processing}
                    className={`rounded-xl px-5 py-2 text-xs font-semibold text-white shadow-sm transition ${
                      modalAction === 'APPROVED'
                        ? 'bg-emerald-600 hover:bg-emerald-700'
                        : 'bg-red-600 hover:bg-red-700'
                    }`}
                  >
                    {processing
                      ? 'Processing...'
                      : modalAction === 'APPROVED'
                      ? 'Confirm Approval'
                      : 'Confirm Rejection'}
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
