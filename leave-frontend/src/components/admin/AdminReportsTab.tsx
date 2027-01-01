import React, { useEffect, useState } from 'react';
import { BarChart3, Clock, Download, FileSpreadsheet, FileText, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { extractErrorMessage, leaveService, reportsService } from '../../services/api';
import type { ExecutiveIntelligenceResponse, LeaveUtilizationReport, Team } from '../../types';

interface AdminReportsTabProps {
  refreshTrigger: number;
}

const EXPORT_ITEMS: {
  key:
    | 'applications'
    | 'balances'
    | 'utilization'
    | 'quarterly'
    | 'capacity'
    | 'coverage'
    | 'approvals'
    | 'audit-logs';
  label: string;
  adminOnly?: boolean;
}[] = [
  { key: 'applications', label: 'Leave Application History' },
  { key: 'balances', label: 'Employee Leave Balances' },
  { key: 'utilization', label: 'Leave Utilization' },
  { key: 'quarterly', label: 'Quarterly Leave Compliance' },
  { key: 'capacity', label: 'Team Capacity & Coverage' },
  { key: 'coverage', label: 'Relief Coverage & Handover' },
  { key: 'approvals', label: 'Approval History' },
  { key: 'audit-logs', label: 'System Audit Logs', adminOnly: true },
];

export const AdminReportsTab: React.FC<AdminReportsTabProps> = ({ refreshTrigger }) => {
  const { role } = useAuth();
  const isAdmin = role === 'ADMIN';

  const [reports, setReports] = useState<LeaveUtilizationReport[]>([]);
  const [intel, setIntel] = useState<ExecutiveIntelligenceResponse | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  const [yearFilter, setYearFilter] = useState<number>(new Date().getFullYear());
  const [teamFilter, setTeamFilter] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  useEffect(() => {
    setLoading(true);
    Promise.all([
      leaveService.getUtilizationReports(),
      reportsService.getExecutiveIntelligence({
        year: yearFilter,
        team_id: teamFilter || undefined,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
      }),
      leaveService.getTeams().catch(() => []),
    ])
      .then(([reps, execData, tList]) => {
        setReports(reps);
        setIntel(execData);
        setTeams(tList);
      })
      .catch((e) => console.error(e))
      .finally(() => setLoading(false));
  }, [refreshTrigger, yearFilter, teamFilter, startDate, endDate]);

  const handleExport = async (
    reportKey: (typeof EXPORT_ITEMS)[number]['key'],
    format: 'csv' | 'pdf'
  ) => {
    setExportErr(null);
    setExportingKey(`${reportKey}-${format}`);
    try {
      await reportsService.exportReport(reportKey, format, {
        year: yearFilter,
        team_id: teamFilter || undefined,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
      });
    } catch (err: any) {
      setExportErr(extractErrorMessage(err, `Failed to export ${reportKey} (${format.toUpperCase()}).`));
    } finally {
      setExportingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Executive Filters Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-6 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-red-600" />
            Executive Workforce Intelligence & Reporting
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Live database analytics for availability, turnaround SLAs, quarterly compliance, and audit-grade exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={yearFilter}
            onChange={(e) => setYearFilter(Number(e.target.value))}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold text-slate-700"
          >
            <option value={2025}>Year 2025</option>
            <option value={2026}>Year 2026</option>
            <option value={2027}>Year 2027</option>
          </select>

          <select
            value={teamFilter}
            onChange={(e) => setTeamFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold text-slate-700"
          >
            <option value="">All CX Teams</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-700"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-700"
          />
        </div>
      </div>

      {/* Executive KPIs */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500">
          Computing workforce intelligence...
        </div>
      ) : intel ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Active Workforce</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{intel.kpis.total_employees}</div>
              <div className="text-[11px] text-emerald-700 font-medium">
                {intel.kpis.employees_available_today} available today
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">On Leave Today</div>
              <div className="text-2xl font-black text-amber-600 mt-1">{intel.kpis.employees_on_leave_today}</div>
              <div className="text-[11px] text-slate-500">
                {intel.kpis.approved_upcoming_leave} upcoming approved
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Pending Queue</div>
              <div className="text-2xl font-black text-red-600 mt-1">{intel.kpis.pending_applications}</div>
              <div className="text-[11px] text-slate-500">{intel.kpis.rejected_applications} rejected</div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Utilization Rate</div>
              <div className="text-2xl font-black text-indigo-700 mt-1">
                {intel.kpis.leave_utilization_rate_pct}%
              </div>
              <div className="text-[11px] text-slate-500">
                Cap util today: {intel.kpis.team_capacity_utilization_pct}%
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Q{intel.quarterly_compliance.quarter} Compliance</div>
              <div className="text-2xl font-black text-emerald-700 mt-1">
                {intel.kpis.quarterly_compliance_rate_pct}%
              </div>
              <div className="text-[11px] text-slate-500">
                {intel.kpis.uncovered_leave_assignments} uncovered leave(s)
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                <Clock className="h-3 w-3 text-slate-400" />
                <span>Turnaround SLA</span>
              </div>
              <div className="text-xl font-black text-slate-900 mt-1">
                {intel.kpis.avg_turnaround_calendar_hours !== null
                  ? `${intel.kpis.avg_turnaround_calendar_hours}h`
                  : 'N/A'}
              </div>
              <div className="text-[11px] text-slate-500">
                {intel.kpis.avg_turnaround_working_hours !== null
                  ? `${intel.kpis.avg_turnaround_working_hours}h business (${intel.kpis.turnaround_sample_size})`
                  : 'No decisions yet'}
              </div>
            </div>
          </div>

          <div className="text-[11px] text-slate-500 bg-slate-100/80 rounded-xl px-4 py-2 border border-slate-200">
            <strong>Turnaround Method:</strong> {intel.kpis.turnaround_method}.
          </div>

          {/* Absence & Quarterly Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm space-y-4">
              <div>
                <h4 className="text-sm font-bold text-slate-900">Planned vs. Unplanned Absence</h4>
                <p className="text-xs text-slate-500">
                  Derived strictly from recorded approved leave types in the database.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                  <div className="text-[10px] font-bold uppercase text-emerald-700">Planned (Annual)</div>
                  <div className="text-xl font-black text-emerald-900">{intel.absence_breakdown.planned_days}d</div>
                </div>
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3">
                  <div className="text-[10px] font-bold uppercase text-rose-700">Unplanned (Sick/Emergency)</div>
                  <div className="text-xl font-black text-rose-900">{intel.absence_breakdown.unplanned_days}d</div>
                </div>
              </div>
              <div className="space-y-2 text-xs">
                {intel.absence_breakdown.by_leave_type.length === 0 ? (
                  <p className="text-slate-500 italic">No approved leave days recorded for this filter.</p>
                ) : (
                  intel.absence_breakdown.by_leave_type.map((lt) => {
                    const maxDays = Math.max(
                      1,
                      ...intel.absence_breakdown.by_leave_type.map((x) => x.days)
                    );
                    return (
                      <div key={lt.leave_type_code} className="space-y-1">
                        <div className="flex justify-between font-semibold">
                          <span className="text-slate-800">
                            {lt.leave_type_name} ({lt.classification})
                          </span>
                          <span className="text-slate-900">
                            {lt.days}d ({lt.count} req)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              lt.classification === 'UNPLANNED' ? 'bg-rose-500' : 'bg-indigo-600'
                            }`}
                            style={{ width: `${Math.min(100, (lt.days / maxDays) * 100)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm space-y-4">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Quarterly Compliance Breakdown ({intel.quarterly_compliance.year} Q{intel.quarterly_compliance.quarter})
                </h4>
                <p className="text-xs text-slate-500">
                  Compliant vs. approaching deadline vs. non-compliant active staff.
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5">
                  <div className="text-lg font-black text-emerald-800">{intel.quarterly_compliance.compliant}</div>
                  <div className="text-[10px] font-bold text-emerald-700 uppercase">Compliant</div>
                </div>
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5">
                  <div className="text-lg font-black text-amber-800">
                    {intel.quarterly_compliance.approaching_deadline}
                  </div>
                  <div className="text-[10px] font-bold text-amber-700 uppercase">In Progress</div>
                </div>
                <div className="rounded-xl bg-red-50 border border-red-200 p-2.5">
                  <div className="text-lg font-black text-red-800">{intel.quarterly_compliance.non_compliant}</div>
                  <div className="text-[10px] font-bold text-red-700 uppercase">Non-Compliant</div>
                </div>
              </div>

              <div className="space-y-2 text-xs pt-1">
                <div className="text-[11px] font-bold uppercase text-slate-500">Historical Q1–Q4 Trend</div>
                <div className="grid grid-cols-4 gap-2">
                  {intel.quarterly_compliance.historical_trends.map((q) => (
                    <div key={q.quarter} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-center">
                      <div className="font-bold text-slate-700">{q.quarter}</div>
                      <div className="text-sm font-black text-slate-900">{q.compliance_rate_pct}%</div>
                      <div className="text-[10px] text-slate-500">
                        {q.compliant}/{q.total}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </>
      ) : null}

      {/* Enterprise CSV / PDF Export Hub */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
        <div className="p-4 sm:p-6 border-b border-slate-100">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Download className="h-5 w-5 text-red-600" />
            Export Enterprise Reports (CSV & PDF)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Exports respect your role scope and apply the active year, team, and date range filters above.
          </p>
        </div>
        {exportErr && (
          <div className="mx-6 mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
            {exportErr}
          </div>
        )}
        <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {EXPORT_ITEMS.filter((item) => !item.adminOnly || isAdmin).map((item) => (
            <div
              key={item.key}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col justify-between gap-3"
            >
              <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                {item.adminOnly && <ShieldCheck className="h-3.5 w-3.5 text-red-600 shrink-0" />}
                <span>{item.label}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={exportingKey !== null}
                  onClick={() => handleExport(item.key, 'csv')}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                  <span>{exportingKey === `${item.key}-csv` ? '...' : 'CSV'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingKey !== null}
                  onClick={() => handleExport(item.key, 'pdf')}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-red-600 py-1.5 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>{exportingKey === `${item.key}-pdf` ? '...' : 'PDF'}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Preserved Department Leave Utilization Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="p-4 sm:p-6 border-b border-slate-100">
          <h3 className="text-base font-bold text-slate-900">Department Leave Utilization Summary</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Cumulative approved leave days taken across all active staff.
          </p>
        </div>

        <div className="w-full overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100">
              <tr>
                <th className="px-4 py-3">Employee Code</th>
                <th className="px-4 py-3">Employee Name</th>
                <th className="px-4 py-3 text-right">Authorized Leave Days Taken</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
              {reports.map((r) => (
                <tr key={r.employee_code} className="hover:bg-slate-50">
                  <td className="px-4 py-3.5 font-mono font-bold text-red-600 whitespace-nowrap">
                    {r.employee_code}
                  </td>
                  <td className="px-4 py-3.5 text-slate-900 font-bold">{r.employee_name}</td>
                  <td className="px-4 py-3.5 text-right font-black text-slate-900 whitespace-nowrap">
                    {r.approved_days_taken} days
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
