import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle,
  Clock,
  FileText,
  Filter,
  Paperclip,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import { leaveService } from '../services/api';
import type { ApplicationStatus, LeaveApplication, LeaveType } from '../types';

export const MyApplicationsView: React.FC = () => {
  const [applications, setApplications] = useState<LeaveApplication[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<Record<string, LeaveType>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [activeModalApp, setActiveModalApp] = useState<LeaveApplication | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState<boolean>(false);

  const loadData = async () => {
    setLoading(true);
    setActionError(null);
    try {
      const [apps, types] = await Promise.all([
        leaveService.getMyApplications(),
        leaveService.getLeaveTypes(),
      ]);
      setApplications(apps);
      const typeMap: Record<string, LeaveType> = {};
      types.forEach((t) => {
        typeMap[t.id] = t;
      });
      setLeaveTypes(typeMap);
    } catch (err: any) {
      console.error(err);
      setActionError('Failed to load your applications.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCancel = async (appId: string) => {
    if (!window.confirm('Are you sure you want to cancel this leave application?')) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    try {
      await leaveService.cancelApplication(appId);
      setActionSuccess('Application cancelled successfully.');
      loadData();
    } catch (err: any) {
      setActionError(err.response?.data?.detail || 'Failed to cancel application.');
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeModalApp || !uploadFile) return;

    setUploading(true);
    setActionError(null);
    try {
      await leaveService.uploadDocument(activeModalApp.id, uploadFile);
      setActionSuccess(`Document ${uploadFile.name} attached successfully!`);
      setActiveModalApp(null);
      setUploadFile(null);
      loadData();
    } catch (err: any) {
      setActionError(err.response?.data?.detail || 'Failed to upload document.');
    } finally {
      setUploading(false);
    }
  };

  const getStatusBadge = (status: ApplicationStatus) => {
    switch (status) {
      case 'SUBMITTED':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-semibold text-amber-800">
            <Clock className="h-3.5 w-3.5 text-amber-600" />
            Pending Supervisor
          </span>
        );
      case 'SUPERVISOR_APPROVED':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 border border-blue-200 px-3 py-1 text-xs font-semibold text-blue-800">
            <CheckCircle className="h-3.5 w-3.5 text-blue-600" />
            Pending Admin Final Authorization
          </span>
        );
      case 'ADMIN_APPROVED':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
            <CheckCircle className="h-3.5 w-3.5 text-emerald-600" />
            Approved
          </span>
        );
      case 'REJECTED':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 border border-red-200 px-3 py-1 text-xs font-semibold text-red-800">
            <XCircle className="h-3.5 w-3.5 text-red-600" />
            Rejected
          </span>
        );
      case 'CANCELLED':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700">
            <X className="h-3.5 w-3.5 text-slate-500" />
            Cancelled
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-800">
            {status}
          </span>
        );
    }
  };

  const filteredApps = applications.filter((app) => {
    if (statusFilter === 'ALL') return true;
    return app.status === statusFilter;
  });

  return (
    <div className="space-y-6">
      {/* Header & Filter Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white rounded-2xl border border-slate-200/80 p-6 shadow-sm">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">
            My Leave Applications
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Track status, review approvals history, or attach medical/supporting documents.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5">
            <Filter className="h-4 w-4 text-slate-500" />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-transparent text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer"
            >
              <option value="ALL">All Statuses</option>
              <option value="SUBMITTED">Pending Supervisor</option>
              <option value="SUPERVISOR_APPROVED">Pending Admin</option>
              <option value="ADMIN_APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>

          <button
            onClick={loadData}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:scale-95 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {actionError && (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-800">
          <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}

      {actionSuccess && (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800">
          <CheckCircle className="h-5 w-5 shrink-0 text-emerald-600 mt-0.5" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* Applications List */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        {/* Top Decorative Red-to-Indigo Stripe */}
        <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />

        {loading ? (
          <div className="p-12 text-center text-slate-500 text-sm">
            <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-red-600 border-t-transparent mb-2" />
            <p>Loading leave applications...</p>
          </div>
        ) : filteredApps.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            <FileText className="h-10 w-10 text-slate-400 mx-auto mb-3" />
            <h3 className="text-sm font-bold text-slate-800">No applications found</h3>
            <p className="text-xs text-slate-500 mt-1">
              You haven't submitted any leave requests matching this filter.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredApps.map((app) => {
              const leaveType = leaveTypes[app.leave_type_id];
              return (
                <div key={app.id} className="p-6 hover:bg-slate-50/60 transition flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono text-xs font-bold text-red-600 bg-red-50 border border-red-200 px-2.5 py-0.5 rounded-lg">
                        {app.application_number}
                      </span>
                      <h4 className="text-base font-bold text-slate-900">
                        {leaveType ? leaveType.name : 'Leave Request'}
                      </h4>
                      {getStatusBadge(app.status)}
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-600">
                      <span className="flex items-center gap-1.5">
                        <Calendar className="h-4 w-4 text-slate-400" />
                        {app.start_date} to {app.end_date}
                      </span>
                      <span className="h-1 w-1 rounded-full bg-slate-300" />
                      <span className="font-bold text-slate-800">
                        {app.total_days} working {app.total_days === 1 ? 'day' : 'days'}
                      </span>
                      <span className="h-1 w-1 rounded-full bg-slate-300" />
                      <span>Submitted: {new Date(app.created_at).toLocaleDateString()}</span>
                    </div>

                    <p className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-lg border border-slate-100 max-w-2xl">
                      <strong>Reason:</strong> {app.reason}
                    </p>

                    {app.rejection_reason && (
                      <p className="text-xs text-red-700 bg-red-50 p-2.5 rounded-lg border border-red-200 max-w-2xl">
                        <strong>Rejection Reason:</strong> {app.rejection_reason}
                      </p>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveModalApp(app)}
                      className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition shadow-sm"
                    >
                      <Paperclip className="h-3.5 w-3.5 text-slate-500" />
                      <span>Attach Doc</span>
                    </button>

                    {app.status === 'SUBMITTED' && (
                      <button
                        type="button"
                        onClick={() => handleCancel(app.id)}
                        className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 transition shadow-sm"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Cancel</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Attachment Upload Modal */}
      {activeModalApp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900">
                  Attach Supporting Document
                </h3>
                <button
                  onClick={() => setActiveModalApp(null)}
                  className="rounded-lg p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <p className="text-xs text-slate-500 mt-2 mb-4">
                Upload medical slip, doctor's note, or certification for{' '}
                <strong className="text-slate-800">{activeModalApp.application_number}</strong>.
              </p>

              <form onSubmit={handleUploadSubmit} className="space-y-4">
                <div className="rounded-xl border-2 border-dashed border-slate-200 bg-slate-50 p-6 text-center">
                  <input
                    type="file"
                    required
                    onChange={(e) => {
                      if (e.target.files && e.target.files[0]) {
                        setUploadFile(e.target.files[0]);
                      }
                    }}
                    className="block w-full text-xs text-slate-500 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-red-50 file:text-red-700 hover:file:bg-red-100"
                  />
                  {uploadFile && (
                    <div className="mt-3 text-xs font-semibold text-slate-800">
                      Selected: {uploadFile.name} ({(uploadFile.size / 1024 / 1024).toFixed(2)} MB)
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setActiveModalApp(null)}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={uploading || !uploadFile}
                    className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-red-700 disabled:opacity-50"
                  >
                    {uploading ? 'Uploading...' : 'Upload File'}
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
