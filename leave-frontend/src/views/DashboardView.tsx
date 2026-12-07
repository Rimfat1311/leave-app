import React, { useEffect, useState } from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flag,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { leaveService } from '../services/api';
import type { NavPage } from '../components/Sidebar';
import type { LeaveApplication, LeaveBalance, PublicHoliday, TeamCoverageSummary } from '../types';

interface DashboardViewProps {
  onNavigate: (page: NavPage, tabHint?: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate }) => {
  const { user, role } = useAuth();
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [applications, setApplications] = useState<LeaveApplication[]>([]);
  const [holidays, setHolidays] = useState<PublicHoliday[]>([]);
  const [coverageList, setCoverageList] = useState<TeamCoverageSummary[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    const fetchDashboardData = async () => {
      setLoading(true);
      try {
        const [bals, apps, hols, cov] = await Promise.all([
          leaveService.getMyBalances(new Date().getFullYear()),
          leaveService.getMyApplications(),
          leaveService.getPublicHolidays(),
          leaveService.getTeamOperationalCoverage().catch(() => []),
        ]);
        setBalances(bals);
        setApplications(apps);
        setHolidays(hols);
        setCoverageList(cov);
      } catch (err) {
        console.error('Error fetching dashboard:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchDashboardData();
  }, []);

  const annualBal = balances.find((b) => b.leave_type_code === 'ANNUAL');
  const pendingCount = applications.filter(
    (a) => a.status === 'SUBMITTED' || a.status === 'SUPERVISOR_APPROVED'
  ).length;
  const approvedTotalDays = applications
    .filter((a) => a.status === 'ADMIN_APPROVED')
    .reduce((sum, a) => sum + Number(a.total_days), 0);

  const getRoleDisplayName = (r?: string | null) => {
    switch (r) {
      case 'ADMIN':
        return 'HR Admin';
      case 'SUPERVISOR':
        return 'Team Supervisor';
      case 'CALL_CENTER':
        return 'CX Staff';
      default:
        return 'Staff';
    }
  };

  return (
    <div className="space-y-6">
      {/* Welcome Banner */}
      <div className="relative overflow-hidden bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6 sm:p-8">
        {/* Top Decorative Gradient Line: Red to Indigo */}
        <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />

        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-red-50 border border-red-200/80 px-2.5 py-0.5 text-xs font-bold text-red-700 mb-2">
              <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
              {getRoleDisplayName(role)} Workspace
            </div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              Welcome back, {user?.email.split('@')[0]}
            </h1>
            <p className="text-sm text-slate-600 mt-1 max-w-xl">
              Customer Experience (CX) leave overview, team coverage, and personal leave summary.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => onNavigate('apply-leave')}
              className="flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-red-700 active:scale-95 transition"
            >
              <CalendarPlus className="h-4 w-4" />
              <span>Apply for Leave</span>
            </button>
            <button
              onClick={() => onNavigate('my-leave')}
              className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 active:scale-95 transition"
            >
              <Wallet className="h-4 w-4 text-slate-500" />
              <span>My Leave & Balances</span>
            </button>
          </div>
        </div>
      </div>

      {/* KPI Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Annual Leave Remaining */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 hover:shadow-md transition">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Annual Balance
            </span>
            <div className="p-2 rounded-xl bg-red-50 text-red-600">
              <Wallet className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-black text-slate-900">
              {annualBal ? annualBal.remaining_days : '0'}
            </span>
            <span className="text-xs font-semibold text-slate-600">days available</span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Out of {annualBal ? Number(annualBal.opening_balance) + Number(annualBal.accrued_days) : 20}d total allocation
          </div>
        </div>

        {/* Card 2: Pending Applications */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 hover:shadow-md transition">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Pending Requests
            </span>
            <div className="p-2 rounded-xl bg-amber-50 text-amber-600">
              <Clock className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-black text-slate-900">{pendingCount}</span>
            <span className="text-xs font-semibold text-slate-600">in approval pipeline</span>
          </div>
          <div className="mt-2 text-xs text-amber-700 font-medium">
            Balance days reserved pending review
          </div>
        </div>

        {/* Card 3: Approved Days Taken */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 hover:shadow-md transition">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Authorized Days Taken
            </span>
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-black text-slate-900">{approvedTotalDays}</span>
            <span className="text-xs font-semibold text-slate-600">business days</span>
          </div>
          <div className="mt-2 text-xs text-emerald-700 font-medium">
            Total leave utilized in {new Date().getFullYear()}
          </div>
        </div>

        {/* Card 4: Upcoming Public Holidays */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 hover:shadow-md transition">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Public Holidays
            </span>
            <div className="p-2 rounded-xl bg-purple-50 text-purple-600">
              <Flag className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-black text-slate-900">{holidays.length}</span>
            <span className="text-xs font-semibold text-slate-600">recorded this year</span>
          </div>
          <div className="mt-2 text-xs text-purple-700 font-medium">
            Exempt from business day calculation
          </div>
        </div>
      </div>

      {/* Two Column Section: Recent Applications & Upcoming Holidays */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column (2 spans): Recent Applications */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="flex items-center justify-between p-6 border-b border-slate-100">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Recent Leave Applications
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Latest leave requests submitted and current approval state.
              </p>
            </div>
            <button
              onClick={() => onNavigate('my-leave')}
              className="inline-flex items-center gap-1 text-xs font-bold text-red-600 hover:text-red-700"
            >
              <span>View All My Leaves</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading your applications...</div>
          ) : applications.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-medium text-slate-600">No leave applications submitted yet.</p>
              <button
                onClick={() => onNavigate('apply-leave')}
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-red-50 px-4 py-2 text-xs font-bold text-red-700 hover:bg-red-100 transition"
              >
                <CalendarPlus className="h-4 w-4" />
                <span>Submit Your First Application</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {applications.slice(0, 5).map((app) => (
                <div key={app.id} className="p-4 hover:bg-slate-50 flex items-center justify-between text-xs transition">
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-bold text-red-600 bg-red-50 px-2 py-1 rounded">
                      {app.application_number}
                    </span>
                    <div>
                      <div className="font-semibold text-slate-800">
                        {app.start_date} to {app.end_date}
                      </div>
                      <div className="text-slate-500 text-[11px]">
                        {app.total_days} working days • {app.reason ? `"${app.reason.slice(0, 35)}..."` : 'No description'}
                      </div>
                    </div>
                  </div>
                  <div>
                    <span
                      className={`px-2.5 py-1 rounded-full font-bold text-[10px] uppercase tracking-wider ${
                        app.status === 'ADMIN_APPROVED'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : app.status === 'REJECTED'
                          ? 'bg-red-50 text-red-700 border border-red-200'
                          : app.status === 'CANCELLED'
                          ? 'bg-slate-100 text-slate-600 border border-slate-200'
                          : 'bg-amber-50 text-amber-700 border border-amber-200'
                      }`}
                    >
                      {app.status.replace('_', ' ')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Public Holidays & Team Link */}
        <div className="space-y-6">
          {/* Public Holidays Widget */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden flex flex-col justify-between">
            <div>
              <div className="p-6 border-b border-slate-100 flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Flag className="h-4 w-4 text-red-600" />
                  Upcoming Holidays
                </h2>
                <span className="text-xs font-semibold text-slate-500">Live Calendar</span>
              </div>

              <div className="divide-y divide-slate-100 p-2">
                {holidays
                  .filter((h) => new Date(h.holiday_date) >= new Date(new Date().setHours(0, 0, 0, 0)))
                  .slice(0, 5)
                  .map((h) => {
                    const isGovt = h.source_type === 'GOVERNMENT_ANNOUNCEMENT';
                    const isConfirmed = h.confirmation_status === 'OFFICIALLY_CONFIRMED' || isGovt;
                    return (
                      <div key={h.id} className="p-3 flex items-center justify-between text-xs hover:bg-slate-50/60 transition">
                        <div>
                          <div className="font-bold text-slate-800">{h.name}</div>
                          <div className="text-slate-500 text-[11px]">{new Date(h.holiday_date).toLocaleDateString('en-NG', { month: 'short', day: 'numeric', year: 'numeric' })}</div>
                        </div>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            isGovt
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              : isConfirmed
                              ? 'bg-blue-100 text-blue-800 border border-blue-200'
                              : 'bg-amber-50 text-amber-700 border border-amber-200'
                          }`}
                        >
                          {isGovt ? 'Govt Declared' : isConfirmed ? 'Confirmed' : 'Predicted'}
                        </span>
                      </div>
                    );
                  })}
                {holidays.filter((h) => new Date(h.holiday_date) >= new Date(new Date().setHours(0, 0, 0, 0))).length === 0 && (
                  <div className="p-4 text-center text-slate-400 text-xs">No upcoming holidays scheduled.</div>
                )}
              </div>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-100">
              <button
                onClick={() => onNavigate('leave-management', 'holidays')}
                className="w-full rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700 hover:bg-white transition"
              >
                View Full Calendar in Leave Management
              </button>
            </div>
          </div>

          {/* Live Team Operational Coverage */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Users className="h-4 w-4 text-indigo-600" />
                Team Operational Coverage
              </h2>
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                Business Continuity
              </span>
            </div>

            <div className="divide-y divide-slate-100 p-2">
              {coverageList.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-400">Loading team coverage...</div>
              ) : (
                coverageList.map((t) => (
                  <div key={t.team_id} className="p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="font-bold text-slate-800 flex items-center gap-1.5">
                        <span>{t.team_name}</span>
                        <span className="text-[10px] font-mono text-slate-400">({t.team_code})</span>
                      </div>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                          t.has_shortage_today
                            ? 'bg-red-100 text-red-800 border border-red-200'
                            : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        }`}
                      >
                        {t.has_shortage_today ? 'Shortage Alert' : 'Staffing Normal'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-slate-500 text-[11px]">
                      <span>
                        Available: <strong className="text-slate-800 font-bold">{t.available_today}</strong> / {t.total_members} staff
                      </span>
                      <span>
                        On Leave: <strong className="text-slate-800 font-bold">{t.on_leave_today}</strong> (Max: {t.max_concurrent_leave})
                      </span>
                    </div>

                    {/* Progress Bar for concurrent leave */}
                    <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          t.on_leave_today > t.max_concurrent_leave
                            ? 'bg-red-600'
                            : t.on_leave_today === t.max_concurrent_leave
                            ? 'bg-amber-500'
                            : 'bg-indigo-600'
                        }`}
                        style={{
                          width: `${Math.min(100, t.max_concurrent_leave > 0 ? (t.on_leave_today / t.max_concurrent_leave) * 100 : 0)}%`,
                        }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-100">
              <button
                onClick={() => onNavigate('leave-management', 'team-capacity' as any)}
                className="w-full rounded-xl border border-slate-200 py-1.5 text-xs font-semibold text-slate-700 hover:bg-white transition"
              >
                Manage Team Capacities in Leave Management
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
