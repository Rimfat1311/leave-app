import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Calendar,
  CheckCircle,
  Clock,
  Download,
  Eye,
  FileText,
  Filter,
  Paperclip,
  Plus,
  RefreshCw,
  UploadCloud,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { leaveService } from '../services/api';
import { QuarterlyComplianceSection } from '../components/QuarterlyComplianceSection';
import { MyCoverageSection } from '../components/MyCoverageSection';
import type { ApplicationDocument, ApplicationStatus, LeaveApplication, LeaveBalance, LeaveType } from '../types';

interface MyLeaveViewProps {
  initialTab?: 'applications' | 'balances';
  onNavigateToApply?: () => void;
}

export const MyLeaveView: React.FC<MyLeaveViewProps> = ({
  initialTab = 'applications',
  onNavigateToApply,
}) => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<'applications' | 'balances'>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Applications State
  const [applications, setApplications] = useState<LeaveApplication[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<Record<string, LeaveType>>({});
  const [appsLoading, setAppsLoading] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Detail Modal State
  const [selectedApp, setSelectedApp] = useState<LeaveApplication | null>(null);
  const [selectedDocs, setSelectedDocs] = useState<ApplicationDocument[]>([]);

  useEffect(() => {
    if (selectedApp) {
      leaveService
        .getApplicationDocuments(selectedApp.id)
        .then(setSelectedDocs)
        .catch(() => setSelectedDocs([]));
    } else {
      setSelectedDocs([]);
    }
  }, [selectedApp]);

  // Upload Attachment Modal State
  const [uploadModalApp, setUploadModalApp] = useState<LeaveApplication | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState<boolean>(false);

  // Balances State
  const { role } = useAuth();
  const isAdmin = role === 'ADMIN';
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [balancesLoading, setBalancesLoading] = useState<boolean>(true);
  const [allocating, setAllocating] = useState<boolean>(false);

  const handleAdminAllocate = async () => {
    setAllocating(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await leaveService.allocateBalances({ year: selectedYear });
      setActionSuccess(res.message);
      loadBalances();
    } catch (err: any) {
      setActionError(err.response?.data?.detail || 'Failed to allocate policy balances.');
    } finally {
      setAllocating(false);
    }
  };

  // Load Applications
  const loadApplications = async () => {
    setAppsLoading(true);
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
      setActionError('Failed to load your leave applications.');
    } finally {
      setAppsLoading(false);
    }
  };

  // Load Balances
  const loadBalances = async () => {
    setBalancesLoading(true);
    try {
      const data = await leaveService.getMyBalances(selectedYear);
      setBalances(data);
    } catch (err: any) {
      console.error(err);
    } finally {
      setBalancesLoading(false);
    }
  };

  useEffect(() => {
    loadApplications();
  }, []);

  useEffect(() => {
    if (activeTab === 'balances') {
      loadBalances();
    }
  }, [activeTab, selectedYear]);

  // Cancel / Withdraw Application
  const handleCancel = async (appId: string, withdraw = false) => {
    const label = withdraw ? 'withdraw' : 'cancel';
    if (!window.confirm(`Are you sure you want to ${label} this leave application? Reserved days will be refunded to your balance.`)) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    try {
      if (withdraw) {
        await leaveService.withdrawApplication(appId);
      } else {
        await leaveService.cancelApplication(appId);
      }
      setActionSuccess(`Application ${withdraw ? 'withdrawn' : 'cancelled'} successfully and balance reservation released.`);
      loadApplications();
      loadBalances();
    } catch (err: any) {
      setActionError(err.response?.data?.detail || `Failed to ${label} application.`);
    }
  };

  // Upload Document
  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadModalApp || !uploadFile) return;

    setUploading(true);
    setActionError(null);
    try {
      await leaveService.uploadDocument(uploadModalApp.id, uploadFile);
      setActionSuccess(`Document "${uploadFile.name}" attached successfully!`);
      setUploadModalApp(null);
      setUploadFile(null);
      loadApplications();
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
      case 'WITHDRAWN':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700">
            <X className="h-3.5 w-3.5 text-slate-500" />
            {status === 'WITHDRAWN' ? 'Withdrawn' : 'Cancelled'}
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

  const pendingCount = applications.filter(
    (a) => a.status === 'SUBMITTED' || a.status === 'SUPERVISOR_APPROVED'
  ).length;

  return (
    <div className="space-y-6">
      {/* Header with Title and Sub-Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">My Leave</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track your leave requests, check live entitlement balances, and view approval status.
          </p>
        </div>

        {/* Subview Navigation Pills */}
        <div className="inline-flex items-center p-1.5 bg-slate-200/70 rounded-2xl">
          <button
            onClick={() => {
              setActiveTab('applications');
              navigate('/leave/my-requests');
            }}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
              activeTab === 'applications'
                ? 'bg-white text-red-600 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="h-4 w-4" />
            <span>Applications & History</span>
            {pendingCount > 0 && (
              <span className="ml-1 rounded-full bg-red-100 text-red-700 px-1.5 py-0.2 text-[10px] font-bold">
                {pendingCount}
              </span>
            )}
          </button>

          <button
            onClick={() => {
              setActiveTab('balances');
              navigate('/leave/balance');
            }}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
              activeTab === 'balances'
                ? 'bg-white text-red-600 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Wallet className="h-4 w-4" />
            <span>Leave Balances</span>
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

      {/* SUBVIEW 1: APPLICATIONS & HISTORY */}
      {activeTab === 'applications' && (
        <div className="space-y-6">
          {/* Controls Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                Filter by Status:
              </span>
              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5">
                <Filter className="h-3.5 w-3.5 text-slate-500" />
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer"
                >
                  <option value="ALL">All Statuses ({applications.length})</option>
                  <option value="SUBMITTED">Pending Supervisor</option>
                  <option value="SUPERVISOR_APPROVED">Pending Admin</option>
                  <option value="ADMIN_APPROVED">Approved</option>
                  <option value="REJECTED">Rejected</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={loadApplications}
                className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:scale-95 transition"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${appsLoading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>

              {onNavigateToApply && (
                <button
                  onClick={onNavigateToApply}
                  className="flex items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-red-700 transition"
                >
                  <span>+ New Application</span>
                </button>
              )}
            </div>
          </div>

          {/* Applications Table / Ledger */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />

            {appsLoading ? (
              <div className="p-12 text-center text-slate-500 text-sm">
                <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-red-600 border-t-transparent mb-2" />
                <p>Loading your leave applications...</p>
              </div>
            ) : filteredApps.length === 0 ? (
              <div className="p-12 text-center text-slate-500">
                <FileText className="h-10 w-10 text-slate-400 mx-auto mb-3" />
                <h3 className="text-sm font-bold text-slate-800">No applications match this filter</h3>
                <p className="text-xs text-slate-500 mt-1">
                  You have no leave applications recorded under the selected status.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100">
                    <tr>
                      <th className="px-6 py-3.5">Reference #</th>
                      <th className="px-6 py-3.5">Category</th>
                      <th className="px-6 py-3.5">Duration & Working Days</th>
                      <th className="px-6 py-3.5">Submission Reason</th>
                      <th className="px-6 py-3.5">Status</th>
                      <th className="px-6 py-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                    {filteredApps.map((app) => {
                      const typeObj = leaveTypes[app.leave_type_id];
                      const canCancel =
                        app.status === 'SUBMITTED' || app.status === 'SUPERVISOR_APPROVED';

                      return (
                        <tr key={app.id} className="hover:bg-slate-50/70 transition">
                          <td className="px-6 py-4 font-mono font-bold text-red-600">
                            {app.application_number}
                          </td>
                          <td className="px-6 py-4">
                            <span className="font-semibold text-slate-800">
                              {typeObj?.name || 'Leave'}
                            </span>
                            <span className="block text-[10px] text-slate-500 font-mono">
                              {typeObj?.code}
                            </span>
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-1.5 text-slate-900 font-semibold">
                              <Calendar className="h-3.5 w-3.5 text-slate-400" />
                              <span>{app.start_date} → {app.end_date}</span>
                            </div>
                            <span className="text-[11px] font-bold text-red-600">
                              {app.total_days} working {app.total_days === 1 ? 'day' : 'days'}
                            </span>
                          </td>
                          <td className="px-6 py-4 max-w-xs truncate text-slate-600" title={app.reason}>
                            {app.reason}
                          </td>
                          <td className="px-6 py-4">
                            <div className="space-y-1">
                              <div>{getStatusBadge(app.status)}</div>
                              {app.is_capacity_override && (
                                <span className="inline-block rounded-md bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-800">
                                  Capacity Override
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-6 py-4 text-right space-x-2">
                            <button
                              onClick={() => setSelectedApp(app)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 transition"
                              title="View Details"
                            >
                              <Eye className="h-3.5 w-3.5 text-slate-500" />
                              <span>View</span>
                            </button>

                            {canCancel && (
                              <>
                                <button
                                  onClick={() => setUploadModalApp(app)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 transition"
                                  title="Attach Supporting Document"
                                >
                                  <Paperclip className="h-3.5 w-3.5 text-slate-500" />
                                  <span>Attach</span>
                                </button>
                                <button
                                  onClick={() => handleCancel(app.id, false)}
                                  className="rounded-lg border border-red-200 px-2.5 py-1 font-semibold text-red-600 hover:bg-red-50 transition"
                                  title="Cancel Leave Application"
                                >
                                  Cancel
                                </button>
                                <button
                                  onClick={() => handleCancel(app.id, true)}
                                  className="rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 transition"
                                  title="Withdraw Leave Application"
                                >
                                  Withdraw
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <MyCoverageSection />
        </div>
      )}

      {/* SUBVIEW 2: LEAVE BALANCES & ENTITLEMENTS */}
      {activeTab === 'balances' && (
        <div className="space-y-6">
          <QuarterlyComplianceSection />
          {/* Header with Year Selector */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white rounded-2xl border border-slate-200/80 p-6 shadow-sm">
            <div>
              <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                Live Leave Entitlements ({selectedYear})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Real-time entitlement balances including reserved pending days and carry-forward allocations.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer"
              >
                <option value={2025}>Year 2025</option>
                <option value={2026}>Year 2026</option>
                <option value={2027}>Year 2027</option>
              </select>

              <button
                onClick={loadBalances}
                className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:scale-95 transition"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${balancesLoading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>

              {isAdmin && (
                <button
                  onClick={handleAdminAllocate}
                  disabled={allocating}
                  className="flex items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-red-700 disabled:opacity-50 transition"
                  title="Allocate leave policy entitlements for active staff"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{allocating ? 'Allocating...' : `Allocate ${selectedYear} Policy Entitlements`}</span>
                </button>
              )}
            </div>
          </div>

          {balancesLoading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500 text-sm">
              <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-red-600 border-t-transparent mb-2" />
              <p>Loading leave balances...</p>
            </div>
          ) : balances.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500">
              <Wallet className="h-10 w-10 text-slate-400 mx-auto mb-3" />
              <h3 className="text-sm font-bold text-slate-800">No balance allocations found</h3>
              <p className="text-xs text-slate-500 mt-1">
                No leave balances have been allocated for year {selectedYear}.
              </p>
              {isAdmin && (
                <button
                  onClick={handleAdminAllocate}
                  disabled={allocating}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-red-700 disabled:opacity-50 transition"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{allocating ? 'Allocating...' : `Allocate ${selectedYear} Policy Entitlements Now`}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {balances.map((b) => {
                const totalAllocated =
                  Number(b.opening_balance) +
                  Number(b.accrued_days) +
                  Number(b.carry_forward_days);
                const usedPct =
                  totalAllocated > 0
                    ? Math.min(100, Math.round((Number(b.used_days) / totalAllocated) * 100))
                    : 0;

                return (
                  <div
                    key={b.id}
                    className="relative bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden flex flex-col justify-between hover:shadow-md transition"
                  >
                    <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />

                    <div className="p-6">
                      <div className="flex items-start justify-between">
                        <div>
                          <span className="text-[11px] font-bold text-red-600 uppercase tracking-wider bg-red-50 border border-red-200/60 px-2 py-0.5 rounded">
                            {b.leave_type_code}
                          </span>
                          <h3 className="text-base font-bold text-slate-900 mt-2">
                            {b.leave_type_name}
                          </h3>
                        </div>
                        <div className="text-right">
                          <div className="text-2xl font-extrabold text-red-600 leading-none">
                            {b.remaining_days}
                          </div>
                          <span className="text-[10px] font-semibold text-slate-500 uppercase">
                            Days Available
                          </span>
                        </div>
                      </div>

                      {/* Progress Bar */}
                      <div className="mt-5">
                        <div className="flex justify-between text-xs font-semibold text-slate-600 mb-1.5">
                          <span>Utilization</span>
                          <span>{usedPct}% used</span>
                        </div>
                        <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-red-600 rounded-full transition-all duration-500"
                            style={{ width: `${usedPct}%` }}
                          />
                        </div>
                      </div>

                      {/* Metrics Breakdown Grid */}
                      <div className="mt-6 grid grid-cols-2 gap-2 text-xs border-t border-slate-100 pt-4">
                        <div className="bg-slate-50 rounded-xl p-2.5">
                          <span className="text-[10px] text-slate-500 font-semibold block uppercase">
                            Allocation
                          </span>
                          <span className="font-bold text-slate-900">{totalAllocated} days</span>
                        </div>

                        <div className="bg-slate-50 rounded-xl p-2.5">
                          <span className="text-[10px] text-slate-500 font-semibold block uppercase">
                            Used
                          </span>
                          <span className="font-bold text-slate-900">{b.used_days} days</span>
                        </div>

                        <div className="bg-amber-50/70 border border-amber-200/60 rounded-xl p-2.5">
                          <span className="text-[10px] text-amber-800 font-semibold block uppercase">
                            Reserved Pending
                          </span>
                          <span className="font-bold text-amber-900">{b.pending_days} days</span>
                        </div>

                        <div className="bg-slate-50 rounded-xl p-2.5">
                          <span className="text-[10px] text-slate-500 font-semibold block uppercase">
                            Carried Forward
                          </span>
                          <span className="font-bold text-slate-900">
                            {b.carry_forward_days || '0.0'} days
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* DETAIL INSPECTION MODAL */}
      {selectedApp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-lg rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-6">
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Application Details</h3>
                  <p className="text-xs font-mono font-bold text-red-600">{selectedApp.application_number}</p>
                </div>
                <button
                  onClick={() => setSelectedApp(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="mt-4 space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-slate-50 p-3 rounded-xl">
                    <span className="text-slate-400 font-semibold block uppercase text-[10px]">Start Date</span>
                    <span className="font-bold text-slate-800 text-sm">{selectedApp.start_date}</span>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-xl">
                    <span className="text-slate-400 font-semibold block uppercase text-[10px]">End Date</span>
                    <span className="font-bold text-slate-800 text-sm">{selectedApp.end_date}</span>
                  </div>
                </div>

                <div className="bg-slate-50 p-3 rounded-xl">
                  <span className="text-slate-400 font-semibold block uppercase text-[10px]">Working Days Duration</span>
                  <span className="font-black text-red-600 text-sm">
                    {selectedApp.total_days} business days
                  </span>
                </div>

                <div className="bg-slate-50 p-3 rounded-xl">
                  <span className="text-slate-400 font-semibold block uppercase text-[10px]">Reason Given</span>
                  <p className="text-slate-700 mt-1 whitespace-pre-wrap">{selectedApp.reason}</p>
                </div>

                {selectedApp.capacity_warning && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 space-y-1">
                    <span className="font-bold block text-[11px] text-amber-950 uppercase tracking-wide">
                      Team Capacity Notice
                    </span>
                    <p className="text-[11px] text-amber-800 leading-relaxed">{selectedApp.capacity_warning}</p>
                  </div>
                )}

                {selectedApp.is_capacity_override && (
                  <div className="rounded-xl border border-purple-200 bg-purple-50 p-3 text-purple-900 space-y-1">
                    <span className="font-bold block text-[11px] text-purple-950 uppercase tracking-wide">
                      Authorized Capacity Exception
                    </span>
                    <p className="text-[11px] text-purple-800 leading-relaxed">
                      {selectedApp.capacity_override_reason || 'Approved under business continuity override protocol.'}
                    </p>
                  </div>
                )}

                <div>
                  <span className="text-slate-400 font-semibold block uppercase text-[10px] mb-2">
                    Multi-Tier Approval Trail
                  </span>
                  {selectedApp.approvals && selectedApp.approvals.length > 0 ? (
                    <div className="space-y-2">
                      {selectedApp.approvals.map((ap) => (
                        <div key={ap.id} className="p-3 rounded-xl border border-slate-200 bg-white">
                          <div className="flex items-center justify-between font-bold">
                            <span className="text-slate-800">{ap.stage} REVIEW</span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] ${
                                ap.status === 'APPROVED'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : ap.status === 'REJECTED'
                                  ? 'bg-red-100 text-red-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {ap.status}
                            </span>
                          </div>
                          {ap.comments && (
                            <div className="mt-1 text-slate-600 italic">"{ap.comments}"</div>
                          )}
                          {ap.actioned_at && (
                            <div className="mt-1 text-[10px] text-slate-400">{ap.actioned_at}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-500 italic">No approval records actioned yet.</p>
                  )}
                </div>

                {selectedDocs.length > 0 && (
                  <div>
                    <span className="text-slate-400 font-semibold block uppercase text-[10px] mb-2">
                      Supporting Documents
                    </span>
                    <div className="space-y-1.5">
                      {selectedDocs.map((doc) => (
                        <div
                          key={doc.id}
                          className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
                        >
                          <div className="flex items-center gap-2 truncate">
                            <Paperclip className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                            <span className="font-semibold text-slate-800 truncate">{doc.original_name}</span>
                            <span className="text-[10px] text-slate-400">
                              ({(doc.file_size / 1024).toFixed(1)} KB)
                            </span>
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
                  </div>
                )}
              </div>

              <div className="mt-6 pt-4 border-t border-slate-100 flex justify-end">
                <button
                  onClick={() => setSelectedApp(null)}
                  className="rounded-xl bg-slate-100 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-200 transition"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* UPLOAD ATTACHMENT MODAL */}
      {uploadModalApp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-6">
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900">
                  Attach Document to {uploadModalApp.application_number}
                </h3>
                <button
                  onClick={() => {
                    setUploadModalApp(null);
                    setUploadFile(null);
                  }}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleUploadSubmit} className="mt-4 space-y-4">
                <div className="relative rounded-xl border-2 border-dashed border-slate-200 bg-slate-50 p-6 text-center">
                  <input
                    type="file"
                    required
                    onChange={(e) => e.target.files && setUploadFile(e.target.files[0])}
                    className="absolute inset-0 opacity-0 cursor-pointer"
                  />
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-600 mx-auto mb-2">
                    <UploadCloud className="h-6 w-6" />
                  </div>
                  <span className="text-xs font-semibold text-slate-800 block">
                    {uploadFile ? uploadFile.name : 'Click or drop document here'}
                  </span>
                  <span className="text-[10px] text-slate-500 block mt-0.5">
                    PDF, JPG, PNG or DOC (Max 10MB)
                  </span>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setUploadModalApp(null);
                      setUploadFile(null);
                    }}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!uploadFile || uploading}
                    className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-red-700 disabled:opacity-50"
                  >
                    {uploading ? 'Uploading...' : 'Upload Document'}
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

